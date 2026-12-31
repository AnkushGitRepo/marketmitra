import { describe, expect, it } from 'vitest';
import { duplicateGroups, planGroup, type DuplicateRow } from './dedupeHoldings';

const row = (id: string, quantity: number, avgPrice: number, over: Partial<DuplicateRow> = {}): DuplicateRow => ({
  id,
  userId: 'u1',
  symbol: 'TCS',
  quantity,
  avgPrice,
  createdAt: new Date(`2026-01-0${id.slice(-1)}T00:00:00Z`),
  lots: [],
  purchaseDate: null,
  ...over,
});
const lot = (quantity: number, price: number, purchaseDate: string) => ({ quantity, price, purchaseDate });

describe('duplicateGroups', () => {
  it('groups by user and symbol, ignoring case and spaces, oldest row first', () => {
    const groups = duplicateGroups([
      row('a2', 1, 1, { symbol: ' tcs ' }),
      row('a1', 1, 1),
      row('a3', 1, 1, { userId: 'u2' }),
      row('a4', 1, 1, { symbol: 'INFY' }),
    ]);
    expect(groups.map((g) => g.map((r) => r.id))).toEqual([['a1', 'a2']]);
  });
});

describe('planGroup', () => {
  it('keeps the oldest row, sums the quantity and weights the price', () => {
    expect(planGroup([row('a1', 4, 1000), row('a2', 12, 2000)])).toMatchObject({
      kind: 'merge', keeperId: 'a1', removeIds: ['a2'], symbol: 'TCS', quantity: 16, avgPrice: 1750, lots: [], purchaseDate: null,
    });
  });

  it('will not guess whether identical rows are two purchases or a double submit', () => {
    const rows = [row('a1', 5, 100), row('a2', 5, 100)];
    expect(planGroup(rows)).toEqual({ kind: 'skip', reason: 'identical_rows' });
    expect(planGroup(rows, 'sum')).toMatchObject({ quantity: 10, avgPrice: 100 });
    expect(planGroup(rows, 'keep-one')).toMatchObject({ quantity: 5, avgPrice: 100, removeIds: ['a2'] });
  });

  it('keeps the lots and date of whichever identical row has them when keeping one', () => {
    const lots = [lot(5, 100, '2025-01-01')];
    expect(planGroup([row('a1', 5, 100), row('a2', 5, 100, { lots, purchaseDate: '2025-02-01' })], 'keep-one')).toMatchObject({ lots, purchaseDate: '2025-02-01' });
  });

  it('does not call rows alike when they were given different purchases', () => {
    const rows = [row('a1', 5, 100, { purchaseDate: '2025-01-01' }), row('a2', 5, 100, { purchaseDate: '2025-06-01' })];
    expect(planGroup(rows, 'keep-one')).toMatchObject({ quantity: 10, lots: [lot(5, 100, '2025-01-01'), lot(5, 100, '2025-06-01')] });
  });

  it('keeps one date when every row has the same one', () => {
    const same = { purchaseDate: '2025-05-01' };
    expect(planGroup([row('a1', 1, 100, same), row('a2', 2, 100, same)])).toMatchObject({ lots: [], purchaseDate: '2025-05-01' });
  });

  it('turns different dates into lots, so neither date is lost or applied to the other shares', () => {
    expect(planGroup([row('a1', 1, 100, { purchaseDate: '2026-05-01' }), row('a2', 2, 130, { purchaseDate: '2025-05-01' })])).toMatchObject({
      lots: [lot(2, 130, '2025-05-01'), lot(1, 100, '2026-05-01')], purchaseDate: null,
    });
  });

  it('joins saved lots, adding a dated row without lots as one more', () => {
    const rows = [row('a1', 3, 100, { lots: [lot(1, 100, '2025-01-01'), lot(2, 100, '2025-03-01')] }), row('a2', 1, 200, { purchaseDate: '2025-02-01' })];
    expect(planGroup(rows)).toMatchObject({ lots: [lot(1, 100, '2025-01-01'), lot(1, 200, '2025-02-01'), lot(2, 100, '2025-03-01')], purchaseDate: null });
  });

  it('keeps partial lots, which no longer add up, and states no date for the rest', () => {
    const lots = [lot(3, 100, '2025-01-01')];
    expect(planGroup([row('a1', 3, 100, { lots }), row('a2', 1, 200)])).toMatchObject({ quantity: 4, lots, purchaseDate: null });
  });

  it('leaves a group whose stale lots would seem to cover shares they are not about', () => {
    const lots = [lot(4, 100, '2025-01-01')];
    expect(planGroup([row('a1', 3, 100, { lots }), row('a2', 1, 100)])).toEqual({ kind: 'skip', reason: 'lots_unclear' });
  });

  it('leaves a group with an unusable figure', () => {
    expect(planGroup([row('a1', 0, 100), row('a2', 1, 100)])).toEqual({ kind: 'skip', reason: 'bad_amounts' });
    expect(planGroup([row('a1', Number.NaN, 100), row('a2', 1, 100)])).toEqual({ kind: 'skip', reason: 'bad_amounts' });
  });

  it('does not change the rows it is given', () => {
    const rows = [row('a1', 4, 1000), row('a2', 12, 2000)];
    const copy = structuredClone(rows);
    planGroup(rows);
    expect(rows).toEqual(copy);
  });
});
