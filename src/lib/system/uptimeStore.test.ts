import { beforeEach, describe, expect, it, vi } from 'vitest';

type StoredDoc = {
  day: string;
  componentId: string;
  worstRank: 1 | 2 | 3;
  checksCount: number;
  okCount: number;
  degradedCount: number;
  downCount: number;
  issueCount: number;
  slotRanks?: Record<string, 1 | 2 | 3>;
  updates?: Array<{ time: string; label: string; note?: string }>;
  updatedAt: Date;
  writtenBy?: 'hosted';
};

let docs: StoredDoc[] = [];
let throwOnDb = false;

const fakeCol = {
  createIndexes: vi.fn(async () => {
    if (throwOnDb) throw new Error('mongo unavailable');
  }),
  updateOne: vi.fn(
    async (
      filter: { day: string; componentId: string },
      update: {
        $max?: Record<string, 1 | 2 | 3>;
        $inc?: {
          checksCount: number;
          okCount?: number;
          degradedCount?: number;
          downCount?: number;
          issueCount: number;
        };
        $set?: { updatedAt: Date; writtenBy?: 'hosted' };
        $push?: { updates: { $each: Array<{ time: string; label: string; note?: string }>; $slice: number } };
      }
    ) => {
      if (throwOnDb) throw new Error('mongo unavailable');
      let existing = docs.find((d) => d.day === filter.day && d.componentId === filter.componentId);
      if (!existing) {
        existing = {
          day: filter.day,
          componentId: filter.componentId,
          worstRank: 1,
          checksCount: 0,
          okCount: 0,
          degradedCount: 0,
          downCount: 0,
          issueCount: 0,
          slotRanks: {},
          updates: [],
          updatedAt: new Date(0),
        };
        docs.push(existing);
      }
      if (update.$max) {
        if (typeof update.$max.worstRank === 'number') {
          existing.worstRank = Math.max(existing.worstRank, update.$max.worstRank) as 1 | 2 | 3;
        }
        for (const [k, v] of Object.entries(update.$max)) {
          if (k.startsWith('slotRanks.')) {
            const slotKey = k.slice('slotRanks.'.length);
            existing.slotRanks = existing.slotRanks ?? {};
            existing.slotRanks[slotKey] = Math.max(existing.slotRanks[slotKey] ?? 0, v) as 1 | 2 | 3;
          }
        }
      }
      if (update.$inc) {
        existing.checksCount += update.$inc.checksCount;
        existing.okCount += update.$inc.okCount ?? 0;
        existing.degradedCount += update.$inc.degradedCount ?? 0;
        existing.downCount += update.$inc.downCount ?? 0;
        existing.issueCount += update.$inc.issueCount;
      }
      if (update.$set) {
        existing.updatedAt = update.$set.updatedAt;
        if (update.$set.writtenBy) existing.writtenBy = update.$set.writtenBy;
      }
      if (update.$push) {
        const merged = [...(existing.updates ?? []), ...update.$push.updates.$each];
        existing.updates = merged.slice(update.$push.updates.$slice);
      }
      return { acknowledged: true };
    }
  ),
  findOne: vi.fn(async (filter: { writtenBy: 'hosted' }) => {
    if (throwOnDb) throw new Error('mongo unavailable');
    return docs.find((d) => d.writtenBy === filter.writtenBy) ?? null;
  }),
  find: vi.fn((filter: { day?: { $gte: string } } = {}) => ({
    sort: () => ({
      limit: () => ({
        toArray: async () => {
          if (throwOnDb) throw new Error('mongo unavailable');
          const minDay = filter.day?.$gte ?? '';
          return docs.filter((d) => d.day >= minDay);
        },
      }),
    }),
  })),
};

vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => fakeCol }) }));

const { listComponentSnapshotsSince, recordComponentSnapshots } = await import('./uptimeStore');

beforeEach(() => {
  docs = [];
  throwOnDb = false;
  vi.clearAllMocks();
});

describe('uptimeStore', () => {
  const probe = [{ id: 'mongodb', label: 'MongoDB Atlas', status: 'down' as const }];
  const at = new Date('2026-12-08T08:00:00Z');

  it('leaves a history the hosted site writes to alone (#895)', async () => {
    await expect(recordComponentSnapshots(probe, at, 'hosted')).resolves.toBe(true);
    await expect(recordComponentSnapshots(probe, at, 'own')).resolves.toBe(false);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ checksCount: 1, writtenBy: 'hosted' });
  });

  it('keeps recording a self-hosted history of its own', async () => {
    await expect(recordComponentSnapshots(probe, at, 'own')).resolves.toBe(true);
    await expect(recordComponentSnapshots(probe, at, 'own')).resolves.toBe(true);
    expect(docs[0].checksCount).toBe(2);
    expect(docs[0].writtenBy).toBeUndefined();
  });

  it('atomically preserves worst daily status, skips not_configured, and sanitizes notes', async () => {
    const t1 = new Date('2026-12-08T08:00:00Z');
    const t2 = new Date('2026-12-08T09:00:00Z');

    await recordComponentSnapshots(
      [
        { id: 'fundamentals-api', label: 'Fundamentals API', status: 'down', detail: 'Not responding' },
        { id: 'rate-limit', label: 'Rate limiting', status: 'not_configured', detail: 'Self-host' },
      ],
      t1
    );
    await recordComponentSnapshots(
      [{ id: 'fundamentals-api', label: 'Fundamentals API', status: 'operational', latencyMs: 22 }],
      t2
    );

    const snaps = await listComponentSnapshotsSince('2026-12-01');
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toEqual({
      day: '2026-12-08',
      componentId: 'fundamentals-api',
      worstStatus: 'down',
      checksCount: 2,
      okCount: 1,
      degradedCount: 0,
      downCount: 1,
      issueCount: 1,
      slotStatuses: { 16: 'down', 18: 'up' },
      updates: [{ time: '08:00 UTC', label: 'Outage', note: 'Not responding' }],
    });
  });

  it('sanitizes raw host/driver error text (#312), enforces $slice:-6 and $gte filter, and retries index creation after recovery', async () => {
    const day = new Date('2026-12-08T01:00:00Z');
    const saved = await recordComponentSnapshots(
      [
        {
          id: 'mongodb',
          label: 'MongoDB Atlas',
          status: 'down',
          detail: 'mongodb+srv://user:pass@cluster0.internal:27017 ECONNREFUSED',
        },
        {
          id: 'fundamentals-api',
          label: 'Fundamentals API',
          status: 'degraded',
          detail: 'HTTP 503',
        },
      ],
      day
    );
    expect(saved).toBe(true);

    // Repeat 7 degraded checks on another day to verify $slice: -6 cap.
    for (let i = 0; i < 7; i++) {
      await recordComponentSnapshots(
        [
          {
            id: 'fundamentals-api',
            label: 'Fundamentals API',
            status: 'degraded',
            detail: `slow upstream internal-host:8420 #${i}`,
          },
        ],
        new Date(`2026-12-09T0${i}:00:00Z`)
      );
    }

    const recent = await listComponentSnapshotsSince('2026-12-09');
    expect(recent).toHaveLength(1);
    expect(recent[0].updates).toHaveLength(6);
    expect(recent[0].updates.every((u) => u.note === 'Degraded response')).toBe(true);

    const all = await listComponentSnapshotsSince('2026-12-01');
    expect(JSON.stringify(all)).not.toContain('cluster0.internal');
    expect(JSON.stringify(all)).not.toContain('internal-host');
    const apiDay8 = all.find((s) => s.day === '2026-12-08' && s.componentId === 'fundamentals-api');
    expect(apiDay8?.updates[0]?.note).toBe('HTTP 503');
  });

  it('returns false without throwing when MongoDB is unreachable and retries indexes on recovery', async () => {
    vi.resetModules();
    const freshStore = await import('./uptimeStore');
    vi.clearAllMocks();

    throwOnDb = true;
    await expect(
      freshStore.recordComponentSnapshots([{ id: 'mongodb', label: 'MongoDB Atlas', status: 'down' }])
    ).resolves.toBe(false);
    // A failed read is not an empty history: the caller has to be able to tell (#733).
    await expect(freshStore.listComponentSnapshotsSince('2026-12-01')).rejects.toThrow('mongo unavailable');

    throwOnDb = false;
    await expect(
      freshStore.recordComponentSnapshots([
        { id: 'mongodb', label: 'MongoDB Atlas', status: 'operational' },
      ])
    ).resolves.toBe(true);
    expect(fakeCol.createIndexes).toHaveBeenCalledTimes(2);
  });
});
