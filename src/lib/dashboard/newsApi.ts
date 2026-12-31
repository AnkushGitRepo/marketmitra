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
  /** Which method read the tone: the free VADER word list (also when absent), or Gemini Decision 2 (#565). */
  sentiment_source?: 'vader' | 'gemini';
  symbols: string[];
}

export interface NewsPage {
  items: NewsItem[];
  next_cursor: string | null;
}

const EMPTY: NewsPage = { items: [], next_cursor: null };

/** Short, so a finished refresh shows soon: the read it repeats only looks up stored rows. */
const REVALIDATE_SECONDS = 60;
/** One follow-up per query in this time: a cached answer keeps saying a refresh is due. */
const FOLLOW_UP_GAP_MS = 60_000;
let followedUp: ReadonlyMap<string, number> = new Map();

/**
 * Runs the refresh the data service put off (#942). It must be a request: the service has no CPU between requests.
 * Nobody waits for it, so it gets longer than a read does; if it fails, the stored headlines stay.
 */
function refreshLater(path: string): void {
  const now = Date.now();
  if (now - (followedUp.get(path) ?? -Infinity) < FOLLOW_UP_GAP_MS) return;
  followedUp = new Map([...followedUp].filter(([, at]) => now - at < FOLLOW_UP_GAP_MS)).set(path, now);

  const run = () =>
    fetch(`${BASE_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(BULK_JOB_TIMEOUT_MS) }).then(
      () => undefined,
      () => undefined
    );
  try {
    after(run);
  } catch {
    void run(); // no request scope to outlive
  }
}

/**
 * The news page, or null when the data service could not be reached ("no news" and "service down" differ).
 * A reader gets stored headlines at once and the refresh follows. The retrieval indexer (`includeRegulatory`) waits.
 */
export async function getNewsOrNull(opts: {
  symbols?: string[];
  limit?: number;
  cursor?: string | null;
  /** Also return regulator notices (RBI, TRAI, SEBI). Off for the news page; on for the retrieval indexer (#365). */
  includeRegulatory?: boolean;
} = {}): Promise<NewsPage | null> {
  const params = new URLSearchParams();
  if (opts.symbols?.length) params.set('symbols', opts.symbols.join(','));
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.cursor) params.set('cursor', opts.cursor);
  if (opts.includeRegulatory) params.set('include_regulatory', 'true');

  const path = `/news?${params.toString()}`;
  if (!opts.includeRegulatory) params.set('defer_refresh', 'true');
  const readPath = `/news?${params.toString()}`;

  try {
    const response = await fetch(`${BASE_URL}${readPath}`, { ...dataServiceFetchInit(readPath, REVALIDATE_SECONDS), signal: AbortSignal.timeout(DATA_SERVICE_TIMEOUT_MS) });
    if (!response.ok) return null;
    const { refresh_due: refreshDue, ...page } = (await response.json()) as NewsPage & { refresh_due?: boolean };
    if (refreshDue) refreshLater(path);
    return page;
  } catch {
    return null;
  }
}

export async function getNews(opts: Parameters<typeof getNewsOrNull>[0] = {}): Promise<NewsPage> {
  return (await getNewsOrNull(opts)) ?? EMPTY;
}
