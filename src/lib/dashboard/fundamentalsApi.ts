// Server-side client for services/fundamentals-api (ADR 0011). Called
// directly from Server Components / route handlers — not proxied through a
// Next.js API route, since we're consuming an already-documented service,
// not shipping a new one (see docs/architecture.md → "Dashboard app shell").
// Every value here can be null/empty: the fundamentals-api's own fallback
// chain can come up short (e.g. NSE blocked, Screener markup changed), and
// callers must handle that rather than assume data always arrives.

import { cache } from 'react';
import { fetchYahooQuotes } from './yahooQuote';
import { dataServiceFetchInit } from '@/lib/cache/dataCache';
import { DataServiceUnavailableError } from './dataServiceError';
import { indexRow, quoteRow, readRows } from './dataServiceRows';
import { DATA_SERVICE_TIMEOUT_MS } from '@/lib/net/timeouts';
import { dataServiceHeaders } from '@/lib/net/dataServiceHeaders';

const BASE_URL = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';

export interface CompanyOut {
  symbol: string;
  name: string;
  industry: string | null;
  sector: string | null;
  about: string | null;
  source_tier: string | null;
  /** True for a company on the NSE SME platform (absent from older API versions). */
  is_sme?: boolean;
}

export interface PeerOut {
  symbol: string;
  name: string;
  is_target: boolean;
  cmp: string | null;
  pe: string | null;
  market_cap: string | null;
  div_yield: string | null;
  net_profit_qtr: string | null;
  qtr_profit_var_pct: string | null;
  sales_qtr: string | null;
  qtr_sales_var_pct: string | null;
  roce_pct: string | null;
  as_of: string;
  source_tier: string;
}

/** What kind of event an exchange announcement is (the data service categorises each by rules over its title and summary). */
export type AnnouncementCategory =
  | 'credit_rating'
  | 'litigation'
  | 'auditor'
  | 'pledge'
  | 'management'
  | 'clarification'
  | 'results'
  | 'investor_meet'
  | 'fundraise'
  | 'restructuring'
  | 'related_party'
  | 'corporate_action'
  | 'other';

export interface AnnouncementOut {
  announced_on: string | null;
  title: string;
  summary: string | null;
  category: AnnouncementCategory;
  url: string;
  source_tier: string;
}

export interface InsightOut {
  kind: 'pro' | 'con';
  text: string;
  source_tier: string;
}

export interface DocumentOut {
  document_type: string;
  title: string;
  url: string;
  period_end: string | null;
  source_tier: string;
}

export interface RatioOut {
  name: string;
  value: string | null;
  unit: string | null;
  as_of: string;
  source_tier: string;
}

export interface ShareholdingOut {
  category: string;
  percentage: string;
  quarter_end: string;
  source_tier: string;
}

export interface LineItemOut {
  label: string;
  period_type: string;
  period_end: string;
  value: string | null;
  unit: string;
  source_tier: string;
}

export interface PricePointOut {
  trade_date: string;
  open: string | null;
  high: string | null;
  low: string | null;
  close: string | null;
  volume: number | null;
  source_tier: string;
}

export interface IndexQuoteOut {
  name: string;
  value: string;
  change: string;
  change_pct: string;
  spark: number[];
  as_of?: string | null;
}

/** `ratios` is Screener's Ratios section: debtor, inventory and payable days, cash conversion cycle, working-capital days, ROCE history. */
export type StatementType = 'profit_and_loss' | 'balance_sheet' | 'cash_flow' | 'ratios';
export type PricePeriod = '1mo' | '6mo' | '1y' | '5y';

/** Like `getJson`, but throws when the service cannot be asked; null then means only "not found". */
export async function getJsonOrThrow<T>(path: string, revalidateSeconds: number): Promise<T | null> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...dataServiceFetchInit(path, revalidateSeconds),
      headers: dataServiceHeaders(),
      signal: AbortSignal.timeout(DATA_SERVICE_TIMEOUT_MS),
    });
    if (response.ok) return (await response.json()) as T;
  } catch {
    throw new DataServiceUnavailableError(path);
  }
  if (response.status === 404) return null;
  throw new DataServiceUnavailableError(path);
}

export async function getJson<T>(path: string, revalidateSeconds: number): Promise<T | null> {
  // fundamentals-api unreachable (not running, network issue, etc.) —
  // callers treat null as "no data available," not a crash.
  return getJsonOrThrow<T>(path, revalidateSeconds).catch(() => null);
}

// cache() shares one read between everything in a request that asks for it (page, metadata, per-holding loops).
// Outside a Server Component render, as in route handlers and jobs, it does nothing.
export const getCompany = cache((symbol: string): Promise<CompanyOut | null> =>
  getJson<CompanyOut>(`/companies/${encodeURIComponent(symbol)}`, 3600)
);

export function getCompanyStrict(symbol: string): Promise<CompanyOut | null> {
  return getJsonOrThrow<CompanyOut>(`/companies/${encodeURIComponent(symbol)}`, 3600);
}

export function getRatiosStrict(symbol: string): Promise<RatioOut[] | null> {
  return getJsonOrThrow<RatioOut[]>(`/companies/${encodeURIComponent(symbol)}/ratios`, 3600);
}

export function getRatios(symbol: string): Promise<RatioOut[] | null> {
  return getRatiosStrict(symbol).catch(() => null);
}

export function getShareholdingStrict(symbol: string): Promise<ShareholdingOut[] | null> {
  return getJsonOrThrow<ShareholdingOut[]>(`/companies/${encodeURIComponent(symbol)}/shareholding`, 3600);
}

export function getShareholding(symbol: string): Promise<ShareholdingOut[] | null> {
  return getShareholdingStrict(symbol).catch(() => null);
}

export function getPeersStrict(symbol: string): Promise<PeerOut[] | null> {
  return getJsonOrThrow<PeerOut[]>(`/companies/${encodeURIComponent(symbol)}/peers`, 3600);
}

export function getPeers(symbol: string): Promise<PeerOut[] | null> {
  return getPeersStrict(symbol).catch(() => null);
}

/** Recent exchange announcements and credit-rating links, newest first; `category` narrows them (#365). */
export function getAnnouncements(symbol: string, category?: AnnouncementCategory): Promise<AnnouncementOut[] | null> {
  const query = category ? `?category=${category}` : '';
  return getJson<AnnouncementOut[]>(`/companies/${encodeURIComponent(symbol)}/announcements${query}`, 3600 * 6);
}

/** Screener's machine-generated pros and cons: flags to look into, not analysis (#365). */
export function getInsights(symbol: string): Promise<InsightOut[] | null> {
  return getJson<InsightOut[]>(`/companies/${encodeURIComponent(symbol)}/insights`, 3600 * 24);
}

export function getDocumentsStrict(symbol: string): Promise<DocumentOut[] | null> {
  return getJsonOrThrow<DocumentOut[]>(`/companies/${encodeURIComponent(symbol)}/documents`, 3600 * 24);
}

export function getDocuments(symbol: string): Promise<DocumentOut[] | null> {
  return getDocumentsStrict(symbol).catch(() => null);
}

export function getFinancialsStrict(symbol: string, statementType: StatementType): Promise<LineItemOut[] | null> {
  return getJsonOrThrow<LineItemOut[]>(`/companies/${encodeURIComponent(symbol)}/financials/${statementType}`, 3600 * 6);
}

export function getFinancials(symbol: string, statementType: StatementType): Promise<LineItemOut[] | null> {
  return getFinancialsStrict(symbol, statementType).catch(() => null);
}

export const getPrices = cache((symbol: string, period: PricePeriod): Promise<PricePointOut[] | null> =>
  getJson<PricePointOut[]>(`/companies/${encodeURIComponent(symbol)}/prices?period=${period}`, 900)
);

export function getPricesStrict(symbol: string, period: PricePeriod): Promise<PricePointOut[] | null> {
  return getJsonOrThrow<PricePointOut[]>(`/companies/${encodeURIComponent(symbol)}/prices?period=${period}`, 900);
}

export async function getIndicesStrict(): Promise<IndexQuoteOut[] | null> {
  const body = await getJsonOrThrow<unknown>('/indices', 300);
  if (body === null) return null;
  const rows = readRows<IndexQuoteOut>(body, indexRow);
  if (rows === null) throw new DataServiceUnavailableError('/indices');
  return rows;
}

export const getIndices = cache((): Promise<IndexQuoteOut[] | null> => getIndicesStrict().catch(() => null));

export interface QuoteOut {
  symbol: string;
  price: string | null;
  prev_close: string | null;
  change_pct: string | null;
  week52_high: string | null;
  week52_low: string | null;
  /** When the price was last updated at source; null when the source did not say (#1052, #1053). */
  as_of: string | null;
  source_tier: string;
}

/** The fundamentals-api's own quote endpoint (BSE only, ADR 0126) —
 * `cache: 'no-store'` since the whole point is a fresh price each call; the
 * Python service already holds its own short in-process cache so this
 * doesn't hammer the upstream. Returns null (never a fabricated price) on
 * failure. Kept as a private fallback behind yahoo-finance2 in getQuotes(). */
async function fetchFundamentalsApiQuotes(symbols: string[]): Promise<QuoteOut[] | null> {
  if (symbols.length === 0) return [];
  try {
    const response = await fetch(
      `${BASE_URL}/quote?symbols=${encodeURIComponent(symbols.join(','))}`,
      { cache: 'no-store', signal: AbortSignal.timeout(DATA_SERVICE_TIMEOUT_MS) }
    );
    if (!response.ok) return null;
    return readRows<QuoteOut>(await response.json(), quoteRow);
  } catch {
    return null;
  }
}

/** Batched live "price right now" quote — used by the dashboard/portfolio UI
 * and the alerts engine (ADR 0014) alike. yahoo-finance2 is tried first
 * (ADR 0024); the fundamentals-api's own BSE quote is the fallback
 * for whatever symbols it couldn't resolve. Never a fabricated price: a
 * symbol both sources come up short on is simply absent from the result. */
export async function getQuotes(symbols: string[]): Promise<QuoteOut[]> {
  return (await getQuotesWithStatus(symbols)).quotes;
}

/** `getQuotes`, saying whether the fallback failed: then an absent symbol could not be checked, which is not the same as unknown. */
export async function getQuotesWithStatus(symbols: string[]): Promise<{ quotes: QuoteOut[]; fallbackFailed: boolean }> {
  const wanted = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  if (wanted.length === 0) return { quotes: [], fallbackFailed: false };

  const fromYahoo = await fetchYahooQuotes(wanted);
  const missing = wanted.filter((s) => !fromYahoo.has(s));

  const fromFundamentalsApi = missing.length ? await fetchFundamentalsApiQuotes(missing) : [];
  const bySymbol = new Map((fromFundamentalsApi ?? []).map((q) => [q.symbol.toUpperCase(), q]));

  const result: QuoteOut[] = [];
  for (const symbol of wanted) {
    const quote = fromYahoo.get(symbol) ?? bySymbol.get(symbol);
    if (quote) result.push(quote);
  }
  return { quotes: result, fallbackFailed: fromFundamentalsApi === null };
}

export interface SearchResultOut {
  type: 'company' | 'index';
  symbol: string;
  name: string;
  sector?: string | null;
  series?: string | null;
  is_sme?: boolean;
}

/** The longest query the data service accepts (`app/api/routes/search.py`); a longer one is answered 422, which is not an outage. */
const MAX_SEARCH_QUERY = 64;

/** Throws `DataServiceUnavailableError` when the service cannot be asked, so an empty list always means "no match" (#907). */
export async function searchSymbolsStrict(query: string): Promise<SearchResultOut[]> {
  // No caching: search results must reflect the live query string.
  const path = `/search?q=${encodeURIComponent(Array.from(query).slice(0, MAX_SEARCH_QUERY).join(''))}`;
  try {
    const response = await fetch(`${BASE_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(DATA_SERVICE_TIMEOUT_MS) });
    if (response.ok) return (await response.json()) as SearchResultOut[];
  } catch {
    /* reported below */
  }
  throw new DataServiceUnavailableError(path);
}
