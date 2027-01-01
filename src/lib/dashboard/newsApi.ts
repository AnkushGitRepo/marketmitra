// Client for services/fundamentals-api's GET /news (ADR 0015). Consumed
// from Server Components, same as the rest of fundamentalsApi.ts. Returns
// an empty page on failure — callers render an honest empty state.

import { after } from 'next/server';
import { dataServiceFetchInit } from '@/lib/cache/dataCache';
import { BULK_JOB_TIMEOUT_MS, DATA_SERVICE_TIMEOUT_MS } from '@/lib/net/timeouts';

const BASE_URL = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';

export type NewsSentiment = 'positive' | 'neutral' | 'negative';

export interface NewsItem {
  url: string;
  title: string;
  summary: string | null;
  source: string;
  published_at: string;
  sentiment: NewsSentiment;
  sentiment_score: number;
  /** Which method read the tone: the free VADER word list (also when absent), Gemini Decision 2 (#565), or none (regulator notice). */
  sentiment_source?: 'vader' | 'gemini' | 'none';
  symbols: string[];
}

export interface NewsPage {
  items: NewsItem[];
  next_cursor: string | null;
}

const EMPTY: NewsPage = { items: [], next_cursor: null };

/** How long an ordinary read is cached: the service's own TTL decides when it fetches again. */
const REVALIDATE_SECONDS = 300;
/** How long one deferred answer serves every reader of the same query, so page views do not spend the rate limit. */
const DEFERRED_REUSE_MS = 60_000;

type ServicePage = NewsPage & { refresh_due?: boolean };

/**
 * Deferred answers, per app instance. Not Next's data cache: that serves the old entry once more after it expires, and
 * cannot be given the refreshed page, so new headlines would take several visits to show.
 */
let recent: ReadonlyMap<string, { at: number; page: Promise<NewsPage | null> }> = new Map();

const isCurrent = (at: number) => Date.now() - at < DEFERRED_REUSE_MS;

function keep(path: string, page: Promise<NewsPage | null>): void {
  recent = new Map([...recent].filter(([, held]) => isCurrent(held.at))).set(path, { at: Date.now(), page });
}

function forget(path: string): void {
  recent = new Map([...recent].filter(([key]) => key !== path));
}

/** Throws when the service does not answer with a page. */
async function readService(path: string, init: RequestInit, timeoutMs: number): Promise<{ page: NewsPage; refreshDue: boolean }> {
  const response = await fetch(`${BASE_URL}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { refresh_due: refreshDue, ...page } = (await response.json()) as ServicePage;
  return { page, refreshDue: refreshDue === true };
}

/**
 * Runs the refresh the data service put off (#942). It must be a request: the service has no CPU between requests.
 * Nobody waits for it, so it gets longer than a read does. What it returns is what the next reader is shown; if it
 * fails, the stored headlines stay. The log leaves the query out: its symbols can be someone's holdings.
 */
function refreshLater(path: string): void {
  const run = () =>
    readService(path, { cache: 'no-store' }, BULK_JOB_TIMEOUT_MS).then(
      ({ page }) => keep(path, Promise.resolve(page)),
      (error: unknown) => console.warn(`[news] follow-up refresh failed: ${error instanceof Error ? error.message : String(error)}`)
    );
  try {
    after(run);
  } catch {
    void run(); // no request scope to outlive
  }
}

/** Stored headlines at once; `path` is the ordinary read that the follow-up repeats. */
function deferredRead(path: string, readPath: string): Promise<NewsPage | null> {
  const held = recent.get(path);
  if (held && isCurrent(held.at)) return held.page;

  const page = readService(readPath, { cache: 'no-store' }, DATA_SERVICE_TIMEOUT_MS).then(
    (answer) => {
      if (answer.refreshDue) refreshLater(path);
      return answer.page;
    },
    () => {
      forget(path);
      return null;
    }
  );
  keep(path, page);
  return page;
}

/**
 * The news page, or null when the data service could not be reached ("no news" and "service down" differ).
 * It waits for the service to refresh stale headlines, unless `deferRefresh` says a person is reading a page.
 */
export async function getNewsOrNull(opts: {
  symbols?: string[];
  limit?: number;
  cursor?: string | null;
  /** Also return regulator notices (RBI, TRAI, SEBI). Off for the news page; on for the retrieval indexer (#365). */
  includeRegulatory?: boolean;
  /**
   * Answer with stored headlines and refresh after the response. Only for a page render a person reads: whatever
   * reasons from the headlines or hands them on (briefs, chat, signals, MCP, /api/news) must not get old ones.
   */
  deferRefresh?: boolean;
} = {}): Promise<NewsPage | null> {
  const params = new URLSearchParams();
  if (opts.symbols?.length) params.set('symbols', opts.symbols.join(','));
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.cursor) params.set('cursor', opts.cursor);
  if (opts.includeRegulatory) params.set('include_regulatory', 'true');
  const path = `/news?${params.toString()}`;

  if (opts.deferRefresh) {
    params.set('defer_refresh', 'true');
    return deferredRead(path, `/news?${params.toString()}`);
  }

  try {
    const { page } = await readService(path, dataServiceFetchInit(path, REVALIDATE_SECONDS), DATA_SERVICE_TIMEOUT_MS);
    return page;
  } catch {
    return null;
  }
}

export async function getNews(opts: Parameters<typeof getNewsOrNull>[0] = {}): Promise<NewsPage> {
  return (await getNewsOrNull(opts)) ?? EMPTY;
}
