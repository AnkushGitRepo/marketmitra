import type { PricePeriod, PricePointOut } from './fundamentalsApi';
import { downsampleKeepingExtremes, formatPriceLabel } from './transforms';
import type { RangeSeries, SeriesGaps } from './chartMath';

export interface HeldPosition {
  symbol: string;
  quantity: number;
}

/** Losing more than this many days at either end of the range is worth telling
 * the reader about; anything shorter is just holidays and ingestion lag. */
const NOTABLE_GAP_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function closesByDate(rows: PricePointOut[] | null): ReadonlyMap<string, number> {
  return new Map(
    (rows ?? []).flatMap((p) => (p.close === null ? [] : [[p.trade_date, Number(p.close)] as const]))
  );
}

function unique(symbols: string[]): string[] {
  return [...new Set(symbols)];
}

type PricedHolding = { symbol: string; closes: ReadonlyMap<string, number> };

const daysBetween = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/** Holdings with no price anywhere on one side of `date`. */
function without(priced: PricedHolding[], onThatSide: (day: string) => boolean): string[] {
  return unique(priced.filter((p) => ![...p.closes.keys()].some(onThatSide)).map((p) => p.symbol));
}

function findGaps(
  priced: PricedHolding[],
  missing: string[],
  allDates: string[],
  plotted: string[]
): SeriesGaps | undefined {
  const first = plotted[0];
  const last = plotted[plotted.length - 1];
  const startsLate = first !== undefined && daysBetween(allDates[0], first) > NOTABLE_GAP_DAYS;
  const endsEarly = last !== undefined && daysBetween(last, allDates[allDates.length - 1]) > NOTABLE_GAP_DAYS;
  const gaps: SeriesGaps = {
    missing,
    ...(startsLate ? { since: first, limitedBy: without(priced, (d) => d < first) } : {}),
    ...(endsEarly ? { until: last, stoppedBy: without(priced, (d) => d > last) } : {}),
  };
  return missing.length > 0 || startsLate || endsEarly ? gaps : undefined;
}

/** Sums quantity × close per day, but only for days on which every holding
 * that has any price history has a close: a partial sum would understate the
 * portfolio and draw a dip that never happened (#441). A holding with no
 * prices at all is left out and named in `gaps` rather than blanking the chart. */
export function buildPortfolioSeries(
  positions: HeldPosition[],
  priceSets: (PricePointOut[] | null)[],
  period: PricePeriod
): RangeSeries {
  const held = positions.map((p, i) => ({ ...p, closes: closesByDate(priceSets[i]) }));
  const priced = held.filter((p) => p.closes.size > 0);
  const missing = unique(held.filter((p) => p.closes.size === 0).map((p) => p.symbol));

  const allDates = unique(priced.flatMap((p) => [...p.closes.keys()])).sort();
  const complete = allDates.filter((d) => priced.every((p) => p.closes.has(d)));
  const valueOn = (d: string): number => priced.reduce((sum, p) => sum + p.quantity * p.closes.get(d)!, 0);
  const dates = downsampleKeepingExtremes(complete, valueOn);
  const gaps = findGaps(priced, missing, allDates, complete);

  return {
    v: dates.map(valueOn),
    l: dates.map((d) => formatPriceLabel(d, period)),
    d: dates,
    ...(gaps ? { gaps } : {}),
  };
}

const noteDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A plain sentence or two for under the chart; null when the series is complete. */
const OUTDATED_ENDINGS: Record<NonNullable<SeriesGaps['outdated']>['state'], string> = {
  updating: ' and is being updated: reload in a minute to see the latest.',
  waiting: ': newer prices have not been fetched yet. Open this page again later.',
  'not-updated': ': newer prices could not be fetched just now.',
};

export function historyGapNote(gaps: SeriesGaps | undefined): string | null {
  if (!gaps) return null;
  const notLoaded = gaps.notLoaded ?? [];
  const without = gaps.missing.filter((symbol) => !notLoaded.includes(symbol));
  const parts = [
    without.length > 0
      ? `Chart leaves out ${without.join(', ')}: no price history was returned for this range.`
      : null,
    notLoaded.length > 0 ? `Chart leaves out ${notLoaded.join(', ')}: price history could not be loaded just now.` : null,
    gaps.since && gaps.limitedBy?.length
      ? `Chart starts ${noteDate(gaps.since)}: there are no earlier prices for ${gaps.limitedBy.join(', ')}.`
      : null,
    // When the history is outdated there may well be later prices: they have not been fetched.
    gaps.until && gaps.stoppedBy?.length && !gaps.outdated
      ? `Chart ends ${noteDate(gaps.until)}: there are no later prices for ${gaps.stoppedBy.join(', ')}.`
      : null,
    gaps.outdated ? `Price history runs to ${noteDate(gaps.outdated.until)}${OUTDATED_ENDINGS[gaps.outdated.state]}` : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(' ') : null;
}
