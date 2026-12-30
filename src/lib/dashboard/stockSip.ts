// Server-side client for fundamentals-api's precomputed `/screener/sip` endpoints
// (issue #463, ADR 0088). Mirrors screener.ts's contract: it never throws, and a
// failed call gives an empty page marked `unavailable` (#888).

import {
  buildStockSipQuery,
  withStockSipDefaults,
  xirrFieldForTenure,
  type StockSipFilters,
  type StockSipPage,
  type StockSipRow,
} from '@/lib/screener/sipSchema';
import { dataServiceFetchInit } from '@/lib/cache/dataCache';
import { DATA_SERVICE_TIMEOUT_MS } from '@/lib/net/timeouts';

const FUNDAMENTALS_BASE_URL = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';

const UNAVAILABLE_PAGE: StockSipPage = { rows: [], total: 0, unavailable: true };

/** Fetch one page of precomputed Stock SIP analytics plus total matching count. */
export async function runStockSipPage(filters: StockSipFilters = {}): Promise<StockSipPage> {
  const effective = withStockSipDefaults(filters);
  const query = buildStockSipQuery(effective);
  const path = query ? `/screener/sip?${query}` : '/screener/sip';
  try {
    const response = await fetch(`${FUNDAMENTALS_BASE_URL}${path}`, { ...dataServiceFetchInit(path, 300), signal: AbortSignal.timeout(DATA_SERVICE_TIMEOUT_MS) });
    if (!response.ok) return UNAVAILABLE_PAGE;
    const body: unknown = await response.json();
    if (!Array.isArray(body)) return UNAVAILABLE_PAGE;
    const rows = body as StockSipRow[];
    const total = Number(response.headers.get('x-total-count'));
    return {
      rows,
      total: Number.isFinite(total) && total >= rows.length ? total : rows.length,
    };
  } catch {
    return UNAVAILABLE_PAGE;
  }
}

/** Top-5 historical Stock SIP leaders for the `/dashboard` card; `null` when they could not be loaded. */
export async function getTopHistoricalSips(opts?: {
  tenure?: '3Y' | '5Y' | '10Y';
  sector?: string;
  limit?: number;
}): Promise<StockSipRow[] | null> {
  const tenure = opts?.tenure ?? '5Y';
  const { rows, unavailable } = await runStockSipPage({
    tenure,
    sector: opts?.sector,
    sort_by: xirrFieldForTenure(tenure),
    order: 'desc',
    limit: opts?.limit ?? 5,
    offset: 0,
  });
  return unavailable ? null : rows;
}
