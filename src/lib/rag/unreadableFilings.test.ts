import { beforeEach, describe, expect, it, vi } from 'vitest';

const findOne = vi.fn<(q: unknown, o?: unknown) => Promise<unknown>>();
const updateOne = vi.fn<(q: unknown, u: unknown, o?: unknown) => Promise<unknown>>();
const collection = vi.fn((name: string) => ({ name, findOne, updateOne }));
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection }) }));

const { RETRY_UNREADABLE_AFTER_DAYS, rememberUnreadable, wasUnreadable } = await import('./unreadableFilings');

const URL_A = 'https://example.test/a.pdf';
const now = new Date('2026-06-15T00:00:00.000Z');

beforeEach(() => {
  findOne.mockReset();
  updateOne.mockReset();
  collection.mockClear();
});

describe('unreadable filings', () => {
  it('asks only for a failure newer than the retry window', async () => {
    findOne.mockResolvedValue({ _id: URL_A });
    expect(await wasUnreadable(URL_A, now)).toBe(true);
    const since = new Date(now.getTime() - RETRY_UNREADABLE_AFTER_DAYS * 86_400_000);
    expect(findOne).toHaveBeenCalledWith({ _id: URL_A, failedAt: { $gt: since } }, { projection: { _id: 1 } });
    expect(collection).toHaveBeenCalledWith('unreadableFilings');
  });

  it('says no when nothing recent is stored', async () => {
    findOne.mockResolvedValue(null);
    expect(await wasUnreadable(URL_A, now)).toBe(false);
  });

  it('keeps one row per URL with the latest failure', async () => {
    await rememberUnreadable(URL_A, now);
    expect(updateOne).toHaveBeenCalledWith({ _id: URL_A }, { $set: { failedAt: now } }, { upsert: true });
  });
});
