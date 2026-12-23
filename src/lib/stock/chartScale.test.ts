import { describe, expect, it } from 'vitest';
import { describeChange, formatAxisTick, formatChartValue, niceScale, stackExtent } from './chartScale';

describe('niceScale', () => {
  it('rounds the range to tidy tick steps and always includes zero when asked', () => {
    const s = niceScale(0, 6794, { includeZero: true });
    expect(s.min).toBe(0);
    expect(s.max).toBe(8000);
    expect(s.ticks).toEqual([0, 2000, 4000, 6000, 8000]);
  });
  it('is not thrown by floating-point noise just over a round number (a 100% mix)', () => {
    const s = niceScale(0, 100.00000000000001, { includeZero: true });
    expect(s.max).toBe(100);
    expect(s.ticks).toEqual([0, 25, 50, 75, 100]);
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

describe('formatChartValue and formatAxisTick', () => {
  it('writes rupee crore with Indian grouping and percent with one decimal', () => {
    expect(formatChartValue(6794, 'cr')).toBe('₹6,794 Cr');
    expect(formatChartValue(-1599.4, 'cr')).toBe('−₹1,599 Cr');
    expect(formatChartValue(7, 'pct')).toBe('7.0%');
    expect(formatChartValue(null, 'cr')).toBe('—');
  });
  it('shortens axis labels to thousands of crore with the unit', () => {
    expect(formatAxisTick(0, 'cr')).toBe('0');
    expect(formatAxisTick(2000, 'cr')).toBe('₹2k Cr');
    expect(formatAxisTick(2500, 'cr')).toBe('₹2.5k Cr');
    expect(formatAxisTick(-4000, 'cr')).toBe('−₹4k Cr');
    expect(formatAxisTick(500, 'cr')).toBe('₹500 Cr');
    expect(formatAxisTick(-50, 'pct')).toBe('−50%');
    expect(formatAxisTick(25, 'pct')).toBe('25%');
  });
});

describe('describeChange', () => {
  it('shows a sign and a glyph, with the tone following whether up is good', () => {
    expect(describeChange(120, 100, 'up')).toEqual({ text: '▲ +20%', tone: 'gain' });
    expect(describeChange(80, 100, 'up')).toEqual({ text: '▼ −20%', tone: 'loss' });
    expect(describeChange(120, 100, 'down')).toEqual({ text: '▲ +20%', tone: 'loss' });
    expect(describeChange(120, 100, 'none')).toEqual({ text: '▲ +20%', tone: 'flat' });
  });
  it('calls a swing across zero a turnaround instead of a misleading percentage', () => {
    expect(describeChange(64, -188, 'up')).toEqual({ text: 'Turned positive', tone: 'gain' });
    expect(describeChange(-5, 30, 'up')).toEqual({ text: 'Turned negative', tone: 'loss' });
  });
  it('shows a change that rounds to nothing as a neutral 0%, never a signed zero', () => {
    expect(describeChange(100.2, 100, 'up')).toEqual({ text: '0%', tone: 'flat' });
    expect(describeChange(99.8, 100, 'up')).toEqual({ text: '0%', tone: 'flat' });
  });
  it('is null with nothing to compare against', () => {
    expect(describeChange(5, null, 'up')).toBeNull();
    expect(describeChange(null, 5, 'up')).toBeNull();
    expect(describeChange(5, 0, 'up')).toBeNull();
  });
});
