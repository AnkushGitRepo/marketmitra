import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  revalidateTag: vi.fn(),
  LowQuoteCoverageError: class LowQuoteCoverageError extends Error {},
}));
vi.mock('next/cache', () => ({ revalidateTag: mocks.revalidateTag }));
vi.mock('@/lib/screener/bulkQuotes', () => ({
  refreshScreenerQuotes: mocks.refresh,
  LowQuoteCoverageError: mocks.LowQuoteCoverageError,
}));
vi.mock('@/lib/costs/pausedJob', () => ({ pausedJob: vi.fn(async () => null) }));
vi.mock('@/lib/security/cronAuth', () => ({ authorizeCronOrSelfHost: vi.fn(() => ({ ok: true })) }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: vi.fn() }));

const { POST } = await import('./route');
const call = () => POST(new Request('http://x.test/api/cron/refresh-screener-quotes', { method: 'POST' }));

describe('POST /api/cron/refresh-screener-quotes', () => {
  beforeEach(() => {
    vi.stubEnv('SCREENER_INGEST_TOKEN', 't');
    mocks.refresh.mockReset();
    mocks.revalidateTag.mockReset();
  });

  it('expires the screener cache after a successful run', async () => {
    mocks.refresh.mockResolvedValue({ universe: 1, quoted: 1, ingested: 1, skipped: 0 });
    expect((await call()).status).toBe(200);
    expect(mocks.revalidateTag).toHaveBeenCalledWith('screener', { expire: 0 });
  });

  it('expires it too when coverage was low, because the quotes it got were stored', async () => {
    mocks.refresh.mockRejectedValue(new mocks.LowQuoteCoverageError('only 1 of 5'));
    expect((await call()).status).toBe(500);
    expect(mocks.revalidateTag).toHaveBeenCalledWith('screener', { expire: 0 });
  });

  it('keeps the cached answers when the run failed otherwise', async () => {
    mocks.refresh.mockRejectedValue(new Error('data service down'));
    expect((await call()).status).toBe(500);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });
});
