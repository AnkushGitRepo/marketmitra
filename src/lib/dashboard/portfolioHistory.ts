import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import type { PricePeriod } from './fundamentalsApi';
import { getPricesForReader, type ReaderPrices } from './readerPrices';
import { slicePricesByPeriod } from './pricePeriods';
import { buildPortfolioSeries, type HeldPosition } from './portfolioSeries';
import type { RangeSeries, SeriesGaps } from './chartMath';

const ALL_PERIODS: PricePeriod[] = ['1mo', '6mo', '1y', '5y'];

/** The date the summed history runs to, when any holding's prices are not current. A holding with no rows has no date. */
function outdatedMark(reads: ReaderPrices[]): SeriesGaps['outdated'] {
  const held = reads.flatMap(({ rows, state }) =>
    rows?.length ? [{ state, newest: rows.reduce((max, r) => (r.trade_date > max ? r.trade_date : max), '') }] : []
  );
  const behind = held.flatMap(({ state }) => (state === 'current' || state === 'not-loaded' ? [] : [state]));
  if (behind.length === 0) return undefined;
  // An update is promised only when every holding that is behind has one on its way.
  const state = behind.includes('waiting') ? 'waiting' : behind.includes('not-updated') ? 'not-updated' : 'updating';
  return { until: held.map((h) => h.newest).sort()[0], state };
}

function marked(series: RangeSeries, outdated: SeriesGaps['outdated'], notLoaded: string[]): RangeSeries {
  if (!outdated && notLoaded.length === 0) return series;
  const gaps = series.gaps ?? { missing: [] };
  return { ...series, gaps: { ...gaps, ...(notLoaded.length > 0 ? { notLoaded } : {}), ...(outdated ? { outdated } : {}) } };
}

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
  const notLoaded = [...new Set(positions.filter((_, i) => reads[i].state === 'not-loaded').map((p) => p.symbol))];
  return Object.fromEntries(
    ALL_PERIODS.map((period) => [
      period,
      marked(
        buildPortfolioSeries(positions, reads.map((r) => slicePricesByPeriod(r.rows, period)), period),
        outdated,
        notLoaded
      ),
    ])
  ) as Record<PricePeriod, RangeSeries>;
}
