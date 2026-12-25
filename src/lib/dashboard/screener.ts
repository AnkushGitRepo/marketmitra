// Screener feature (ADR 0025): a thin client of fundamentals-api's bulk
// screener_metrics endpoints, shared by the Screener page, the MCP
// run_screener tool, and (via chatTools.ts's generic MCP-tool wrapping)
// Mitra's chat tool — one function, every caller, so none of them can
// drift onto a different filter shape than the others.

import { getJson } from './fundamentalsApi';

const FUNDAMENTALS_BASE_URL = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';
import {
  buildScreenerQuery,
  type ScreenerFacets,
  type ScreenerBoard,
  type ScreenerFilters,
  type ScreenerPage,
  type ScreenerResultRow,
  type ScreenerStats,
} from './screenerSchema';
import { dataServiceFetchInit } from '@/lib/cache/dataCache';
import { DATA_SERVICE_TIMEOUT_MS } from '@/lib/net/timeouts';

// Result/facet types and buildScreenerQuery now live in screenerSchema.ts
// (see its own comment) — re-exported here so existing server-side callers
// of this module don't need to change their import path.
export { buildScreenerQuery };
export type { ScreenerFacets, ScreenerPage, ScreenerResultRow, ScreenerStats };

/** Filters the bulk-refreshed screener_metrics table. Never throws — an
 * unreachable fundamentals-api or a bad query returns [], same "no data
 * available, not a crash" contract every other function in this module
 * follows. Cached for an hour: this table is refreshed at most once a day
 * by the bulk job, so a tighter revalidate window buys nothing. */
export async function runScreener(filters: ScreenerFilters): Promise<ScreenerResultRow[]> {
  const query = buildScreenerQuery(filters);
  const path = query ? `/screener?${query}` : '/screener';
  const result = await getJson<ScreenerResultRow[]>(path, 3600);
  return result ?? [];
}

/** One page of results plus the total match count (from fundamentals-api's
 * `X-Total-Count` header), for pagination and CSV export. Never throws — an
 * unreachable backend yields an empty page marked `unavailable`, so a caller can tell an outage from "no matches". Short revalidate: the table only
 * changes when the daily jobs run, but a filter change must feel live. */
export async function runScreenerPage(filters: ScreenerFilters): Promise<ScreenerPage> {
  const query = buildScreenerQuery(filters);
  const path = query ? `/screener?${query}` : '/screener';
  try {
    const response = await fetch(`${FUNDAMENTALS_BASE_URL}${path}`, { ...dataServiceFetchInit(path, 300), signal: AbortSignal.timeout(DATA_SERVICE_TIMEOUT_MS) });
    if (!response.ok) return { rows: [], total: 0, unavailable: true };
    const rows = (await response.json()) as ScreenerResultRow[];
    const total = Number(response.headers.get('x-total-count'));
    return { rows, total: Number.isFinite(total) && total >= rows.length ? total : rows.length };
  } catch {
    return { rows: [], total: 0, unavailable: true };
  }
}

/** Facets are cheap and fill in as the fundamentals backfill progresses, so
 * they're cached only briefly — an hour-long cache froze the dropdown at
 * whatever the first (nearly empty) scrape had produced. `sector` narrows
 * `industries` to that sector. */
export async function getScreenerFacets(sector?: string, board?: ScreenerBoard): Promise<ScreenerFacets> {
  return (await getScreenerFacetsOrNull(sector, board)) ?? { sectors: [], industries: [] };
}

/** The facets, or null when the data service could not be reached. */
export async function getScreenerFacetsOrNull(sector?: string, board?: ScreenerBoard): Promise<ScreenerFacets | null> {
  const qs = new URLSearchParams();
  if (sector) qs.set('sector', sector);
  if (board) qs.set('board', board);
  const path = qs.size > 0 ? `/screener/facets?${qs.toString()}` : '/screener/facets';
  return getJson<ScreenerFacets>(path, 300);
}

/** Coverage + freshness of the screener table; null if fundamentals-api is
 * unreachable. Short cache — it changes only when the daily jobs run. */
export function getScreenerStats(board: ScreenerBoard = 'mainboard'): Promise<ScreenerStats | null> {
  return getJson<ScreenerStats>(`/screener/stats?board=${board}`, 600);
}
