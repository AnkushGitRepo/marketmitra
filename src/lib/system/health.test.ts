import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dbPing = vi.fn(async () => ({ ok: 1 }));
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({ command: dbPing }),
}));

let rateLimitEnabled = false;
const pingRedis = vi.fn(async () => undefined);
vi.mock('@/lib/rateLimit', () => ({
  get rateLimitEnabled() {
    return rateLimitEnabled;
  },
  pingRedis: () => pingRedis(),
}));

let hosted = true;
vi.mock('@/lib/deployment-mode', () => ({
  isHosted: () => hosted,
}));

vi.mock('@/lib/mcp/tools', () => ({
  tools: [{ name: 'search_symbols' }, { name: 'get_quote' }],
}));

import type { SystemEvent } from './eventLog';

const latestEventPerSource = vi.fn(
  async (sources: string[]): Promise<Record<string, SystemEvent | null>> =>
    Object.fromEntries(sources.map((s) => [s, null]))
);
const listEventsForSourcesSince = vi.fn(async () => []);
vi.mock('./eventLog', () => ({
  latestEventPerSource: (sources: string[]) => latestEventPerSource(sources),
  listEventsForSourcesSince: () => listEventsForSourcesSince(),
}));

const recordComponentSnapshots = vi.fn(async () => true);
const listComponentSnapshotsSince = vi.fn(async () => []);
vi.mock('./uptimeStore', () => ({
  recordComponentSnapshots: (...args: unknown[]) => recordComponentSnapshots(...(args as [])),
  listComponentSnapshotsSince: () => listComponentSnapshotsSince(),
}));

const fetchMock = vi.fn();

const { getSystemStatus } = await import('./health');

beforeEach(() => {
  vi.clearAllMocks();
  rateLimitEnabled = false;
  hosted = true;
  vi.stubEnv('VERCEL_ENV', 'production');
  dbPing.mockResolvedValue({ ok: 1 });
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  process.env.CLERK_SECRET_KEY = 'sk_test_x';
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_x';
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const HOST = 'cluster0-shard-00-01.abc12.mongodb.net:27017';
const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);

describe('failure details are never leaked (#312)', () => {
  beforeEach(() => errorLog.mockClear());

  it('shows a generic detail for a failed Mongo ping and keeps the real error for the server log only', async () => {
    dbPing.mockRejectedValueOnce(new Error(`getaddrinfo ENOTFOUND ${HOST}`));
    const status = await getSystemStatus();
    const mongo = status.components.find((c) => c.id === 'mongodb')!;
    expect(mongo.status).toBe('down');
    expect(mongo.detail).toBe('Not responding');
    expect(JSON.stringify(status)).not.toContain('mongodb.net');
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(`[status] mongodb: getaddrinfo ENOTFOUND ${HOST}`));
  });

  it('does the same for an unreachable fundamentals API', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.3.17:8420'));
    const status = await getSystemStatus();
    const api = status.components.find((c) => c.id === 'fundamentals-api')!;
    expect(api.detail).toBe('Not responding');
    expect(JSON.stringify(status)).not.toContain('10.0.3.17');
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('[status] fundamentals-api: connect ECONNREFUSED 10.0.3.17:8420'));
  });

  it('does the same for a failing Redis ping', async () => {
    rateLimitEnabled = true;
    pingRedis.mockRejectedValueOnce(new Error('connect ETIMEDOUT redis-12345.upstash.io:6379'));
    const status = await getSystemStatus();
    const limiter = status.components.find((c) => c.id === 'rate-limit')!;
    expect(limiter.status).toBe('down');
    expect(limiter.detail).toBe('Not responding');
    expect(JSON.stringify(status)).not.toContain('upstash.io');
  });

  it('still reports a plain HTTP status for a non-2xx answer (not sensitive)', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const status = await getSystemStatus();
    expect(status.components.find((c) => c.id === 'fundamentals-api')!.detail).toBe('HTTP 503');
  });
});

describe('getSystemStatus', () => {
  it('reports every component operational in the healthy/hosted/rate-limited case', async () => {
    rateLimitEnabled = true;
    const status = await getSystemStatus();
    expect(status.overall).toBe('operational');
    const byId = Object.fromEntries(status.components.map((c) => [c.id, c]));
    expect(byId.mongodb.status).toBe('operational');
    expect(byId['fundamentals-api'].status).toBe('operational');
    expect(byId.mcp.status).toBe('operational');
    expect(byId['rate-limit'].status).toBe('operational');
    expect(byId.auth.status).toBe('operational');
    expect(status.crons).toHaveLength(3);
    expect(status.crons.map((c) => c.id)).toContain('cron:status-check');
    expect(status.crons.every((c) => c.lastRun === null)).toBe(true);
    expect(status.history.days).toBe(30);
    expect(status.history.components).toHaveLength(5);
    expect(status.history.crons).toHaveLength(3);
    expect(status.history.recent24h?.slots).toBe(48);
    expect(status.history.recent24h?.components).toHaveLength(5);
    expect(status.history.recent24h?.crons).toHaveLength(3);
    // A page view never writes the history; only the scheduled probe does (#730).
    expect(recordComponentSnapshots).not.toHaveBeenCalled();
  });

  it('writes the history only when asked to persist', async () => {
    await getSystemStatus({ persist: true });
    expect(recordComponentSnapshots).toHaveBeenCalledTimes(1);
    expect(recordComponentSnapshots).toHaveBeenCalledWith(expect.any(Array), expect.any(Date), 'hosted');
  });

  it('writes no history from a hosted-mode build run outside the production deployment (#895)', async () => {
    vi.stubEnv('VERCEL_ENV', undefined);
    await getSystemStatus({ persist: true });
    expect(recordComponentSnapshots).not.toHaveBeenCalled();
  });

  it('records a self-hosted probe as its own history', async () => {
    hosted = false;
    vi.stubEnv('VERCEL_ENV', undefined);
    await getSystemStatus({ persist: true });
    expect(recordComponentSnapshots).toHaveBeenCalledWith(expect.any(Array), expect.any(Date), 'own');
  });

  it('marks MongoDB down when the ping hangs past the time limit', async () => {
    vi.useFakeTimers();
    dbPing.mockImplementationOnce(() => new Promise(() => undefined));
    const pending = getSystemStatus();
    await vi.advanceTimersByTimeAsync(5100);
    const status = await pending;
    vi.useRealTimers();
    expect(status.components.find((c) => c.id === 'mongodb')?.status).toBe('down');
  });

  it('waits for a fundamentals API cold start beyond 5 s without reporting an outage (#790)', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(new Response(null, { status: 200 })), 9000);
        })
    );
    const pending = getSystemStatus();
    await vi.advanceTimersByTimeAsync(9000);
    const status = await pending;
    vi.useRealTimers();
    const api = status.components.find((c) => c.id === 'fundamentals-api')!;
    expect(api.status).toBe('operational');
    expect(status.overall).toBe('operational');
  });

  it('marks fundamentals API down when it hangs past the cold-start limit (#790)', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
    const pending = getSystemStatus();
    await vi.advanceTimersByTimeAsync(15100);
    const status = await pending;
    vi.useRealTimers();
    const api = status.components.find((c) => c.id === 'fundamentals-api')!;
    expect(api.status).toBe('down');
    expect(api.detail).toBe('Not responding');
  });

  it('reports rate-limit as degraded when Upstash is missing on hosted (#670)', async () => {
    hosted = true;
    rateLimitEnabled = false;
    const status = await getSystemStatus();
    const limiter = status.components.find((c) => c.id === 'rate-limit')!;
    expect(limiter.status).toBe('degraded');
    expect(limiter.detail).toContain('Rate limiting is off');
    expect(limiter.detail).not.toContain('self-host');
    // Overall only weighs mongo/fundamentals-api/mcp so pre-provisioning previews stay green.
    expect(status.overall).toBe('operational');
  });

  it('reports auth as down with generic detail when Clerk keys are missing on hosted (#733)', async () => {
    hosted = true;
    const savedSecret = process.env.CLERK_SECRET_KEY;
    delete process.env.CLERK_SECRET_KEY;
    try {
      const status = await getSystemStatus();
      const auth = status.components.find((c) => c.id === 'auth')!;
      expect(auth.status).toBe('down');
      expect(auth.detail).toBe('Not configured');
      expect(auth.detail).not.toContain('CLERK_SECRET_KEY');
    } finally {
      process.env.CLERK_SECRET_KEY = savedSecret;
    }
  });

  it('reports rate-limit and auth as not_configured in self-host mode', async () => {
    hosted = false;
    const status = await getSystemStatus();
    const byId = Object.fromEntries(status.components.map((c) => [c.id, c]));
    expect(byId['rate-limit'].status).toBe('not_configured');
    expect(byId.auth.status).toBe('not_configured');
    // Overall only weighs mongo/fundamentals-api/mcp, so self-host's
    // expected "not configured" extras don't drag it down.
    expect(status.overall).toBe('operational');
  });

  it('marks mongo down on a failed ping without throwing', async () => {
    dbPing.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const status = await getSystemStatus();
    const mongo = status.components.find((c) => c.id === 'mongodb')!;
    expect(mongo.status).toBe('down');
    expect(status.overall).toBe('down');
  });
  it('marks fundamentals-api degraded on a non-2xx response', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const status = await getSystemStatus();
    const api = status.components.find((c) => c.id === 'fundamentals-api')!;
    expect(api.status).toBe('degraded');
    expect(status.overall).toBe('degraded');
  });

  it('does not fail the whole status when the event log lookup throws', async () => {
    latestEventPerSource.mockRejectedValueOnce(new Error('collection unavailable'));
    listEventsForSourcesSince.mockRejectedValueOnce(new Error('collection unavailable'));
    listComponentSnapshotsSince.mockRejectedValueOnce(new Error('collection unavailable'));
    const status = await getSystemStatus();
    expect(status.crons).toHaveLength(3);
    expect(status.crons.every((c) => c.lastRun === null)).toBe(true);
    expect(status.history.components).toHaveLength(5);
  });

  it('strips raw SystemEvent message and meta from crons[].lastRun (#312)', async () => {
    latestEventPerSource.mockResolvedValueOnce({
      'cron:status-check': null,
      'cron:evaluate-alerts': {
        id: 'evt-1',
        ts: new Date('2026-12-08T12:00:00Z'),
        level: 'error',
        source: 'cron:evaluate-alerts',
        message: 'ECONNREFUSED mongodb://admin:secret@10.0.1.5:27017/prod',
        durationMs: 500,
        meta: { internalHost: '10.0.1.5', stack: 'secret-stack' },
      },
      'cron:index-corpus': null,
    });

    const status = await getSystemStatus();
    const alerts = status.crons.find((c) => c.id === 'cron:evaluate-alerts')!;
    expect(alerts.lastRun).toEqual({
      id: 'evt-1',
      ts: new Date('2026-12-08T12:00:00Z'),
      level: 'error',
      source: 'cron:evaluate-alerts',
      durationMs: 500,
    });
    expect(JSON.stringify(status)).not.toContain('10.0.1.5');
    expect(JSON.stringify(status)).not.toContain('secret-stack');
    expect(JSON.stringify(status)).not.toContain('ECONNREFUSED');
  });

  it('says the history could not be read instead of showing it as empty (#733)', async () => {
    listComponentSnapshotsSince.mockRejectedValueOnce(new Error('read failed'));
    listEventsForSourcesSince.mockRejectedValueOnce(new Error('read failed'));
    const status = await getSystemStatus();
    expect(status.availability).toEqual({ history: false, jobs: false });
  });

  it('marks history and jobs unavailable when MongoDB is down (#733)', async () => {
    dbPing.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const status = await getSystemStatus();
    expect(status.availability).toEqual({ history: false, jobs: false });
  });

  it('marks everything available when the reads succeed', async () => {
    const status = await getSystemStatus();
    expect(status.availability).toEqual({ history: true, jobs: true });
  });

  it('gives up on a hung history read so the page and probe still answer (#733)', async () => {
    vi.useFakeTimers();
    listComponentSnapshotsSince.mockImplementationOnce(() => new Promise<never>(() => undefined));
    latestEventPerSource.mockImplementationOnce(() => new Promise<never>(() => undefined));
    recordComponentSnapshots.mockImplementationOnce(() => new Promise<never>(() => undefined));
    const pending = getSystemStatus({ persist: true });
    await vi.advanceTimersByTimeAsync(10100);
    const status = await pending;
    vi.useRealTimers();
    expect(status.availability).toEqual({ history: false, jobs: false });
  });

  it('keeps vendor configuration and internal counts out of the public detail text (#733)', async () => {
    for (const isHostedCase of [true, false]) {
      hosted = isHostedCase;
      const status = await getSystemStatus();
      const byId = Object.fromEntries(status.components.map((c) => [c.id, c]));
      expect(byId.mcp.detail).toBeUndefined();
      expect(byId['rate-limit'].detail).not.toMatch(/upstash|credential/i);
    }
  });
});

describe('scheduled probe retries a fundamentals API timeout once (#884)', () => {
  const ok = () => new Response(null, { status: 200 });
  const hang = () => new Promise<Response>(() => undefined);
  const answerAfter = (ms: number) => () =>
    new Promise<Response>((resolve) => {
      setTimeout(() => resolve(ok()), ms);
    });
  const fundamentals = (status: Awaited<ReturnType<typeof getSystemStatus>>) =>
    status.components.find((c) => c.id === 'fundamentals-api')!;

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reports degraded, not down, when the retry answers after a cold start', async () => {
    fetchMock.mockImplementationOnce(hang).mockImplementationOnce(answerAfter(4900));
    const pending = getSystemStatus({ persist: true });
    await vi.advanceTimersByTimeAsync(19900);
    const status = await pending;
    expect(fundamentals(status)).toMatchObject({ status: 'degraded', detail: 'Slow to respond', latencyMs: 19900 });
    expect(status.overall).toBe('degraded');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries when fetch's own abort signal reports the timeout", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    const status = await getSystemStatus({ persist: true });
    expect(fundamentals(status).status).toBe('degraded');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the HTTP status when the retry answers with an error', async () => {
    fetchMock.mockImplementationOnce(hang).mockResolvedValueOnce(new Response(null, { status: 503 }));
    const pending = getSystemStatus({ persist: true });
    await vi.advanceTimersByTimeAsync(15000);
    expect(fundamentals(await pending)).toMatchObject({ status: 'degraded', detail: 'HTTP 503' });
  });

  it('reports down after a second timeout, without a third attempt', async () => {
    fetchMock.mockImplementation(hang);
    const pending = getSystemStatus({ persist: true });
    await vi.advanceTimersByTimeAsync(23000);
    expect(fundamentals(await pending)).toMatchObject({ status: 'down', detail: 'Not responding' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a failure that is not a timeout', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const status = await getSystemStatus({ persist: true });
    expect(fundamentals(status).status).toBe('down');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry on a page view, so visitors do not wait longer', async () => {
    fetchMock.mockImplementation(hang);
    const pending = getSystemStatus();
    await vi.advanceTimersByTimeAsync(15000);
    expect(fundamentals(await pending).status).toBe('down');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("finishes inside the probe route's 30 s even when the history store then hangs", async () => {
    fetchMock.mockImplementation(hang);
    recordComponentSnapshots.mockImplementationOnce(() => new Promise<never>(() => undefined));
    listComponentSnapshotsSince.mockImplementationOnce(() => new Promise<never>(() => undefined));
    let done = false;
    const pending = getSystemStatus({ persist: true }).then((status) => {
      done = true;
      return status;
    });
    await vi.advanceTimersByTimeAsync(28000);
    expect(done).toBe(true);
    await pending;
  });
});
