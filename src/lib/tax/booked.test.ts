import { describe, expect, it } from 'vitest';
import { bookedInputSchema, resolveBooked } from './booked';

describe('resolveBooked', () => {
  const saved = { short: 5000, long: -200 };

  it('is zero when nothing is saved or given', () => {
    expect(resolveBooked(null)).toEqual({ short: 0, long: 0 });
  });
  it('uses the saved figures', () => {
    expect(resolveBooked(saved)).toEqual(saved);
  });
  it('lets a given figure, including zero, override the saved one', () => {
    expect(resolveBooked(saved, { short: 0 })).toEqual({ short: 0, long: -200 });
    expect(resolveBooked(saved, { long: 900 })).toEqual({ short: 5000, long: 900 });
  });
});

describe('bookedInputSchema', () => {
  it('needs both figures, as finite numbers within bounds', () => {
    expect(bookedInputSchema.safeParse({ bookedShort: -10, bookedLong: 0 }).success).toBe(true);
    for (const bad of [{}, { bookedShort: 1 }, { bookedShort: '1', bookedLong: 1 }, { bookedShort: 1e13, bookedLong: 0 }, null]) {
      expect(bookedInputSchema.safeParse(bad).success).toBe(false);
    }
  });
});
