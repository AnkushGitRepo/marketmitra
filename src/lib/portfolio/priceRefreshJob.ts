// The once-a-day refresh of stored price history for held stocks (#1073), run by the cron route on the hosted site and
// by the local scheduler on a self-hosted install. Only ticker symbols leave the app: no user id, no header.

import { pausedUsersExcluded } from '@/lib/account/lifecycleStore';
import { isHosted } from '@/lib/deployment-mode';
import { listHeldSymbols } from '@/lib/holdings';
import { holdingSymbolSchema } from '@/lib/holdingsSchema';
import { getDb } from '@/lib/mongodb';
import { BULK_JOB_TIMEOUT_MS } from '@/lib/net/timeouts';
import { logEvent } from '@/lib/system/eventLog';
import { refreshPriceHistory, type RefreshCounts, type RefreshOutcome } from './priceRefresh';

export const PRICE_REFRESH_SOURCE = 'cron:refresh-price-history';
const DEFAULT_FUNDAMENTALS_API_URL = 'http://localhost:8420';

/**
 * One start every 2 s is at most 30 requests a minute, a quarter of the data service's 120 for one address, which page
 * reads share. With `BUDGET_MS` that is up to 110 symbols a run.
 */
const START_GAP_MS = 2000;
/** The last request can still run for `BULK_JOB_TIMEOUT_MS`, and both must fit in the route's 300 s. */
const BUDGET_MS = 220_000;
const CONCURRENCY = 2;

export interface PriceRefreshSummary extends RefreshCounts {
  rateLimited: boolean;
}

interface CursorDocument {
  /** `hosted` or `local`, so a local run on a shared database cannot move the hosted site's place. */
  _id: string;
  symbol: string;
}

async function cursors() {
  return (await getDb()).collection<CursorDocument>('priceRefreshCursor');
}

/** A read without `defer_refresh` makes the service bring the stored rows up to date; a short period keeps it small. */
async function refreshOne(baseUrl: string, symbol: string): Promise<RefreshOutcome> {
  const response = await fetch(`${baseUrl}/companies/${encodeURIComponent(symbol)}/prices?period=1mo`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(BULK_JOB_TIMEOUT_MS),
  });
  await response.arrayBuffer();
  if (response.status === 404) return 'unknown';
  if (response.status === 429) return 'rate-limited';
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.headers.get('x-history-state') === 'not-updated' ? 'not-updated' : 'refreshed';
}

export async function runPriceHistoryRefresh(
  options: { sleep?: (ms: number) => Promise<void> } = {}
): Promise<PriceRefreshSummary> {
  const started = Date.now();
  const hosted = isHosted();
  const scope = hosted ? 'hosted' : 'local';
  const held = await listHeldSymbols(hosted ? await pausedUsersExcluded() : { userId: 'local' });
  // `.` and `..` pass the ticker rule but would change the path asked for.
  const symbols = held.filter((s) => holdingSymbolSchema.safeParse(s).success && !/^\.+$/.test(s));

  const store = await cursors();
  const previous = await store.findOne({ _id: scope });
  const baseUrl = (process.env.FUNDAMENTALS_API_URL ?? DEFAULT_FUNDAMENTALS_API_URL).replace(/\/$/, '');
  const { counts, rateLimited, cursor } = await refreshPriceHistory({
    symbols,
    cursor: previous?.symbol ?? null,
    budgetMs: BUDGET_MS,
    startGapMs: START_GAP_MS,
    concurrency: CONCURRENCY,
    now: Date.now,
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    refresh: (symbol) => refreshOne(baseUrl, symbol),
  });
  if (cursor !== null) await store.updateOne({ _id: scope }, { $set: { symbol: cursor } }, { upsert: true });

  const summary = { ...counts, rateLimited };
  await logEvent({
    level: counts.failed > 0 || rateLimited ? 'warn' : 'info',
    source: PRICE_REFRESH_SOURCE,
    message: 'Price history refresh finished',
    durationMs: Date.now() - started,
    meta: { ...summary },
  });
  return summary;
}
