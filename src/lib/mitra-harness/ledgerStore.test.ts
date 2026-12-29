import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ deleteMany: vi.fn(async () => ({ deletedCount: 2 })) }));
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({ collection: () => ({ createIndexes: async () => [], deleteMany: h.deleteMany }) }),
}));

import { liveTurnLedgerStore } from './ledgerStore';

describe('liveTurnLedgerStore.deleteByConversation', () => {
  it('removes only this user’s rows for that chat', async () => {
    expect(await liveTurnLedgerStore.deleteByConversation('u1', 'c1')).toBe(2);
    expect(h.deleteMany).toHaveBeenCalledWith({ userId: 'u1', conversationId: 'c1' });
  });
});
