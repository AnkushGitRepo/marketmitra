// Server-only 10Y split-adjusted daily close loader for Stock SIP simulation + Nifty 50 benchmark.
// Uses yahoo-finance2 `chart()` (`close` is split/bonus-adjusted without dividend deflation).

import YahooFinance from 'yahoo-finance2';
import { yahooCallOptions } from '@/lib/net/timeouts';
import { isHosted } from '@/lib/deployment-mode';
import { createTtlCache } from '@/lib/markets/ttlCache';
import type { StockPricePoint } from './sip';

declare global {
  var _yahooSipClient: InstanceType<typeof YahooFinance> | undefined;
}
const yahooFinance = global._yahooSipClient ?? new YahooFinance();
if (process.env.NODE_ENV !== 'production') global._yahooSipClient = yahooFinance;

const DAY_MS = 86_400_000;
/** 10 calendar years + 21-day buffer so the start date always has a trading close on or before it. */
const LOOKBACK_DAYS = 365 * 10 + 21;
const SME_SERIES = ['SM', 'ST'] as const;
const CACHE_TTL_MS = isHosted() ? 15 * 60_000 : 60_000;

interface RawChartQuote {
  date: Date;
  close: number | null;
}

export interface StockSipHistoryPayload {
  readonly symbol: string;
  readonly resolvedSymbol: string;
  readonly points: readonly StockPricePoint[];
  readonly benchmark: readonly StockPricePoint[];
}

/** Deduplicate by UTC trade date, keep positive split-adjusted closes only, sort oldest first. */
export function toDailyCloses(quotes: readonly RawChartQuote[]): StockPricePoint[] {
  const byDate = new Map<string, number>();
  for (const q of quotes) {
    if (q.close == null || !Number.isFinite(q.close) || q.close <= 0) continue;
    const date = q.date.toISOString().slice(0, 10);
    byDate.set(date, q.close);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, close]) => ({ date, close }));
}

const stockCache = createTtlCache<Omit<StockSipHistoryPayload, 'symbol' | 'benchmark'>>(CACHE_TTL_MS);
const benchCache = createTtlCache<StockPricePoint[]>(CACHE_TTL_MS);

async function fetchYahooDailyCloses(yahooSymbol: string, since: Date): Promise<StockPricePoint[]> {
  const result = (await yahooFinance.chart(
    yahooSymbol,
    { period1: since, interval: '1d' },
    { validateResult: false, ...yahooCallOptions() },
  )) as { quotes?: RawChartQuote[] };
  return toDailyCloses(result.quotes ?? []);
}

async function resolveEquityCloses(symbol: string, since: Date): Promise<{ resolvedSymbol: string; points: StockPricePoint[] }> {
  const plain = `${symbol}.NS`;
  // Yahoo throws for a symbol with no plain listing (an SME stock trades as SYM-SM.NS), so a miss must fall through, not fail.
  const plainPoints = await fetchYahooDailyCloses(plain, since).catch(() => []);
  if (plainPoints.length > 0) return { resolvedSymbol: plain, points: plainPoints };

  for (const series of SME_SERIES) {
    const candidate = `${symbol}-${series}.NS`;
    const points = await fetchYahooDailyCloses(candidate, since).catch(() => []);
    if (points.length > 0) return { resolvedSymbol: candidate, points };
  }
  return { resolvedSymbol: plain, points: [] };
}

export async function fetchStockSipHistory(symbol: string): Promise<StockSipHistoryPayload> {
  const key = symbol.trim().toUpperCase();
  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY_MS);

  const [equity, benchmark] = await Promise.all([
    stockCache.get(key, () => resolveEquityCloses(key, since)),
    // A failed or empty benchmark throws inside the cache so it is not remembered for the whole TTL; the catch turns it into "no benchmark" for this call only.
    benchCache.get('^NSEI', async () => {
      const points = await fetchYahooDailyCloses('^NSEI', since);
      if (points.length === 0) throw new Error('benchmark_empty');
      return points;
    }).catch((): StockPricePoint[] => []),
  ]);

  return {
    symbol: key,
    resolvedSymbol: equity.resolvedSymbol,
    points: equity.points,
    benchmark,
  };
}
