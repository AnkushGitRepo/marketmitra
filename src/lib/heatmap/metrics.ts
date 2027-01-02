import type { HeatmapMetrics } from './types';

export interface DayPoint {
  /** YYYY-MM-DD */
  readonly date: string;
  readonly close: number;
  readonly volume: number | null;
}

export interface LiveQuote {
  readonly price: number;
  readonly changePct: number | null;
  readonly volume: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly marketCap: number | null;
  /** The day the quote traded (YYYY-MM-DD); null when the source did not say. */
  readonly sessionDate: string | null;
}

const DAY_MS = 86_400_000;
const WEEK_SESSIONS = 5;
const MONTH_SESSIONS = 21;
/** Sessions that "usual volume" is averaged over. */
const USUAL_SESSIONS = 10;
/** 15-minute candles in an hour of trading. */
const BARS_PER_HOUR = 4;
/** How far a bar may sit from the date it stands for: weekends, holidays, a one-year fetch. */
const GRACE_DAYS = 7;
/** For a short period the allowance shrinks, so a few days of history never passes for a week. */
const GRACE_SHARE = 0.1;

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Percent move since the last close on or before `cutoff`. `newest` is newest first. */
function since(price: number, newest: readonly DayPoint[], cutoff: string, periodDays: number): number | null {
  const at = Date.parse(cutoff);
  const onOrBefore = newest.find((p) => p.date <= cutoff);
  const oldest = newest[newest.length - 1];
  const startsBy = isoDay(at + Math.min(GRACE_DAYS, periodDays * GRACE_SHARE) * DAY_MS);
  const base = onOrBefore ? (onOrBefore.date >= isoDay(at - GRACE_DAYS * DAY_MS) ? onOrBefore : undefined) : oldest && oldest.date <= startsBy ? oldest : undefined;
  return base && base.close > 0 ? (price / base.close - 1) * 100 : null;
}

function total(points: readonly DayPoint[], sessions: number, of: (p: DayPoint) => number): number | null {
  if (points.length < sessions) return null;
  const slice = points.slice(0, sessions);
  return slice.every((p) => p.volume !== null) ? slice.reduce((sum, p) => sum + of(p), 0) : null;
}

export function computeMetrics(quote: LiveQuote, history: readonly DayPoint[], quantity: number | null, now: Date, quarterHours: readonly number[] = []): HeatmapMetrics {
  /** Counted in bars, so outside market hours it describes the end of the last session. */
  const hoursAgo = (hours: number): number | null => {
    const base = quarterHours[quarterHours.length - 1 - hours * BARS_PER_HOUR];
    return base !== undefined && base > 0 ? (quote.price / base - 1) * 100 : null;
  };
  const sorted = [...history].sort((a, b) => b.date.localeCompare(a.date));
  const ago = (days: number): string => isoDay(now.getTime() - days * DAY_MS);
  // A history that stopped updating would put old moves under today's labels, so it is not used at all.
  const newest = sorted[0] && sorted[0].date >= ago(GRACE_DAYS) ? sorted : [];
  const volume1d = quote.volume;
  const session = quote.sessionDate ?? isoDay(now.getTime());
  const earlier = newest.filter((p) => p.date < session && p.volume !== null).slice(0, USUAL_SESSIONS);
  const usual = earlier.reduce((sum, p) => sum + (p.volume ?? 0), 0) / (earlier.length || 1);
  const move = (days: number): number | null => since(quote.price, newest, ago(days), days);
  const turnover = (p: DayPoint): number => p.close * (p.volume ?? 0);

  return {
    value: quantity === null ? null : quantity * quote.price,
    marketCap: quote.marketCap,
    volume1d,
    volume1w: total(newest, WEEK_SESSIONS, (p) => p.volume ?? 0),
    volume1m: total(newest, MONTH_SESSIONS, (p) => p.volume ?? 0),
    turnover1d: volume1d === null ? null : volume1d * quote.price,
    turnover1w: total(newest, WEEK_SESSIONS, turnover),
    turnover1m: total(newest, MONTH_SESSIONS, turnover),
    change1h: hoursAgo(1),
    change4h: hoursAgo(4),
    changeD: quote.changePct,
    perfW: move(7),
    perfM: move(30),
    perf3m: move(91),
    perf6m: move(182),
    perfYtd: since(quote.price, newest, `${now.getUTCFullYear() - 1}-12-31`, 0),
    perfY: move(365),
    relVolume: volume1d === null || usual <= 0 ? null : volume1d / usual,
    volatilityD: quote.high === null || quote.low === null || quote.low <= 0 ? null : ((quote.high - quote.low) / quote.low) * 100,
  };
}
