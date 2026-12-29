import { beforeEach, describe, expect, it, vi } from 'vitest';

// The user's edits and the heartbeat write the same documents, so each write must be one atomic update (#748).
const writes: Array<{ op: string; filter: unknown; update: unknown; options: unknown }> = [];
let found: unknown = null;

vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({
    collection: () => ({
      updateOne: async (filter: unknown, update: unknown, options?: unknown) => (writes.push({ op: 'updateOne', filter, update, options }), { matchedCount: 1 }),
      findOneAndUpdate: async (filter: unknown, update: unknown, options?: unknown) => (writes.push({ op: 'findOneAndUpdate', filter, update, options }), found),
    }),
  }),
}));

const store = await import('./store');

beforeEach(() => {
  writes.length = 0;
  found = { criteria: [{ id: 'roe' }] };
});

describe('thesis criteria writes', () => {
  it('switches one criterion in place, without rewriting the list', async () => {
    expect(await store.updateCriterion('u1', 'acc', 'roce', 'disable')).toEqual([{ id: 'roe' }]);
    expect(writes).toHaveLength(1);
    expect(writes[0].filter).toEqual({ userId: 'u1', symbol: 'ACC', 'criteria.id': 'roce' });
    expect(writes[0].update).toMatchObject({ $set: { 'criteria.$.enabled': false } });
    expect(writes[0].options).toEqual({ returnDocument: 'after' });
  });
  it('removes one criterion with a pull, and answers null when there is none', async () => {
    await store.updateCriterion('u1', 'ACC', 'roce', 'remove');
    expect(writes[0].update).toMatchObject({ $pull: { criteria: { id: 'roce' } } });
    found = null;
    expect(await store.updateCriterion('u1', 'ACC', 'roce', 'enable')).toBeNull();
  });
  it('flags breaches by criterion, so it cannot undo a removal or a switch', async () => {
    await store.saveBreaches('u1', 'acc', [{ id: 'roce', breached: true }, { id: 'roe', breached: false }]);
    expect(writes[0].update).toMatchObject({ $set: { 'criteria.$[c0].breached': true, 'criteria.$[c1].breached': false } });
    expect(writes[0].options).toEqual({ arrayFilters: [{ 'c0.id': 'roce' }, { 'c1.id': 'roe' }] });
  });
  it('seeds defaults only while there are still no criteria', async () => {
    await store.seedCriteria('u1', 'acc', []);
    expect(writes[0].filter).toEqual({ userId: 'u1', symbol: 'ACC', criteria: null });
  });
});
