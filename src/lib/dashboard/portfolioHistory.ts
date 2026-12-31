import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import type { PricePeriod } from './fundamentalsApi';
import { getPricesForReader, type ReaderPrices } from './readerPrices';
import { slicePricesByPeriod } from './pricePeriods';
import { buildPortfolioSeries, type HeldPosition } from './portfolioSeries';
import type { RangeSeries, SeriesGaps } from './chartMath';

const ALL_PERIODS: PricePeriod[] = ['1mo', '6mo', '1y', '5y'];

/** The date the summed history runs to, when any holding's prices are not current. */
function outdatedMark(reads: ReaderPrices[]): SeriesGaps['outdated'] {
  if (reads.every((r) => r.state === 'current')) return undefined;
  const newest = reads.flatMap(({ rows }) =>
    rows?.length ? [rows.reduce((max, r) => (r.trade_date > max ? r.trade_date : max), '')] : []
  );
  return newest.length > 0 ? { until: newest.sort()[0], updating: reads.some((r) => r.state === 'updating') } : undefined;
}

const marked = (series: RangeSeries, outdated: SeriesGaps['outdated']): RangeSeries =>
  outdated ? { ...series, gaps: { ...(series.gaps ?? { missing: [] }), outdated } } : series;

/** Approximates historical portfolio value by applying *current* holding
 * quantities to each symbol's real historical closes — "what this book would
 * have been worth on each past date, holding what you hold today." Real price
 * data, but not a transaction-by-transaction history, and captioned as such.
 *
 * Every period comes from a single 5-year fetch per symbol — N price requests
 * instead of 4 × N (see `slicePricesByPeriod`).
 *
 * Only for pages a person reads: it can answer with stored prices and refresh
 * them afterwards (#1069), marking each series with the date it runs to. */
export async function getPortfolioValueHistories(
  positions: HeldPosition[]
): Promise<Record<PricePeriod, RangeSeries>> {
  if (positions.length === 0) {
    const empty = (): RangeSeries => ({ v: [], l: [] });
    return { '1mo': empty(), '6mo': empty(), '1y': empty(), '5y': empty() };
  }
  const reads = await mapWithConcurrency(positions, DATA_SERVICE_CONCURRENCY, (p) => getPricesForReader(p.symbol, '5y'));
  const outdated = outdatedMark(reads);
  return Object.fromEntries(
    ALL_PERIODS.map((period) => [
      period,
      marked(
        buildPortfolioSeries(positions, reads.map((r) => slicePricesByPeriod(r.rows, period)), period),
        outdated
      ),
    ])
  ) as Record<PricePeriod, RangeSeries>;
}
