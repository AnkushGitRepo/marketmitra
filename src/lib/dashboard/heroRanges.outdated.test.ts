import { describe, expect, it } from 'vitest';
import { lastPoints, lastWeekByDate } from './heroRanges';

describe('the one-week view keeps the outdated mark (#1069)', () => {
  const outdated = { until: '2026-12-20', state: 'updating' as const };
  const gaps = { missing: ['BBB'], notLoaded: ['BBB'], outdated };

  it('when slicing by date', () => {
    const series = { v: [1, 2, 3], l: ['a', 'b', 'c'], d: ['2026-12-01', '2026-12-19', '2026-12-20'], gaps };
    expect(lastWeekByDate(series).gaps).toEqual(gaps);
  });

  it('when slicing by points', () => {
    expect(lastPoints({ v: [1, 2], l: ['a', 'b'], gaps }, 1).gaps).toEqual(gaps);
  });
});
