import { describe, expect, it } from 'vitest';
import { recentYears } from './navWindow';

const point = (date: string) => ({ date, nav: 10 });

describe('recentYears', () => {
  it('keeps the points from that many years before the newest one', () => {
    const series = ['2018-01-01', '2020-12-30', '2020-12-31', '2023-06-01', '2026-12-31'].map(point);
    expect(recentYears(series, 6).map((p) => p.date)).toEqual(['2020-12-31', '2023-06-01', '2026-12-31']);
  });

  it('keeps a short or empty history whole', () => {
    expect(recentYears([point('2026-01-01')], 6)).toEqual([point('2026-01-01')]);
    expect(recentYears([], 6)).toEqual([]);
  });
});
