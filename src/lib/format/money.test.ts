import { describe, expect, it } from 'vitest';
import { formatInrExact, formatInrRounded, formatInrUpTo2, formatUpTo2 } from './money';

describe('money formatters', () => {
  it('rounds to whole rupees with Indian grouping', () => {
    expect(formatInrRounded(1234567.5)).toBe('₹12,34,568');
    expect(formatInrRounded(-1234.4)).toBe('₹-1,234');
  });

  it('keeps at most two decimals', () => {
    expect(formatInrUpTo2(123456.789)).toBe('₹1,23,456.79');
    expect(formatInrUpTo2(100)).toBe('₹100');
    expect(formatUpTo2(123456.789)).toBe('1,23,456.79');
  });

  it('keeps the locale default of up to three decimals', () => {
    expect(formatInrExact(123456.7891)).toBe('₹1,23,456.789');
    expect(formatInrExact(5000)).toBe('₹5,000');
  });
});
