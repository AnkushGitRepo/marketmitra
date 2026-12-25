// Client for services/fundamentals-api's GET /news (ADR 0015). Consumed
// from Server Components, same as the rest of fundamentalsApi.ts. Returns
// an empty page on failure — callers render an honest empty state.

import { dataServiceFetchInit } from '@/lib/cache/dataCache';
import { DATA_SERVICE_TIMEOUT_MS } from '@/lib/net/timeouts';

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

/** The news page, or null when the data service could not be reached ("no news" and "service down" differ). */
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

  try {
    // News is refreshed server-side by the Python service's own TTL; a
    // short Next cache keeps repeated dashboard loads cheap.
    const path = `/news?${params.toString()}`;
    const response = await fetch(`${BASE_URL}${path}`, { ...dataServiceFetchInit(path, 300), signal: AbortSignal.timeout(DATA_SERVICE_TIMEOUT_MS) });
    if (!response.ok) return null;
    return (await response.json()) as NewsPage;
  } catch {
    return null;
  }
}

export async function getNews(opts: Parameters<typeof getNewsOrNull>[0] = {}): Promise<NewsPage> {
  return (await getNewsOrNull(opts)) ?? EMPTY;
}
