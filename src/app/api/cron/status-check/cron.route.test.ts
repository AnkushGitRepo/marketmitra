import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getSystemStatus, logEvent, hostedMark } = vi.hoisted(() => ({
  getSystemStatus: vi.fn(),
  logEvent: vi.fn(async () => undefined),
  hostedMark: vi.fn<() => Promise<unknown>>(async () => null),
}));
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ findOne: hostedMark }) }) }));

vi.mock('@/lib/system/health', () => ({ getSystemStatus }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));

import { GET, POST } from './route';

function makeStatus(overall: 'operational' | 'degraded' | 'down') {
  return {
    checkedAt: '2026-12-08T12:30:00.000Z',
    overall,
    components: [
      { id: 'mongodb', label: 'MongoDB Atlas', status: 'operational', latencyMs: 12 },
      {
        id: 'fundamentals-api',
        label: 'Fundamentals API',
        status: overall === 'operational' ? 'operational' : overall,
        detail: overall === 'operational' ? undefined : 'HTTP 503',
      },
      { id: 'rate-limit', label: 'Rate limiting (Upstash)', status: 'not_configured' },
    ],
    crons: [],
    history: { days: 30, endDate: '2026-12-08', components: [], crons: [] },
    version: { version: '0.6.0', commit: 'abc1234' },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getSystemStatus.mockResolvedValue(makeStatus('operational'));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/api/cron/status-check', () => {
  it('returns 503 when CRON_SECRET is unset (even in development)', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('CRON_SECRET', '');
    const res = await POST(new Request('http://localhost/api/cron/status-check', { method: 'POST' }));
    expect(res.status).toBe(503);
    expect(getSystemStatus).not.toHaveBeenCalled();
  });

  it('returns 401 on missing or invalid bearer token', async () => {
    vi.stubEnv('CRON_SECRET', 'top-secret');
    const missing = await GET(new Request('http://localhost/api/cron/status-check'));
    expect(missing.status).toBe(401);

    const wrong = await POST(
      new Request('http://localhost/api/cron/status-check', {
        method: 'POST',
        headers: { authorization: 'Bearer wrong' },
      })
    );
    expect(wrong.status).toBe(401);
    expect(getSystemStatus).not.toHaveBeenCalled();
  });

  it('runs real status checks on valid bearer token and logs info/warn/error appropriately', async () => {
    vi.stubEnv('CRON_SECRET', 'top-secret');

    const okRes = await POST(
      new Request('http://localhost/api/cron/status-check', {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json();
    expect(okBody).toEqual({
      success: true,
      data: {
        checkedAt: '2026-12-08T12:30:00.000Z',
        overall: 'operational',
        components: makeStatus('operational').components,
      },
    });
    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'info',
        source: 'cron:status-check',
        meta: { overall: 'operational', checked: 2, issues: [] },
      })
    );

    expect(getSystemStatus).toHaveBeenCalledWith({ persist: true });

    getSystemStatus.mockResolvedValueOnce(makeStatus('degraded'));
    await GET(
      new Request('http://localhost/api/cron/status-check', {
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(logEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        level: 'warn',
        source: 'cron:status-check',
        meta: { overall: 'degraded', checked: 2, issues: ['fundamentals-api'] },
      })
    );
  });

  it('answers 503 with the body kept when the system is down, so the workflow run fails', async () => {
    vi.stubEnv('CRON_SECRET', 'top-secret');
    getSystemStatus.mockResolvedValueOnce(makeStatus('down'));
    const res = await POST(
      new Request('http://localhost/api/cron/status-check', {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.data.overall).toBe('down');
  });
});

describe('/api/cron/status-check run history (#921)', () => {
  const run = () => {
    vi.stubEnv('CRON_SECRET', 'top-secret');
    return POST(new Request('http://localhost/api/cron/status-check', { method: 'POST', headers: { authorization: 'Bearer top-secret' } }));
  };
  const deployment = (mode: string, nodeEnv: string, vercelEnv: string | undefined) => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', mode);
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('VERCEL_ENV', vercelEnv);
  };

  it.each([
    ['next dev', 'self', 'development', undefined],
    ['a preview', 'hosted', 'production', 'preview'],
    ['a local build in hosted mode', 'hosted', 'production', undefined],
  ])('answers but logs nothing from %s', async (_name, mode, nodeEnv, vercelEnv) => {
    deployment(mode, nodeEnv, vercelEnv);
    expect((await run()).status).toBe(200);
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('logs from the Vercel production deployment', async () => {
    deployment('hosted', 'production', 'production');
    await run();
    expect(logEvent).toHaveBeenCalledTimes(1);
  });

  it('logs from a self-hosted install with its own database', async () => {
    deployment('self', 'production', undefined);
    await run();
    expect(logEvent).toHaveBeenCalledTimes(1);
  });

  it('logs nothing from a local install on the database the public site records in', async () => {
    deployment('self', 'production', undefined);
    hostedMark.mockResolvedValueOnce({ _id: 'x' });
    await run();
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('logs nothing when that cannot be checked', async () => {
    deployment('self', 'production', undefined);
    hostedMark.mockRejectedValueOnce(new Error('mongo down'));
    expect((await run()).status).toBe(200);
    expect(logEvent).not.toHaveBeenCalled();
  });
});
