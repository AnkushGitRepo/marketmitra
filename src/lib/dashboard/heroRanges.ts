import type { RangeSeries, SeriesGaps } from './chartMath';
import type { PricePeriod } from './fundamentalsApi';

// Timeframes offered on the hero chart. There is no intraday price data, so there is deliberately no 1D tab:
// "Today's P&L" is the one-day view. 1W is derived from the daily series; the rest map to the existing periods.

export type HeroRange = '1w' | '1mo' | '1y' | '5y';

export const HERO_RANGES: readonly HeroRange[] = ['1w', '1mo', '1y', '5y'];

export const HERO_RANGE_LABELS: Record<HeroRange, string> = { '1w': '1W', '1mo': '1M', '1y': '1Y', '5y': '5Y' };

/** A week is ~5 trading days; one extra point gives the first day a starting value to compare against. */
export const WEEK_POINTS = 6;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** What still applies to a short slice: a late start or early end of the longer range says nothing about it. */
function carriedGaps(gaps: SeriesGaps | undefined): { gaps?: SeriesGaps } {
  if (!gaps || (gaps.missing.length === 0 && !gaps.outdated)) return {};
  const { missing, notLoaded, outdated } = gaps;
  return { gaps: { missing, ...(notLoaded ? { notLoaded } : {}), ...(outdated ? { outdated } : {}) } };
}

export function lastPoints(series: RangeSeries, count: number): RangeSeries {
  if (count <= 0) return { v: [], l: [] };
  const d = series.d ? series.d.slice(-count) : undefined;
  return {
    v: series.v.slice(-count),
    l: series.l.slice(-count),
    ...(d ? { d } : {}),
    ...carriedGaps(series.gaps),
  };
}

/** Slices the trailing 7 calendar days when ISO dates are present; otherwise falls back to `WEEK_POINTS`. */
export function lastWeekByDate(series: RangeSeries): RangeSeries {
  const dates = series.d;
  if (!dates || dates.length !== series.v.length || dates.length === 0) {
    return lastPoints(series, WEEK_POINTS);
  }
  const endMs = Date.parse(dates[dates.length - 1]);
  if (Number.isNaN(endMs)) return lastPoints(series, WEEK_POINTS);
  const cutoffMs = endMs - WEEK_MS;
  const start = dates.findIndex((iso) => Date.parse(iso) >= cutoffMs);
  if (start <= 0) return series;
  return {
    v: series.v.slice(start),
    l: series.l.slice(start),
    d: dates.slice(start),
    ...carriedGaps(series.gaps),
  };
}

export function seriesForRange(history: Record<PricePeriod, RangeSeries>, range: HeroRange): RangeSeries {
  if (range === '1w') return lastWeekByDate(history['1mo']);
  return history[range];
}
