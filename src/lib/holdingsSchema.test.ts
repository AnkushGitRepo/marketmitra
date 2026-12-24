import { describe, expect, it } from 'vitest';
import { holdingSymbolSchema, holdingQuantitySchema, holdingPriceSchema, MAX_HOLDINGS } from './holdingsSchema';

describe('holdingSymbolSchema', () => {
  it('upper-cases and trims a normal ticker', () => {
    expect(holdingSymbolSchema.parse('  tcs ')).toBe('TCS');
    expect(holdingSymbolSchema.parse('m&m')).toBe('M&M');
    expect(holdingSymbolSchema.parse('BAJAJ-AUTO')).toBe('BAJAJ-AUTO');
  });

  it('refuses text that is not a ticker, so junk cannot reach holdings, alerts or the journal', () => {
    for (const bad of ['', 'TC S', 'TCS<script>', 'a'.repeat(21), '../etc', 'RELIANCE\nINDUSTRIES'])
      expect(holdingSymbolSchema.safeParse(bad).success, bad).toBe(false);
  });
});

describe('quantity and price', () => {
  it('accept ordinary positive numbers, fractional too', () => {
    expect(holdingQuantitySchema.parse(0.5)).toBe(0.5);
    expect(holdingPriceSchema.parse(3200.55)).toBe(3200.55);
  });

  it('refuse zero, negatives, NaN, Infinity and absurd sizes that would overflow the sums', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e300, 1e13])
      expect(holdingQuantitySchema.safeParse(bad).success, String(bad)).toBe(false);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e300, 1e13])
      expect(holdingPriceSchema.safeParse(bad).success, String(bad)).toBe(false);
  });
});

it('caps how many holdings one user may keep', () => {
  expect(MAX_HOLDINGS).toBe(500);
});
