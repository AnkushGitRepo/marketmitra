import { describe, expect, it } from 'vitest';
import { newsAge, shortAgo, wordsAgo } from './relativeTime';

const now = new Date('2026-12-25T12:00:00Z');
const before = (secs: number): Date => new Date(now.getTime() - secs * 1000);
const DATE = { day: 'numeric', month: 'short' } as const;

describe('shortAgo', () => {
  it('rounds to the nearest unit', () => {
    expect(shortAgo(before(44), DATE, now)).toBe('just now');
    expect(shortAgo(before(45), DATE, now)).toBe('1m ago');
    expect(shortAgo(before(90 * 60), DATE, now)).toBe('2h ago');
    expect(shortAgo(before(29 * 86_400).toISOString(), DATE, now)).toBe('29d ago');
  });

  it('shows a date from 30 days, in the format asked for', () => {
    expect(shortAgo(before(40 * 86_400), DATE, now)).toBe(before(40 * 86_400).toLocaleDateString('en-IN', DATE));
    expect(shortAgo(before(40 * 86_400), { ...DATE, year: 'numeric' }, now)).toContain('2026');
  });
});

describe('newsAge', () => {
  it('never says less than a minute and switches to hours at one hour', () => {
    expect(newsAge(before(5).toISOString(), now)).toBe('1m ago');
    expect(newsAge(before(3599).toISOString(), now)).toBe('60m ago');
    expect(newsAge(before(3600).toISOString(), now)).toBe('1h ago');
    expect(newsAge(before(3 * 86_400).toISOString(), now)).toBe('3d ago');
    expect(newsAge(before(40 * 86_400).toISOString(), now)).toBe(before(40 * 86_400).toLocaleDateString('en-IN', DATE));
  });
});

describe('wordsAgo', () => {
  it('floors to whole units and pluralises', () => {
    expect(wordsAgo(-5_000, 'min')).toBe('just now');
    expect(wordsAgo(60_000, 'min')).toBe('1 min ago');
    expect(wordsAgo(119_000, 'minute')).toBe('1 minute ago');
    expect(wordsAgo(3 * 3_600_000, 'minute')).toBe('3 hours ago');
    expect(wordsAgo(9 * 86_400_000, 'minute')).toBe('9 days ago');
  });
});
