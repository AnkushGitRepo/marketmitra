// A trailing slice of a NAV history, so a view that needs a few years does not download every point (#692).

import { monthsBefore } from './sip';
import type { NavPoint } from './types';

/** The points from `years` years before the newest one; `series` is sorted by date ascending. */
export function recentYears(series: readonly NavPoint[], years: number): readonly NavPoint[] {
  const newest = series.at(-1);
  if (!newest) return series;
  const from = monthsBefore(newest.date, years * 12);
  return series.filter((point) => point.date.slice(0, 10) >= from);
}
