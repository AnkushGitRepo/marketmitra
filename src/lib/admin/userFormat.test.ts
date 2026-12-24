import { describe, expect, it } from 'vitest';
import { formatCompact, formatCount, formatDateTime, formatDay, formatShare, providerLabel, relativeAge } from './userFormat';

const NOW = new Date('2026-12-24T10:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60e3;
const H = 60 * MIN;
const D = 24 * H;

describe('numbers', () => {
  it('shows a dash for unknown and Indian grouping for the rest', () => {
    expect(formatCount(null)).toBe('—');
    expect(formatCount(0)).toBe('0');
    expect(formatCount(1234567)).toBe('12,34,567');
  });
  it('writes shares as whole percents, and says so when a real share rounds to nothing', () => {
    expect(formatShare(null)).toBe('—');
    expect(formatShare(0)).toBe('0%');
    expect(formatShare(0.002)).toBe('<1%');
    expect(formatShare(0.3649)).toBe('36%');
    expect(formatShare(1)).toBe('100%');
  });
  it('uses lakh and crore for large figures', () => {
    expect(formatCompact(null)).toBe('—');
    expect(formatCompact(950)).toBe('950');
    expect(formatCompact(250000)).toBe('2.5 L');
    expect(formatCompact(12000000)).toBe('1.2 Cr');
  });
});

describe('time', () => {
  it('says how long ago something was', () => {
    expect(relativeAge(null, NOW)).toBe('—');
    expect(relativeAge(ago(20e3), NOW)).toBe('just now');
    expect(relativeAge(ago(5 * MIN), NOW)).toBe('5 min ago');
    expect(relativeAge(ago(3 * H), NOW)).toBe('3 h ago');
    expect(relativeAge(ago(4 * D), NOW)).toBe('4 d ago');
    expect(relativeAge(ago(75 * D), NOW)).toBe('2 mo ago');
    expect(relativeAge(ago(800 * D), NOW)).toBe('2 y ago');
  });
  it('writes dates in India time', () => {
    expect(formatDay('2026-12-23T19:00:00Z')).toBe('24 Dec 2026');
    expect(formatDateTime('2026-12-24T08:35:00Z')).toBe('24 Dec 2026, 14:05 IST');
  });
});

describe('providers', () => {
  it('names the known providers and passes others through', () => {
    expect(providerLabel('gemini')).toBe('Google Gemini');
    expect(providerLabel('openrouter')).not.toBe('openrouter');
    expect(providerLabel('mystery')).toBe('mystery');
  });
});
