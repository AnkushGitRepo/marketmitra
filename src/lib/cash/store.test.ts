import { describe, expect, it, vi } from 'vitest';

const createIndexes = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []));
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({ collection: () => ({ createIndexes, find: () => ({ sort: () => ({ toArray: async () => [] }) }) }) }),
}));

const { listCash } = await import('./store');

describe('cash store index (#680)', () => {
  it('indexes the way entries are listed, once, and tries again after a failure', async () => {
    createIndexes.mockRejectedValueOnce(new Error('no rights'));
    expect(await listCash('u1')).toEqual([]);
    await listCash('u1');
    await listCash('u1');

    expect(createIndexes).toHaveBeenCalledTimes(2);
    expect(createIndexes).toHaveBeenLastCalledWith([{ key: { userId: 1, createdAt: 1 }, name: 'user_created' }]);
  });
});
