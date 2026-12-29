import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ findOneAndUpdate: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null) }));
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({ collection: () => ({ createIndexes: async () => [], findOneAndUpdate: h.findOneAndUpdate }) }),
}));

import { liveMemoryStore } from './store';

const set = () => (h.findOneAndUpdate.mock.lastCall?.[1] as { $set: Record<string, unknown> }).$set;

describe('liveMemoryStore.update', () => {
  it('changes the source only when one is given', async () => {
    const id = '0123456789abcdef01234567';
    await liveMemoryStore.update('u1', id, { text: 'Fifteen year horizon', source: 'manual' });
    expect(set()).toMatchObject({ source: 'manual' });
    await liveMemoryStore.update('u1', id, { text: 'Fifteen year horizon' });
    expect(set()).not.toHaveProperty('source');
  });
});
