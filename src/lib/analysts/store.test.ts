import { beforeEach, describe, expect, it, vi } from 'vitest';

type Doc = Record<string, unknown> & { _id: { toString: () => string } };
const tables: Record<string, Doc[]> = {};
const matchValue = (actual: unknown, v: unknown): boolean => {
  if (v === null) return actual === null || actual === undefined;
  if (v && typeof v === 'object' && '$in' in v) return (v.$in as unknown[]).includes(actual);
  if (v && typeof v === 'object' && '$nin' in v) return !(v.$nin as unknown[]).includes(actual);
  if (v && typeof v === 'object' && '$lt' in v) return actual instanceof Date && actual.getTime() < (v.$lt as Date).getTime();
  if (v && typeof v === 'object' && '$lte' in v) return actual instanceof Date && actual.getTime() <= (v.$lte as Date).getTime();
  return actual instanceof Date && v instanceof Date ? actual.getTime() === v.getTime() : actual === v;
};
const match = (d: Doc, f: Record<string, unknown>): boolean =>
  Object.entries(f).every(([k, v]) => {
    if (k === '$or') return (v as Record<string, unknown>[]).some((alt) => match(d, alt));
    return k === '_id' ? String(d._id) === String(v) : matchValue(d[k], v);
  });

const col = (name: string) => ({
  createIndexes: vi.fn(async () => undefined),
  findOne: vi.fn(async (f: Record<string, unknown>) => (tables[name] ?? []).find((d) => match(d, f)) ?? null),
  countDocuments: vi.fn(async (f: Record<string, unknown>) => (tables[name] ?? []).filter((d) => match(d, f)).length),
  insertOne: vi.fn(async (d: Doc) => void (tables[name] ??= []).push(d)),
  updateOne: vi.fn(
    async (
      f: Record<string, unknown>,
      u: { $set?: Record<string, unknown>; $inc?: Record<string, number>; $setOnInsert?: Record<string, unknown> },
      o?: { upsert?: boolean }
    ) => {
      let d = (tables[name] ?? []).find((x) => match(x, f));
      if (!d && o?.upsert) {
        d = { ...f, ...u.$setOnInsert } as Doc;
        (tables[name] ??= []).push(d);
      }
      if (d) {
        Object.assign(d, u.$set ?? {});
        for (const [k, n] of Object.entries(u.$inc ?? {})) d[k] = ((d[k] as number | undefined) ?? 0) + n;
      }
      return { modifiedCount: d ? 1 : 0 };
    }
  ),
  findOneAndUpdate: vi.fn(async (f: Record<string, unknown>, u: { $inc: { count: number }; $setOnInsert: Record<string, unknown> }) => {
    let d = (tables[name] ?? []).find((x) => match(x, f));
    if (!d) {
      d = { ...f, ...u.$setOnInsert } as Doc;
      (tables[name] ??= []).push(d);
    }
    d.count = ((d.count as number | undefined) ?? 0) + u.$inc.count;
    return { ...d };
  }),
  deleteOne: vi.fn(async (f: Record<string, unknown>) => {
    const i = (tables[name] ?? []).findIndex((x) => match(x, f));
    if (i >= 0) tables[name].splice(i, 1);
    return { deletedCount: i >= 0 ? 1 : 0 };
  }),
  deleteMany: vi.fn(async () => undefined),
  aggregate: vi.fn((stages: Array<{ $match?: Record<string, unknown> }>) => ({
    toArray: async () => {
      const rows = (tables[name] ?? []).filter((d) => match(d, stages[0].$match ?? {})).sort((a, b) => (b.ts as Date).getTime() - (a.ts as Date).getTime());
      return [...new Set(rows.map((r) => r.symbol))].map((s) => ({ _id: s, doc: rows.find((r) => r.symbol === s) }));
    },
  })),
  find: vi.fn((f: Record<string, unknown>) => {
    let rows = (tables[name] ?? []).filter((d) => match(d, f));
    const chain = {
      sort: (s: Record<string, number>) => {
        const [k, dir] = Object.entries(s)[0];
        rows = [...rows].sort((a, b) => ((a[k] as Date | null)?.getTime?.() ?? 0) - ((b[k] as Date | null)?.getTime?.() ?? 0) || 0).map((x) => x);
        if (dir < 0) rows.reverse();
        return chain;
      },
      limit: (n: number) => {
        rows = rows.slice(0, n);
        return chain;
      },
      toArray: async () => rows,
    };
    return chain;
  }),
});
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: (n: string) => col(n) }) }));

const paused: string[] = [];
vi.mock('@/lib/account/lifecycleStore', () => ({ pausedUsersExcluded: async () => (paused.length ? { userId: { $nin: [...paused] } } : {}) }));

const store = await import('./store');
const NOW = new Date('2026-11-11T11:00:00Z');

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  paused.length = 0;
});

describe('holdings that still need an analyst', () => {
  const holding = (userId: string, symbol: string) => ({ _id: { toString: () => `${userId}${symbol}` }, userId, symbol }) as Doc;
  it('skips those that have one, those the user removed and repeat lots, however many holdings come before (#750)', async () => {
    tables.holdings = [...Array.from({ length: 600 }, () => holding('u1', 'HAS')), holding('u1', 'GONE'), holding('u1', 'new'), holding('u1', 'NEW'), holding('u2', 'HAS')];
    await store.spawnAnalyst('u1', 'HAS', 'holding', NOW);
    tables.analystRemovals = [holding('u1', 'GONE')];
    expect(await store.listMissingHoldingAnalysts()).toEqual([{ userId: 'u1', symbol: 'NEW' }, { userId: 'u2', symbol: 'HAS' }]);
  });
  it('leaves out paused accounts (#748) and users with no room for another', async () => {
    tables.holdings = [holding('gone', 'ACC'), holding('full', 'ACC'), holding('u1', 'ACC'), holding('u1', 'TCS')];
    paused.push('gone');
    for (let i = 0; i < store.MAX_ANALYSTS_PER_USER; i++) await store.spawnAnalyst('full', `S${i}`, 'watcher', NOW);
    for (let i = 0; i < store.MAX_ANALYSTS_PER_USER - 1; i++) await store.spawnAnalyst('u1', `S${i}`, 'watcher', NOW);
    expect(await store.listMissingHoldingAnalysts()).toEqual([{ userId: 'u1', symbol: 'ACC' }]);
    expect(await store.listMissingHoldingAnalysts('full')).toEqual([]);
  });
});

describe('spawnAnalyst', () => {
  it('creates an initializing analyst once and returns the existing one on a second call', async () => {
    const a = await store.spawnAnalyst('u1', 'acc', 'holding', NOW);
    expect(a).toMatchObject({ symbol: 'ACC', status: 'initializing', source: 'holding' });
    await store.spawnAnalyst('u1', 'ACC', 'watcher', NOW);
    expect(tables.stockAnalysts).toHaveLength(1);
    expect((await store.getAnalyst('u1', 'acc'))?.source).toBe('holding');
  });
  it('stops at the per-user analyst limit', async () => {
    for (let i = 0; i < store.MAX_ANALYSTS_PER_USER; i++) await store.spawnAnalyst('u1', `S${i}`, 'holding', NOW);
    expect(await store.spawnAnalyst('u1', 'ONEMORE', 'holding', NOW)).toBeNull();
    expect(await store.spawnAnalyst('u2', 'ONEMORE', 'holding', NOW)).not.toBeNull();
  });
});

describe('journaled event keys', () => {
  it('asks for one analyst only and answers with the keys that are there', async () => {
    tables.analystJournal = [{ _id: { toString: () => '1' }, eventKeys: ['price:d1', 'news:a'] }] as Doc[];
    const find = vi.fn(() => ({ toArray: async () => tables.analystJournal }));
    const spy = vi.spyOn(await import('@/lib/mongodb'), 'getDb').mockResolvedValueOnce({ collection: () => ({ find }) } as never);
    expect(await store.journaledKeys('u1', 'acc', ['news:a', 'news:b'])).toEqual(['news:a']);
    expect(find).toHaveBeenCalledWith({ userId: 'u1', symbol: 'ACC', eventKeys: { $in: ['news:a', 'news:b'] } }, { projection: { eventKeys: 1 } });
    spy.mockRestore();
  });
});

describe('dossier and status', () => {
  it('saving a dossier makes the analyst active and clears any note', async () => {
    await store.spawnAnalyst('u1', 'ACC', 'holding', NOW);
    await store.setStatus('u1', 'ACC', 'initializing', 'Waiting for an AI key.', NOW);
    await store.saveDossier('u1', 'ACC', { summary: 's', business: 'b', strengths: [], vulnerabilities: [], notAvailable: [], generatedAt: '', model: '' }, { seenNewsUrls: [], seenDocUrls: [], resultsKey: null, atRangeHigh: false, atRangeLow: false }, NOW);
    expect(await store.getAnalyst('u1', 'ACC')).toMatchObject({ status: 'active', statusNote: null, lastCheckedAt: NOW });
  });
});

describe('unexpected failures (#148)', () => {
  const stall = async (user: string, symbol: string, note: string) => {
    await store.spawnAnalyst(user, symbol, 'holding', NOW);
    await store.setStatus(user, symbol, 'error', note, NOW);
  };
  it('re-queues an analyst after an unexpected failure, then stalls it once the attempts are used up, and a built dossier resets the count', async () => {
    await store.spawnAnalyst('u1', 'ACC', 'holding', NOW);
    expect(await store.markFailure('u1', 'ACC', NOW)).toBe('initializing');
    expect(await store.markFailure('u1', 'ACC', NOW)).toBe('initializing');
    expect(await store.markFailure('u1', 'ACC', NOW)).toBe('error');
    expect(await store.getAnalyst('u1', 'ACC')).toMatchObject({ status: 'error', retryCount: 3 });
    await store.saveDossier('u1', 'ACC', { summary: 's', business: 'b', strengths: [], vulnerabilities: [], notAvailable: [], generatedAt: '', model: '' }, { seenNewsUrls: [], seenDocUrls: [], resultsKey: null, atRangeHigh: false, atRangeLow: false }, NOW);
    expect(await store.getAnalyst('u1', 'ACC')).toMatchObject({ status: 'active', retryCount: 0 });
    expect(await store.markFailure('u1', 'NOPE', NOW)).toBeNull();
  });
  it('re-queues analysts left stalled by the old catch-all, but not provider or data errors, and only for the scoped user', async () => {
    await stall('u1', 'ACC', 'The analyst hit an unexpected error. Resume it to try again.');
    await stall('u1', 'PNB', 'The AI provider returned an error: quota');
    await stall('u2', 'TCS', 'The analyst hit an unexpected error. Resume it to try again.');
    expect(await store.requeueRetryable('u1', NOW)).toBe(1);
    expect(await store.getAnalyst('u1', 'ACC')).toMatchObject({ status: 'initializing', retryCount: 1 });
    expect((await store.getAnalyst('u1', 'ACC'))?.statusNote).toMatch(/Retrying after a temporary error/);
    expect((await store.getAnalyst('u1', 'PNB'))?.status).toBe('error');
    expect((await store.getAnalyst('u2', 'TCS'))?.status).toBe('error');
    expect(await store.requeueRetryable(undefined, NOW)).toBe(1);
    expect((await store.getAnalyst('u2', 'TCS'))?.status).toBe('initializing');
  });
  it('gives up after the retry limit instead of looping forever', async () => {
    await stall('u1', 'ACC', 'The analyst hit an unexpected error. Resume it to try again.');
    for (let i = 0; i < 3; i++) {
      expect(await store.requeueRetryable('u1', NOW)).toBe(1);
      await store.setStatus('u1', 'ACC', 'error', 'The analyst hit an unexpected error. Resume it to try again.', NOW);
    }
    expect(await store.requeueRetryable('u1', NOW)).toBe(0);
  });
});

describe('requeueStalled (#149)', () => {
  it("re-queues only this user's stalled analysts: built ones and other users' are left alone", async () => {
    await store.spawnAnalyst('u1', 'ACC', 'holding', NOW);
    await store.setStatus('u1', 'ACC', 'error', 'The AI provider returned an error: quota', NOW);
    await store.spawnAnalyst('u1', 'PNB', 'holding', NOW);
    await store.setStatus('u1', 'PNB', 'error', 'The analyst hit an unexpected error several times in a row.', NOW);
    await store.spawnAnalyst('u1', 'TCS', 'holding', NOW);
    await store.saveDossier('u1', 'TCS', { summary: 's', business: 'b', strengths: [], vulnerabilities: [], notAvailable: [], generatedAt: '', model: '' }, { seenNewsUrls: [], seenDocUrls: [], resultsKey: null, atRangeHigh: false, atRangeLow: false }, NOW);
    await store.setStatus('u1', 'TCS', 'error', 'later check failed', NOW);
    await store.spawnAnalyst('u2', 'ACC', 'holding', NOW);
    await store.setStatus('u2', 'ACC', 'error', 'x', NOW);
    expect(await store.requeueStalled('u1', NOW)).toBe(2);
    expect(await store.getAnalyst('u1', 'ACC')).toMatchObject({ status: 'initializing', retryCount: 0 });
    expect((await store.getAnalyst('u1', 'PNB'))?.status).toBe('initializing');
    expect((await store.getAnalyst('u1', 'TCS'))?.status).toBe('error');
    expect((await store.getAnalyst('u2', 'ACC'))?.status).toBe('error');
  });
});

describe('journal', () => {
  it('lists the newest entry first and caps the page size', async () => {
    for (let i = 0; i < 3; i++) await store.appendJournal({ userId: 'u1', symbol: 'ACC', ts: new Date(NOW.getTime() + i * 1000).toISOString(), kind: 'price', title: `t${i}`, body: null, impact: null, alert: 'low' });
    const list = await store.listJournal('u1', 'acc');
    expect(list.map((e) => e.title)).toEqual(['t2', 't1', 't0']);
    expect((await store.latestEntries('u1', ['ACC']))['ACC'].title).toBe('t2');
    await store.appendJournal({ userId: 'u2', symbol: 'ACC', ts: new Date(NOW.getTime() + 9000).toISOString(), kind: 'price', title: 'other user', body: null, impact: null, alert: 'low' });
    expect(Object.keys(await store.latestEntries('u1', ['ACC', 'NONE']))).toEqual(['ACC']);
    expect((await store.latestEntries('u1', ['ACC'])).ACC.title).toBe('t2');
    expect(await store.latestEntries('u1', [])).toEqual({});
  });
});

describe('daily usage', () => {
  it('counts per India day and starts again the next day', async () => {
    await store.reserveCall('u1', 20, NOW);
    await store.reserveCall('u1', 20, NOW);
    expect(await store.getUsage('u1', NOW)).toEqual({ day: '2026-11-11', count: 2 });
    expect(await store.getUsage('u1', new Date('2026-11-12T11:00:00Z'))).toEqual({ day: '2026-11-12', count: 0 });
  });
  it('refuses a call over the cap without counting it, and gives back one never made', async () => {
    expect(await store.reserveCall('u1', 1, NOW)).toBe(true);
    expect(await store.reserveCall('u1', 1, NOW)).toBe(false);
    expect((await store.getUsage('u1', NOW)).count).toBe(1);
    await store.releaseCall('u1', NOW);
    expect((await store.getUsage('u1', NOW)).count).toBe(0);
  });
});

describe('what the cron picks up', () => {
  it('lists initializing analysts, and only active ones whose end-of-day check is due', async () => {
    await store.spawnAnalyst('u1', 'NEW', 'holding', NOW);
    await store.spawnAnalyst('u1', 'DUE', 'holding', NOW);
    await store.spawnAnalyst('u1', 'DONE', 'holding', NOW);
    const watch = { seenNewsUrls: [], seenDocUrls: [], resultsKey: null, atRangeHigh: false, atRangeLow: false };
    const dossier = { summary: 's', business: 'b', strengths: [], vulnerabilities: [], notAvailable: [], generatedAt: '', model: '' };
    await store.saveDossier('u1', 'DUE', dossier, watch, new Date('2026-11-10T11:00:00Z'));
    await store.saveDossier('u1', 'DONE', dossier, watch, new Date('2026-11-11T10:45:00Z'));
    expect((await store.listInitializing(10)).map((a) => a.symbol)).toEqual(['NEW']);
    expect((await store.listDueForHeartbeat(NOW, 10)).map((a) => a.symbol)).toEqual(['DUE']);
    expect(await store.countDueForHeartbeat(NOW)).toBe(1);
  });
  it('finds a due analyst behind any number that are already done, and none before 16:00 IST (#750)', async () => {
    const watch = { seenNewsUrls: [], seenDocUrls: [], resultsKey: null, atRangeHigh: false, atRangeLow: false };
    const dossier = { summary: 's', business: 'b', strengths: [], vulnerabilities: [], notAvailable: [], generatedAt: '', model: '' };
    for (let i = 0; i < 9; i++) {
      await store.spawnAnalyst('u1', `DONE${i}`, 'holding', NOW);
      await store.saveDossier('u1', `DONE${i}`, dossier, watch, new Date('2026-11-11T10:45:00Z'));
    }
    await store.spawnAnalyst('u1', 'DUE', 'holding', NOW);
    await store.saveDossier('u1', 'DUE', dossier, watch, new Date('2026-11-10T11:00:00Z'));
    await store.markAttempt('u1', 'DUE', new Date('2026-11-11T10:50:00Z'));
    expect((await store.listDueForHeartbeat(NOW, 1)).map((a) => a.symbol)).toEqual(['DUE']);
    expect(await store.listDueForHeartbeat(new Date('2026-11-11T08:00:00Z'), 1)).toEqual([]);
    expect(await store.countDueForHeartbeat(new Date('2026-11-11T08:00:00Z'))).toBe(0);
  });
});

describe('queue fairness and guards (#747)', () => {
  const watch = { seenNewsUrls: [], seenDocUrls: [], resultsKey: null, atRangeHigh: false, atRangeLow: false };
  const dossier = { summary: 's', business: 'b', strengths: [], vulnerabilities: [], notAvailable: [], generatedAt: '', model: '' };

  it('counts daily usage with one atomic increment, so parallel bumps are not lost', async () => {
    await Promise.all([store.reserveCall('u1', 20, NOW), store.reserveCall('u1', 20, NOW), store.reserveCall('u1', 20, NOW)]);
    expect((await store.getUsage('u1', NOW)).count).toBe(3);
    expect(tables.analystUsage).toHaveLength(1);
  });

  it('moves a waiting analyst to the back of the dossier queue when it is passed over', async () => {
    await store.spawnAnalyst('u1', 'OLD', 'holding', new Date('2026-11-01T00:00:00Z'));
    await store.spawnAnalyst('u2', 'NEWER', 'holding', new Date('2026-11-02T00:00:00Z'));
    await store.deferAnalyst('u1', 'OLD', NOW);
    expect((await store.listInitializing(1)).map((a) => a.symbol)).toEqual(['NEWER']);
  });

  it('moves an analyst whose check did not complete behind the others', async () => {
    await store.spawnAnalyst('u1', 'BROKEN', 'holding', NOW);
    await store.spawnAnalyst('u2', 'HEALTHY', 'holding', NOW);
    const yesterday = new Date('2026-11-10T11:00:00Z');
    await store.saveDossier('u1', 'BROKEN', dossier, watch, new Date('2026-11-09T11:00:00Z'));
    await store.saveDossier('u2', 'HEALTHY', dossier, watch, yesterday);
    await store.markAttempt('u1', 'BROKEN', NOW);
    expect((await store.listDueForHeartbeat(NOW, 1)).map((a) => a.symbol)).toEqual(['HEALTHY']);
  });

  it('a built dossier does not un-pause a paused analyst', async () => {
    await store.spawnAnalyst('u1', 'ACC', 'watcher', NOW);
    await store.setStatus('u1', 'ACC', 'paused', 'Paused by you', NOW);
    await store.saveDossier('u1', 'ACC', dossier, watch, NOW);
    expect((await store.getAnalyst('u1', 'ACC'))?.status).toBe('paused');
  });

  it('an unexpected failure never knocks a built analyst back out of service', async () => {
    await store.spawnAnalyst('u1', 'ACC', 'watcher', NOW);
    await store.saveDossier('u1', 'ACC', dossier, watch, NOW);
    expect(await store.markFailure('u1', 'ACC', NOW)).toBe('active');
    expect((await store.getAnalyst('u1', 'ACC'))?.status).toBe('active');
  });
});

describe('claimAnalyst (#748)', () => {
  it('gives one claim at a time, and a new one once it is released or has run out', async () => {
    await store.spawnAnalyst('u1', 'ACC', 'holding', NOW);
    const first = await store.claimAnalyst('u1', 'acc', NOW);
    expect(first).not.toBeNull();
    expect(await store.claimAnalyst('u1', 'ACC', NOW)).toBeNull();
    await store.releaseAnalyst('u1', 'ACC', first!);
    expect(await store.claimAnalyst('u1', 'ACC', NOW)).not.toBeNull();
    expect(await store.claimAnalyst('u1', 'ACC', new Date(NOW.getTime() + store.LEASE_MS))).not.toBeNull();
  });
});

describe('a removed analyst stays removed (#748)', () => {
  it('is not recreated by the holdings backfill, but can be deployed or added again', async () => {
    await store.spawnAnalyst('u1', 'ACC', 'holding', NOW);
    await store.deleteAnalyst('u1', 'ACC');
    expect(await store.spawnAnalyst('u1', 'ACC', 'holding', NOW)).toBeNull();
    expect(await store.spawnAnalyst('u2', 'ACC', 'holding', NOW)).not.toBeNull();

    await store.forgetRemoval('u1', 'acc');
    expect(await store.spawnAnalyst('u1', 'ACC', 'holding', NOW)).not.toBeNull();

    await store.deleteAnalyst('u1', 'ACC');
    expect(await store.spawnAnalyst('u1', 'ACC', 'watcher', NOW)).not.toBeNull();
    expect(tables.analystRemovals?.filter((d) => d.userId === 'u1')).toHaveLength(0);
  });

  it('records nothing for a stock that had no analyst', async () => {
    await store.deleteAnalyst('u1', 'ACC');
    expect(tables.analystRemovals ?? []).toHaveLength(0);
  });
});
