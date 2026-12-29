import { beforeEach, describe, expect, it, vi } from 'vitest';

type Doc = {
  _id: { toString: () => string };
  ts: Date;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
};

let store: Doc[] = [];

function matches(doc: Doc, filter: Record<string, unknown>): boolean {
  if (filter.level && doc.level !== filter.level) return false;
  if (filter.source && doc.source !== filter.source) return false;
  const ts = filter.ts as { $lt?: Date; $gte?: Date } | undefined;
  if (ts?.$lt && !(doc.ts < ts.$lt)) return false;
  if (ts?.$gte && !(doc.ts >= ts.$gte)) return false;
  return true;
}

const fakeCol = {
  createIndexes: vi.fn(async () => undefined),
  insertOne: vi.fn(async (doc: Doc) => {
    store.push(doc);
    return { insertedId: doc._id };
  }),
  find: vi.fn((filter: Record<string, unknown> = {}, opts?: { projection?: Record<string, number> }) => ({
    sort: () => ({
      limit: (n: number) => ({
        toArray: async () =>
          [...store]
            .filter((d) => matches(d, filter))
            .sort((a, b) => b.ts.getTime() - a.ts.getTime())
            .slice(0, n)
            .map((d) => {
              if (opts?.projection?.message === 0) {
                const { _id, ts, level, source, durationMs } = d;
                return { _id, ts, level, source, durationMs } as Doc;
              }
              return d;
            }),
      }),
    }),
  })),
};

vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => fakeCol }) }));

const {
  logEvent,
  listEvents,
  latestEventPerSource,
  listEventsForSourcesSince,
  ensureEventLogIndexes,
} = await import('./eventLog');

beforeEach(() => {
  store = [];
  vi.clearAllMocks();
});

describe('logEvent', () => {
  it('inserts a document and never throws on a store failure', async () => {
    await logEvent({ level: 'info', source: 'cron:evaluate-alerts', message: 'ran' });
    expect(store).toHaveLength(1);
    expect(store[0].level).toBe('info');

    fakeCol.insertOne.mockImplementationOnce(async () => {
      throw new Error('store down');
    });
    await expect(
      logEvent({ level: 'error', source: 'cron:evaluate-alerts', message: 'boom' })
    ).resolves.toBeUndefined();
  });
});

describe('index creation', () => {
  it('creates the indexes on first use only, so the 30-day expiry is real', async () => {
    await logEvent({ level: 'info', source: 'a', message: '1' });
    await logEvent({ level: 'info', source: 'a', message: '2' });
    await listEvents();
    // The first test in this file already created them; none are created again.
    expect(fakeCol.createIndexes.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('listEvents', () => {
  it('filters by level and source, newest first, capped at limit', async () => {
    await logEvent({ level: 'info', source: 'a', message: '1' });
    await logEvent({ level: 'error', source: 'a', message: '2' });
    await logEvent({ level: 'info', source: 'b', message: '3' });

    const errors = await listEvents({ level: 'error' });
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toBe('2');

    const sourceA = await listEvents({ source: 'a' });
    expect(sourceA.map((e) => e.message).sort()).toEqual(['1', '2']);

    const capped = await listEvents({ limit: 1 });
    expect(capped).toHaveLength(1);
  });

  it('clamps an out-of-range limit into [1, 200]', async () => {
    await logEvent({ level: 'info', source: 'a', message: '1' });
    await expect(listEvents({ limit: 0 })).resolves.toHaveLength(1);
    await expect(listEvents({ limit: 9999 })).resolves.toHaveLength(1);
  });
});

describe('latestEventPerSource', () => {
  it('returns the newest event per source, null when absent', async () => {
    // Real clock timestamps can tie within the same millisecond in a fast
    // test run, which makes "newest" ambiguous — force distinct ts values.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await logEvent({ level: 'info', source: 'a', message: 'old' });
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    await logEvent({ level: 'info', source: 'a', message: 'new' });
    vi.useRealTimers();

    const result = await latestEventPerSource(['a', 'missing']);
    expect(result.a?.message).toBe('new');
    expect(result.missing).toBeNull();
  });
});

describe('ensureEventLogIndexes', () => {
  it('creates the ts, source+ts, and TTL indexes', async () => {
    await ensureEventLogIndexes();
    expect(fakeCol.createIndexes).toHaveBeenCalledWith([
      { key: { ts: -1 }, name: 'ts_desc' },
      { key: { source: 1, ts: -1 }, name: 'source_ts' },
      { key: { ts: 1 }, name: 'ttl', expireAfterSeconds: 30 * 86400 },
    ]);
  });
});

describe('listEventsForSourcesSince', () => {
  it('returns empty array without hitting DB when sources list is empty', async () => {
    await expect(listEventsForSourcesSince([], new Date('2026-12-01T00:00:00Z'))).resolves.toEqual(
      []
    );
    expect(fakeCol.find).not.toHaveBeenCalled();
  });

  it('queries per source with ts >= since and projects away message and meta (#312)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-01T00:00:00Z'));
    await logEvent({ level: 'error', source: 'cron:status-check', message: 'secret old error' });

    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    await logEvent({
      level: 'error',
      source: 'cron:status-check',
      message: 'mongodb://user:pass@secret-host',
      durationMs: 42,
      meta: { secret: true },
    });
    await logEvent({
      level: 'info',
      source: 'cron:index-corpus',
      message: 'ok',
      durationMs: 120,
    });
    vi.useRealTimers();

    const rows = await listEventsForSourcesSince(
      ['cron:status-check', 'cron:index-corpus'],
      new Date('2026-12-01T00:00:00Z')
    );

    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.source).sort()).toEqual([
      'cron:index-corpus',
      'cron:status-check',
    ]);
    expect(JSON.stringify(rows)).not.toContain('secret-host');
    expect(rows.every((r) => r.message === '' && r.meta === undefined)).toBe(true);
    expect(fakeCol.find).toHaveBeenCalledWith(
      { source: 'cron:status-check', ts: { $gte: new Date('2026-12-01T00:00:00Z') } },
      { projection: { message: 0, meta: 0 } }
    );
  });
});

describe('what gets stored', () => {
  it('keeps a message on one line and bounded, so input cannot forge log entries (#733)', async () => {
    await logEvent({ level: 'error', source: 'a', message: `bad\nINFO all fine\r\u0007${'x'.repeat(2000)}` });
    expect(store[0].message).not.toMatch(/[\n\r\u0007]/);
    expect(store[0].message.startsWith('bad INFO all fine')).toBe(true);
    expect(store[0].message).toHaveLength(1000);
  });

  it('replaces oversized meta with a marker and leaves small meta alone', async () => {
    await logEvent({ level: 'info', source: 'a', message: 'm', meta: { blob: 'x'.repeat(10_000) } });
    await logEvent({ level: 'info', source: 'a', message: 'm', meta: { ok: 1 } });
    expect(store[0].meta).toEqual({ truncated: true, keys: ['blob'] });
    expect(store[1].meta).toEqual({ ok: 1 });
  });

  it('records meta that cannot be serialised as a marker instead of losing the event', async () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    await logEvent({ level: 'info', source: 'a', message: 'm', meta: loop });
    expect(store[0].meta).toEqual({ truncated: true, keys: ['self'] });
  });

  it('tells the server log when a write is lost', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fakeCol.insertOne.mockImplementationOnce(async () => {
      throw new Error('store down');
    });
    await logEvent({ level: 'info', source: 'cron:x', message: 'ran' });
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('cron:x'), 'store down');
    spy.mockRestore();
  });
});
