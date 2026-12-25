import { describe, expect, it } from 'vitest';
import { resolveChange } from './resolve';
import type { ProposedChange } from './types';

const unmatched: ProposedChange = {
  tempId: 't1',
  extracted: { rawName: 'Tata', rawSymbol: null, quantity: 10, avgPrice: 3200 },
  matchStatus: 'ambiguous',
  matchedSymbol: null,
  matchedName: null,
  candidates: [],
  action: 'create',
  existingHoldingId: null,
  before: null,
  after: { quantity: 10, avgPrice: 3200 },
};
const held = [{ id: 'h1', symbol: 'TCS', quantity: 5, avgPrice: 3000 }];

describe('resolveChange', () => {
  it('shows an update, with the current numbers, when the picked stock is already held', () => {
    expect(resolveChange(unmatched, 'TCS', held)).toMatchObject({ action: 'update', existingHoldingId: 'h1', before: { quantity: 5, avgPrice: 3000 } });
  });

  it('shows a new holding when the picked stock is not held', () => {
    expect(resolveChange(unmatched, 'INFY', held)).toMatchObject({ action: 'create', existingHoldingId: null, before: null });
  });

  it('does not carry an earlier match over to a different pick', () => {
    const matched: ProposedChange = { ...unmatched, matchedSymbol: 'TCS', action: 'update', existingHoldingId: 'h1', before: { quantity: 5, avgPrice: 3000 } };
    expect(resolveChange(matched, 'INFY', held)).toMatchObject({ action: 'create', before: null });
  });

  it('keeps what the server worked out for its own match, and for a row with no pick', () => {
    const matched: ProposedChange = { ...unmatched, matchedSymbol: 'TCS', action: 'update', existingHoldingId: 'h1', before: { quantity: 5, avgPrice: 3000 } };
    expect(resolveChange(matched, 'TCS', null)).toBe(matched);
    expect(resolveChange(unmatched, null, null)).toBe(unmatched);
  });

  it('is unknown, not "new", while the holdings have not loaded', () => {
    expect(resolveChange(unmatched, 'TCS', null)).toBeNull();
  });
});
