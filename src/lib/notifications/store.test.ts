import { beforeEach, describe, expect, it, vi } from 'vitest';

const finds: Array<{ filter: Record<string, unknown>; limit: number }> = [];
const fakeCollection = {
  createIndexes: async () => [],
  find(filter: Record<string, unknown>) {
    const entry = { filter, limit: 0 };
    finds.push(entry);
    return {
      sort: () => ({
        limit: (n: number) => {
          entry.limit = n;
          return { toArray: async () => [] };
        },
      }),
    };
  },
  countDocuments: async () => 0,
};
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => fakeCollection }) }));

const { listRecentAlerts } = await import('./store');

beforeEach(() => {
  finds.length = 0;
});

describe('listRecentAlerts', () => {
  it('asks the database for alerts since a date, so other notifications cannot crowd them out', async () => {
    const since = new Date('2026-12-18T00:00:00Z');
    await listRecentAlerts('u1', since, 10);
    expect(finds).toHaveLength(1);
    expect(finds[0]?.filter).toEqual({ userId: 'u1', kind: 'alert', createdAt: { $gte: since } });
    expect(finds[0]?.limit).toBe(10);
  });
});
