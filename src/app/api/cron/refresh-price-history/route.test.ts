import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const run = vi.fn();
const paused = vi.fn<(source: string) => Promise<Response | null>>(async () => null);
const logEvent = vi.fn<(entry: { level: string }) => Promise<void>>(async () => undefined);
vi.mock('@/lib/portfolio/priceRefreshJob', () => ({
  PRICE_REFRESH_SOURCE: 'cron:refresh-price-history',
  runPriceHistoryRefresh: () => run(),
}));
vi.mock('@/lib/costs/pausedJob', () => ({ pausedJob: (source: string) => paused(source) }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: (entry: { level: string }) => logEvent(entry) }));

import { GET, POST } from './route';

const req = (auth?: string) =>
  new Request('http://localhost/api/cron/refresh-price-history', {
    method: 'POST',
    headers: auth ? { authorization: auth } : {},
  });
const counts = { held: 2, refreshed: 2, notUpdated: 0, unknown: 0, failed: 0, remaining: 0, rateLimited: false };

describe('/api/cron/refresh-price-history', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    run.mockResolvedValue(counts);
    paused.mockResolvedValue(null);
    vi.stubEnv('CRON_SECRET', 's3cret');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('refuses a missing or wrong bearer and does no work', async () => {
    expect((await POST(req())).status).toBe(401);
    expect((await GET(req('Bearer nope'))).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it('returns the counts', async () => {
    const res = await POST(req('Bearer s3cret'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: counts });
  });

  it('does nothing when the scheduled-jobs kill switch is on', async () => {
    paused.mockResolvedValue(Response.json({ success: true, data: { skipped: 'stopped' } }));
    await POST(req('Bearer s3cret'));
    expect(paused).toHaveBeenCalledWith('cron:refresh-price-history');
    expect(run).not.toHaveBeenCalled();
  });

  it('answers 502 when every attempt failed, so the workflow run shows it', async () => {
    run.mockResolvedValue({ ...counts, refreshed: 0, failed: 2 });
    expect((await POST(req('Bearer s3cret'))).status).toBe(502);
  });

  it('answers 500 without the error text, which could name a host', async () => {
    run.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1'));
    const res = await POST(req('Bearer s3cret'));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('10.0.0.1');
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ level: 'error' }));
  });
});
