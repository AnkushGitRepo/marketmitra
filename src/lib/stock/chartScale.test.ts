import { describe, expect, it } from 'vitest';
import { formatChartValue, formatYoy, niceScale, stackExtent } from './chartScale';

describe('niceScale', () => {
  it('rounds the range to tidy tick steps and always includes zero when asked', () => {
    const s = niceScale(0, 6794, { includeZero: true });
    expect(s.min).toBe(0);
    expect(s.max).toBe(8000);
    expect(s.ticks).toEqual([0, 2000, 4000, 6000, 8000]);
  });
  it('covers negatives', () => {
    const s = niceScale(-1599, 300, { includeZero: true });
    expect(s.min).toBeLessThanOrEqual(-1599);
    expect(s.max).toBeGreaterThanOrEqual(300);
    expect(s.ticks).toContain(0);
  });
  it('copes with a flat or empty range', () => {
    expect(niceScale(5, 5, { includeZero: false }).max).toBeGreaterThan(5);
    const empty = niceScale(null, null, { includeZero: true });
    expect(empty.ticks.length).toBeGreaterThan(1);
  });
});

describe('stackExtent', () => {
  it('sums positives up and negatives down, ignoring gaps', () => {
    expect(stackExtent([[10, null], [5, -3], [null, -2]])).toEqual({ min: -5, max: 15 });
  });
});

describe('formatChartValue and formatYoy', () => {
  it('writes rupee crore with Indian grouping and percent with one decimal', () => {
    expect(formatChartValue(6794, 'cr')).toBe('₹6,794 Cr');
    expect(formatChartValue(-1599.4, 'cr')).toBe('−₹1,599 Cr');
    expect(formatChartValue(7, 'pct')).toBe('7.0%');
    expect(formatChartValue(null, 'cr')).toBe('—');
  });
  it('shows a change with a sign and a glyph, not colour alone', () => {
    expect(formatYoy(36.04)).toBe('▲ +36%');
    expect(formatYoy(-12.5)).toBe('▼ −13%');
    expect(formatYoy(null)).toBe('');
  });
});
