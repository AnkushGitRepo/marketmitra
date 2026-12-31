import { describe, expect, it } from 'vitest';
import { holdingCost, holdingPl, holdingValue } from './valuation';

describe('holding arithmetic (#679)', () => {
  const holding = { quantity: 10, avgPrice: 100, ltp: 120 };

  it('works out value, cost and unrealised P&L', () => {
    expect(holdingValue(holding)).toBe(1200);
    expect(holdingCost(holding)).toBe(1000);
    expect(holdingPl(holding)).toBe(200);
  });

  it('shows a loss as a negative figure', () => {
    expect(holdingPl({ ...holding, ltp: 90 })).toBe(-100);
  });

  it('never makes up a value or a P&L for a holding without a live price', () => {
    for (const ltp of [null, undefined]) {
      expect(holdingValue({ quantity: 10, ltp })).toBeNull();
      expect(holdingPl({ quantity: 10, avgPrice: 100, ltp })).toBeNull();
    }
  });

  it('counts a price of zero as a price', () => {
    expect(holdingValue({ quantity: 10, ltp: 0 })).toBe(0);
  });
});
