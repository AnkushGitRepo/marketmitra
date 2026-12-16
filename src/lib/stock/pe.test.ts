import { describe, expect, it } from 'vitest';
import type { RatioOut } from '@/lib/dashboard/fundamentalsApi';
import { peFromRatios } from './pe';

const ratios = (value: string | null) => [{ name: 'Stock P/E', value } as RatioOut];

describe('peFromRatios', () => {
  it('reads the P/E the stock page shows', () => {
    expect(peFromRatios(ratios('17.8000'))).toBe(17.8);
  });
  it('is null when missing, not a number, or not meaningful (a loss-making company)', () => {
    for (const bad of [ratios(null), ratios(''), ratios('n/a'), ratios('0'), ratios('-12'), [], null]) {
      expect(peFromRatios(bad)).toBeNull();
    }
  });
});
