import { describe, expect, it, vi } from 'vitest';

const createIndexes = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []));
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({ collection: () => ({ createIndexes, find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }) }) }),
}));

const { listSnapshots } = await import('./store');

describe('journal store index (#680)', () => {
  it('indexes the way entries are listed, once, and tries again after a failure', async () => {
    createIndexes.mockRejectedValueOnce(new Error('no rights'));
    expect(await listSnapshots('u1')).toEqual([]);
    await listSnapshots('u1');
    await listSnapshots('u1');

    expect(createIndexes).toHaveBeenCalledTimes(2);
    expect(createIndexes).toHaveBeenLastCalledWith([{ key: { userId: 1, at: -1 }, name: 'user_at' }]);
  });
});
