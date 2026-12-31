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
  updateOne: vi.fn(async (filter: { _id: string }, update: Record<string, Record<string, unknown>>, opts?: { upsert?: boolean }) => {
    let doc = store.find((d) => String(d._id) === filter._id);
    const matchedCount = doc ? 1 : 0;
    if (!doc) {
      if (!opts?.upsert) return { matchedCount };
      const { ts, level, source, message, ...rest } = update.$setOnInsert;
      doc = { _id: filter._id, ts, level, source, message, meta: {} } as unknown as Doc;
      for (const [k, v] of Object.entries(rest)) doc.meta![k.replace('meta.', '')] = v;
      store.push(doc);
    }
    doc.meta!.count = ((doc.meta!.count as number) ?? 0) + (update.$inc['meta.count'] as number);
    doc.meta!.lastSeenAt = update.$set['meta.lastSeenAt'];
    return { matchedCount };
  }),
  countDocuments: vi.fn(async (filter: Record<string, unknown>) => store.filter((d) => matches(d, filter)).length),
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
  logRepeatedEvent,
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

  it('trims long lists and strings in oversized meta and keeps the counts', async () => {
    const errors = Array.from({ length: 300 }, (_, i) => `news https://example.com/${i}: ${'x'.repeat(500)}`);
    await logEvent({ level: 'info', source: 'a', message: 'm', meta: { indexed: 12, pruned: 3, errors } });
    const meta = store[0].meta as { errors: string[] };
    expect(meta).toMatchObject({ indexed: 12, pruned: 3, errorsCount: 300, truncated: true });
    expect(meta.errors).toHaveLength(5);
    expect(meta.errors[0]).toHaveLength(200);
    expect(JSON.stringify(meta).length).toBeLessThanOrEqual(4000);
  });

  it('keeps the scalar fields when trimming is not enough', async () => {
    const wide = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, { note: 'x'.repeat(100) }]));
    await logEvent({ level: 'info', source: 'a', message: 'm', meta: { indexed: 7, wide } });
    expect(store[0].meta).toEqual({ indexed: 7, truncated: true });
  });

  it('leaves small meta alone', async () => {
    const at = new Date('2026-12-29T00:00:00Z');
    await logEvent({ level: 'info', source: 'a', message: 'm', meta: { ok: 1, at } });
    expect(store[0].meta).toEqual({ ok: 1, at });
  });

  it('still records an event whose meta cannot be serialised', async () => {
    const loop: Record<string, unknown> = { n: 1 };
    loop.self = loop;
    await logEvent({ level: 'info', source: 'a', message: 'm', meta: loop });
    expect(store[0].meta).toMatchObject({ n: 1, truncated: true });
    expect(() => JSON.stringify(store[0].meta)).not.toThrow();
  });

  it('gives up on a hung write, so an awaited run record cannot hang a cron', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fakeCol.insertOne.mockImplementationOnce(() => new Promise<never>(() => undefined));
    vi.useFakeTimers();
    let done = false;
    const pending = logEvent({ level: 'info', source: 'cron:x', message: 'ran' }).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(5100);
    expect(done).toBe(true);
    await pending;
    vi.useRealTimers();
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('cron:x'), expect.stringContaining('timed out'));
    spy.mockRestore();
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

describe('logRepeatedEvent', () => {
  const input = { level: 'error' as const, source: 'error:server', message: 'boom', key: 'k1', maxPerHour: 2, meta: { route: '/news' } };

  it('keeps one entry per hour for the same key and counts the repeats', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T10:05:00Z'));
    await logRepeatedEvent(input);
    await logRepeatedEvent(input);
    expect(store).toHaveLength(1);
    expect(store[0].meta).toMatchObject({ route: '/news', count: 2 });
    vi.setSystemTime(new Date('2026-12-31T11:05:00Z'));
    await logRepeatedEvent(input);
    expect(store).toHaveLength(2);
    vi.useRealTimers();
  });

  it('stops adding new entries for a source past the hourly limit, but still counts known ones', async () => {
    for (const key of ['a', 'b', 'c']) await logRepeatedEvent({ ...input, key });
    expect(store).toHaveLength(2);
    await logRepeatedEvent({ ...input, key: 'a' });
    expect(store[0].meta).toMatchObject({ count: 2 });
  });

  it('never throws', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fakeCol.updateOne.mockImplementationOnce(async () => {
      throw new Error('store down');
    });
    await expect(logRepeatedEvent(input)).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
