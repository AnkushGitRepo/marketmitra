import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { getPrices, type PricePeriod } from './fundamentalsApi';
import { slicePricesByPeriod } from './pricePeriods';
import { buildPortfolioSeries, type HeldPosition } from './portfolioSeries';
import type { RangeSeries } from './chartMath';

const ALL_PERIODS: PricePeriod[] = ['1mo', '6mo', '1y', '5y'];

/** Approximates historical portfolio value by applying *current* holding
 * quantities to each symbol's real historical closes — "what this book would
 * have been worth on each past date, holding what you hold today." Real price
 * data, but not a transaction-by-transaction history, and captioned as such.
 *
 * Every period comes from a single 5-year fetch per symbol — N price requests
 * instead of 4 × N (see `slicePricesByPeriod`). */
export async function getPortfolioValueHistories(
  positions: HeldPosition[]
): Promise<Record<PricePeriod, RangeSeries>> {
  if (positions.length === 0) {
    const empty = (): RangeSeries => ({ v: [], l: [] });
    return { '1mo': empty(), '6mo': empty(), '1y': empty(), '5y': empty() };
  }
  const fiveYear = await mapWithConcurrency(positions, DATA_SERVICE_CONCURRENCY, (p) => getPrices(p.symbol, '5y'));
  return Object.fromEntries(
    ALL_PERIODS.map((period) => [
      period,
      buildPortfolioSeries(
        positions,
        fiveYear.map((rows) => slicePricesByPeriod(rows, period)),
        period
      ),
    ])
  ) as Record<PricePeriod, RangeSeries>;
}
