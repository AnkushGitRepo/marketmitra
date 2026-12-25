import { describe, expect, it } from 'vitest';
import { mergeBySymbol } from './merge';

const row = (symbol: string | null, quantity: number, avgPrice: number) => ({ symbol, after: { quantity, avgPrice } });
const merge = (rows: ReturnType<typeof row>[]) =>
  mergeBySymbol(rows, (r) => r.symbol, (r) => r.after, (r, after) => ({ ...r, after }));

describe('mergeBySymbol', () => {
  it('adds the quantities and weights the average price', () => {
    expect(merge([row('INFY', 10, 1000), row('TCS', 1, 1), row('INFY', 30, 2000)])).toEqual([row('INFY', 40, 1750), row('TCS', 1, 1)]);
  });

  it('keeps rows with no symbol apart and does not change its input', () => {
    const input = [row(null, 1, 1), row(null, 2, 2), row('A', 1, 10), row('A', 1, 20)];
    expect(merge(input)).toHaveLength(3);
    expect(input[2]).toEqual(row('A', 1, 10));
  });
});
