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
}

const DAY_MS = 86_400_000;
const WEEK_SESSIONS = 5;
const MONTH_SESSIONS = 21;
/** Sessions that "usual volume" is averaged over. */
const USUAL_SESSIONS = 10;
/** A history may start this long after a period's start (holidays, a one-year fetch) and still stand for it. */
const GRACE_DAYS = 7;

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Percent move since the last close on or before `cutoff`. `newest` is newest first. */
function since(price: number, newest: readonly DayPoint[], cutoff: string): number | null {
  const onOrBefore = newest.find((p) => p.date <= cutoff);
  const oldest = newest[newest.length - 1];
  const limit = isoDay(Date.parse(cutoff) + GRACE_DAYS * DAY_MS);
  const base = onOrBefore ?? (oldest && oldest.date <= limit ? oldest : undefined);
  return base && base.close > 0 ? (price / base.close - 1) * 100 : null;
}

function total(points: readonly DayPoint[], sessions: number, of: (p: DayPoint) => number): number | null {
  if (points.length < sessions) return null;
  const slice = points.slice(0, sessions);
  return slice.every((p) => p.volume !== null) ? slice.reduce((sum, p) => sum + of(p), 0) : null;
}

export function computeMetrics(quote: LiveQuote, history: readonly DayPoint[], quantity: number | null, now: Date): HeatmapMetrics {
  const newest = [...history].sort((a, b) => b.date.localeCompare(a.date));
  const today = isoDay(now.getTime());
  const ago = (days: number): string => isoDay(now.getTime() - days * DAY_MS);
  const volume1d = quote.volume;
  const earlier = newest.filter((p) => p.date < today && p.volume !== null).slice(0, USUAL_SESSIONS);
  const usual = earlier.reduce((sum, p) => sum + (p.volume ?? 0), 0) / (earlier.length || 1);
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
    changeD: quote.changePct,
    perfW: since(quote.price, newest, ago(7)),
    perfM: since(quote.price, newest, ago(30)),
    perf3m: since(quote.price, newest, ago(91)),
    perf6m: since(quote.price, newest, ago(182)),
    perfYtd: since(quote.price, newest, `${now.getUTCFullYear() - 1}-12-31`),
    perfY: since(quote.price, newest, ago(365)),
    relVolume: volume1d === null || usual <= 0 ? null : volume1d / usual,
    volatilityD: quote.high === null || quote.low === null || quote.low <= 0 ? null : ((quote.high - quote.low) / quote.low) * 100,
  };
}
