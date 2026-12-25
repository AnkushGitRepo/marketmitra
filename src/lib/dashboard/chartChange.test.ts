import { describe, expect, it } from 'vitest';
import { formatRangeChange } from './chartChange';

const rupees = (v: number) => `₹${v}`;

describe('formatRangeChange', () => {
  it('shows sign, amount and percentage', () => {
    expect(formatRangeChange(50, 10, rupees, false)).toBe('+₹50 (+10.0%)');
    expect(formatRangeChange(-25, -5, rupees, false)).toBe('-₹25 (-5.0%)');
  });

  it('leaves the percentage out when there is none', () => {
    expect(formatRangeChange(50, null, rupees, false)).toBe('+₹50');
  });

  it('gives away neither direction nor size while values are hidden', () => {
    const up = formatRangeChange(50, 10, rupees, true);
    expect(up).toBe(formatRangeChange(-999, -80, rupees, true));
    expect(up).not.toMatch(/[+\-%\d]/);
  });
});
