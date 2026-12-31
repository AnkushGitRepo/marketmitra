import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { evaluateAlerts, isNseSession, logEvent, hostedMark } = vi.hoisted(() => ({
  hostedMark: vi.fn<() => Promise<unknown>>(async () => null),
  logEvent: vi.fn(async () => undefined),
  evaluateAlerts: vi.fn(),
  isNseSession: vi.fn(),
}));
vi.mock('@/lib/alerts/evaluate', () => ({ evaluateAlerts }));
vi.mock('@/lib/alerts/marketHours', () => ({ isNseSession }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));
vi.mock('@/lib/costs/pausedJob', () => ({ pausedJob: async () => null }));
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ findOne: hostedMark }) }) }));

import { GET } from './route';

const call = (url = 'http://localhost/api/cron/evaluate-alerts', headers: Record<string, string> = {}) =>
  GET(new Request(url, { headers }));

beforeEach(() => {
  vi.clearAllMocks();
  isNseSession.mockReturnValue(true);
  evaluateAlerts.mockResolvedValue({ activeAlerts: 0, symbolsQuoted: 0, notified: 0, skippedNoData: 0, errors: 0 });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('cron auth guard', () => {
  it('503s in production when CRON_SECRET is not configured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CRON_SECRET', '');
    const res = await call();
    expect(res.status).toBe(503);
    expect(evaluateAlerts).not.toHaveBeenCalled();
  });

  it('runs in development when CRON_SECRET is not configured', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('CRON_SECRET', '');
    const res = await call();
    expect(res.status).toBe(200);
    expect(evaluateAlerts).toHaveBeenCalled();
  });

  it('401s when CRON_SECRET is set but the bearer token is wrong or missing', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    expect((await call()).status).toBe(401);
    expect((await call('http://localhost/api/cron/evaluate-alerts', { authorization: 'Bearer nope' })).status).toBe(401);
    expect(evaluateAlerts).not.toHaveBeenCalled();
  });

  it('runs when the bearer token matches', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    const res = await call('http://localhost/api/cron/evaluate-alerts', { authorization: 'Bearer s3cret' });
    expect(res.status).toBe(200);
    expect(evaluateAlerts).toHaveBeenCalledOnce();
  });
});

describe('cron trading-hours gate', () => {
  beforeEach(() => vi.stubEnv('CRON_SECRET', ''));

  it('no-ops outside the NSE session', async () => {
    isNseSession.mockReturnValue(false);
    const res = await call();
    const body = await res.json();
    expect(body.data).toMatchObject({ ran: false, reason: 'outside NSE trading session' });
    expect(evaluateAlerts).not.toHaveBeenCalled();
  });

  it('?force=1 bypasses the session gate', async () => {
    isNseSession.mockReturnValue(false);
    const res = await call('http://localhost/api/cron/evaluate-alerts?force=1');
    const body = await res.json();
    expect(body.data.ran).toBe(true);
    expect(evaluateAlerts).toHaveBeenCalled();
  });

  it('returns 500 (not a thrown error) when the cycle fails', async () => {
    evaluateAlerts.mockRejectedValue(new Error('mongo down'));
    const res = await call();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, error: 'mongo down' });
  });
});

describe('cron run record (#733)', () => {
  it('waits for the event write before answering, on success and on failure', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    let written = 0;
    const slow = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      written += 1;
      return undefined;
    };
    const auth = { authorization: 'Bearer s3cret' };
    logEvent.mockImplementationOnce(slow);
    await call('http://localhost/api/cron/evaluate-alerts?force=1', auth);
    expect(written).toBe(1);
    logEvent.mockImplementationOnce(slow);
    evaluateAlerts.mockRejectedValueOnce(new Error('boom'));
    await call('http://localhost/api/cron/evaluate-alerts?force=1', auth);
    expect(written).toBe(2);
  });
});

describe('cron run history (#998)', () => {
  const run = async (mode: string, nodeEnv: string, vercelEnv: string | undefined) => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', mode);
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('VERCEL_ENV', vercelEnv);
    return call('http://localhost/api/cron/evaluate-alerts?force=1', { authorization: 'Bearer s3cret' });
  };

  it('runs but logs nothing, success or failure, from a local build in hosted mode', async () => {
    expect((await run('hosted', 'production', undefined)).status).toBe(200);
    evaluateAlerts.mockRejectedValueOnce(new Error('boom'));
    expect((await run('hosted', 'production', undefined)).status).toBe(500);
    expect(evaluateAlerts).toHaveBeenCalledTimes(2);
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('logs from the Vercel production deployment', async () => {
    await run('hosted', 'production', 'production');
    expect(logEvent).toHaveBeenCalledTimes(1);
  });

  it('logs nothing from a local install on the database the public site records in', async () => {
    hostedMark.mockResolvedValueOnce({ _id: 'x' });
    await run('self', 'production', undefined);
    expect(logEvent).not.toHaveBeenCalled();
  });
});
