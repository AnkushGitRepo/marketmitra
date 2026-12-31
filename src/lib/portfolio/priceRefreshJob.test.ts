import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const distinct = vi.fn<(field: string, filter: unknown) => Promise<string[]>>();
const findOne = vi.fn<(filter: { _id: string }) => Promise<{ symbol: string } | null>>();
const updateOne = vi.fn<(filter: { _id: string }, update: unknown, options: unknown) => Promise<void>>();
const hosted = vi.fn(() => true);
const paused = vi.fn(async (): Promise<{ userId?: { $nin: string[] } }> => ({ userId: { $nin: ['user_paused'] } }));
const logEvent = vi.fn<(entry: { level: string; meta?: unknown }) => Promise<void>>(async () => undefined);

vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({
    collection: (name: string) => (name === 'holdings' ? { distinct, createIndexes: async () => [] } : { findOne, updateOne }),
  }),
}));
vi.mock('@/lib/deployment-mode', () => ({ isHosted: () => hosted() }));
vi.mock('@/lib/account/lifecycleStore', () => ({ pausedUsersExcluded: () => paused() }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: (entry: { level: string }) => logEvent(entry) }));

import { runPriceHistoryRefresh } from './priceRefreshJob';

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const answer = (status = 200, headers: Record<string, string> = {}) => new Response('[]', { status, headers });
const noWait = { sleep: async () => undefined };

describe('runPriceHistoryRefresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hosted.mockReturnValue(true);
    distinct.mockResolvedValue(['TCS', 'M&M']);
    findOne.mockResolvedValue(null);
    updateOne.mockResolvedValue(undefined);
    fetchMock.mockImplementation(async () => answer());
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('FUNDAMENTALS_API_URL', 'http://data.test/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('asks the data service for held symbols only, with no header or other trace of who holds them', async () => {
    const result = await runPriceHistoryRefresh(noWait);
    expect(distinct).toHaveBeenCalledWith('symbol', { userId: { $nin: ['user_paused'] } });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://data.test/companies/M%26M/prices?period=1mo',
      'http://data.test/companies/TCS/prices?period=1mo',
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.headers).toBeUndefined();
      expect(init?.cache).toBe('no-store');
    }
    expect(result).toMatchObject({ held: 2, refreshed: 2, failed: 0, remaining: 0, rateLimited: false });
  });

  it('covers only the local user when self-hosted', async () => {
    hosted.mockReturnValue(false);
    await runPriceHistoryRefresh(noWait);
    expect(distinct).toHaveBeenCalledWith('symbol', { userId: 'local' });
    expect(paused).not.toHaveBeenCalled();
    expect(updateOne.mock.calls[0][0]).toEqual({ _id: 'local' });
  });

  it('leaves out anything that is not a ticker', async () => {
    distinct.mockResolvedValue(['..', '.', 'a/b', 'TCS']);
    expect(await runPriceHistoryRefresh(noWait)).toMatchObject({ held: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads the answer: unknown symbol, nothing newer, rate limit and failure', async () => {
    distinct.mockResolvedValue(['A', 'B', 'C', 'D']);
    const byName: Record<string, Response> = {
      A: answer(404),
      B: answer(200, { 'x-history-state': 'not-updated' }),
      C: answer(500),
      D: answer(429),
    };
    fetchMock.mockImplementation(async (url) => byName[url.split('/companies/')[1][0]]);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await runPriceHistoryRefresh(noWait)).toMatchObject({
      unknown: 1,
      notUpdated: 1,
      failed: 1,
      rateLimited: true,
      remaining: 1,
    });
  });

  it('starts after where the last run stopped and saves where this one did', async () => {
    findOne.mockResolvedValue({ symbol: 'M&M' });
    await runPriceHistoryRefresh(noWait);
    expect(fetchMock.mock.calls[0][0]).toContain('/TCS/');
    expect(updateOne).toHaveBeenCalledWith({ _id: 'hosted' }, { $set: { symbol: 'M&M' } }, { upsert: true });
  });

  it('logs counts and never a symbol', async () => {
    await runPriceHistoryRefresh(noWait);
    const logged = JSON.stringify(logEvent.mock.calls);
    expect(logged).toContain('cron:refresh-price-history');
    expect(logged).not.toContain('TCS');
  });
});
