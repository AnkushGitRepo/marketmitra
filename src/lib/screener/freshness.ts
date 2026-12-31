// How old the screener's figures are, in words: the coverage lines, the "daily update stopped" warning and the date
// beside a price the latest run did not reach (#684). Pure: the clock is passed in.

import type { ScreenerResultRow, ScreenerStats } from '@/lib/dashboard/screenerSchema';

const HOUR_MS = 60 * 60 * 1000;
// Matches the data service's window: batches of one run are stamped minutes apart and runs are a day apart.
const SAME_RUN_MS = 6 * HOUR_MS;
// The job runs Monday to Friday, so three days is normal; the fourth is slack.
const STALE_FEED_MS = 4 * 24 * HOUR_MS;

export function formatIstDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

type PricedRow = Pick<ScreenerResultRow, 'current_price'> & Partial<Pick<ScreenerResultRow, 'quote_updated_at' | 'fundamentals_updated_at'>>;

/** "as of 12 Dec 2026" for a price older than the latest run, otherwise null. A price the quote feed never set came
 * from the company-page scrape, so it carries that date. */
export function priceDateNote(row: PricedRow, latest: string | null): string | null {
  const at = row.quote_updated_at ?? row.fundamentals_updated_at;
  if (row.current_price === null || !at || !latest) return null;
  return Date.parse(latest) - Date.parse(at) > SAME_RUN_MS ? `as of ${formatIstDate(at)}` : null;
}

/** A warning when the daily price update has not run for days, otherwise null. */
export function staleFeedMessage(latest: string | null, now: Date): string | null {
  if (!latest || now.getTime() - Date.parse(latest) <= STALE_FEED_MS) return null;
  return `Prices were last refreshed on ${formatIstDate(latest)}. The daily update has not run since, so they may be out of date.`;
}

const count = (n: number) => n.toLocaleString('en-IN');

export interface CoverageText {
  /** Null when no price has ever been stored. */
  readonly prices: string | null;
  readonly fundamentals: string;
}

export function coverageText(stats: ScreenerStats): CoverageText {
  const { quotes_updated_at: latest, quotes_current: current, fundamentals_oldest_at: oldest, universe } = stats;
  const share = current === undefined ? '' : ` for ${count(current)} of ${count(universe)} companies`;
  const age = oldest ? `, the oldest of them from ${formatIstDate(oldest)}` : '';
  return {
    prices: latest ? `Prices refreshed ${formatIstDate(latest)}${share}.` : null,
    fundamentals: `Fundamentals available for ${count(stats.with_fundamentals)} of ${count(universe)} companies${age}. ROE, ROCE, debt and growth filters only match those.`,
  };
}
