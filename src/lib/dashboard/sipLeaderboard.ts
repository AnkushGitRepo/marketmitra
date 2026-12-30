// What the dashboard's Stock SIP card shows while, and after, a filter change (#886).

import type { StockSipRow } from '@/lib/screener/sipSchema';

export interface SipLeaderboardView {
  readonly status: 'ready' | 'loading' | 'error';
  readonly rows: readonly StockSipRow[];
}

/** The current rows stay (dimmed) until the next filter's answer arrives. */
export function loadingSipView(current: SipLeaderboardView): SipLeaderboardView {
  return { status: 'loading', rows: current.rows };
}

/** `null` means the load failed: the previous filter's rows must not stay under the new selection. */
export function settledSipView(rows: readonly StockSipRow[] | null): SipLeaderboardView {
  return rows === null ? { status: 'error', rows: [] } : { status: 'ready', rows };
}

/** Note under an empty list. Only the sector narrows the card's rows; tenure just re-sorts them. */
export function sipEmptyMessage(sector: string): string {
  return sector
    ? 'No stocks in this sector match right now. Choose another sector or all sectors.'
    : 'Precomputed historical Stock SIP figures will appear here after the post-close batch sync runs.';
}

/** Rows for one filter. Throws on a network error, a non-2xx status or an unexpected body. */
export async function fetchSipLeaderboard(
  url: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<StockSipRow[]> {
  const res = await fetchImpl(url, { signal });
  if (!res.ok) throw new Error(`Stock SIP leaderboard: HTTP ${res.status}`);
  const json = (await res.json()) as { success?: boolean; data?: { rows?: unknown } } | null;
  const rows = json?.success ? json.data?.rows : undefined;
  if (!Array.isArray(rows)) throw new Error('Stock SIP leaderboard: unexpected response');
  return rows as StockSipRow[];
}
