import { describe, expect, it } from 'vitest';
import { resolveChange, savedBySymbol } from './resolve';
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

describe('savedBySymbol', () => {
  const pick = (symbol: string, quantity: number, avgPrice: number) => ({ symbol, after: { quantity, avgPrice } });

  it('gives each stock the one holding confirm will save, and how many rows make it', () => {
    const saved = savedBySymbol([pick('TCS', 4, 1000), pick('INFY', 1, 10), pick('TCS', 12, 2000)]);
    expect(saved.size).toBe(2);
    expect(saved.get('TCS')).toEqual({ after: { quantity: 16, avgPrice: 1750 }, rows: 2 });
    expect(saved.get('INFY')).toEqual({ after: { quantity: 1, avgPrice: 10 }, rows: 1 });
  });

  it('is empty when nothing is picked', () => {
    expect(savedBySymbol([]).size).toBe(0);
  });
});
