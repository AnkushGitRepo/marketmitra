// Screener.in-style "everything about this ticker" aggregation (ADR 0024),
// shared by the MCP `get_company_fundamentals` tool (src/lib/mcp/tools.ts)
// and the public REST endpoint GET /api/stock/{ticker}
// (src/app/api/stock/[ticker]/route.ts) — one function, two callers, so the
// two stay in lockstep rather than duplicating this Promise.all in spirit.

import { DataServiceUnavailableError } from './dataServiceError';
import {
  getCompanyStrict,
  getDocumentsStrict,
  getFinancialsStrict,
  getPeersStrict,
  getQuotesWithStatus,
  getRatiosStrict,
  getShareholdingStrict,
  type CompanyOut,
  type DocumentOut,
  type LineItemOut,
  type PeerOut,
  type QuoteOut,
  type RatioOut,
  type ShareholdingOut,
} from './fundamentalsApi';

export const STOCK_AGGREGATE_SECTIONS = [
  'company',
  'quote',
  'ratios',
  'shareholding',
  'peers',
  'documents',
  'financials',
] as const;

export type StockAggregateSection = (typeof STOCK_AGGREGATE_SECTIONS)[number];

export interface StockAggregateFound {
  symbol: string;
  found: true;
  company?: CompanyOut;
  quote?: QuoteOut | null;
  ratios?: RatioOut[];
  shareholding?: ShareholdingOut[];
  peers?: PeerOut[];
  documents?: DocumentOut[];
  financials?: {
    profit_and_loss: LineItemOut[];
    balance_sheet: LineItemOut[];
    cash_flow: LineItemOut[];
  };
  /** Sections that could not be read: they are left out, which is not the same as there being no data (#726). */
  unavailable?: StockAggregateSection[];
}

export interface StockAggregateNotFound {
  symbol: string;
  found: false;
  message: string;
}

export type StockAggregateResult = StockAggregateFound | StockAggregateNotFound;

/** `undefined` when the data service did not answer; any other failure is a bug and still throws. */
async function orUnavailable<T>(load: Promise<T>): Promise<T | undefined> {
  return load.catch((error: unknown) => {
    if (error instanceof DataServiceUnavailableError) return undefined;
    throw error;
  });
}

/** The live quote, null when there is none to give, `undefined` when it could not be checked. */
async function readQuote(symbol: string): Promise<QuoteOut | null | undefined> {
  const { quotes, fallbackFailed } = await getQuotesWithStatus([symbol]);
  return quotes[0] ?? (fallbackFailed ? undefined : null);
}

async function readList<T>(load: Promise<T[] | null>): Promise<T[] | undefined> {
  return orUnavailable(load.then((rows) => rows ?? []));
}

async function readFinancials(symbol: string): Promise<StockAggregateFound['financials']> {
  const [profit_and_loss, balance_sheet, cash_flow] = await Promise.all([
    readList(getFinancialsStrict(symbol, 'profit_and_loss')),
    readList(getFinancialsStrict(symbol, 'balance_sheet')),
    readList(getFinancialsStrict(symbol, 'cash_flow')),
  ]);
  return profit_and_loss && balance_sheet && cash_flow ? { profit_and_loss, balance_sheet, cash_flow } : undefined;
}

/** Throws `DataServiceUnavailableError` when the company itself cannot be asked for, so `found: false` always means unknown. */
export async function getStockAggregate(
  symbol: string,
  sections?: StockAggregateSection[]
): Promise<StockAggregateResult> {
  const want = (s: StockAggregateSection) => !sections || sections.includes(s);
  const company = await getCompanyStrict(symbol);
  if (!company) {
    return {
      symbol: symbol.toUpperCase(),
      found: false,
      message:
        'No data for that symbol: it may not be a symbol the fundamentals service recognises. Try search_symbols/GET /api/search first.',
    };
  }

  const [quote, ratios, shareholding, peers, documents, financials] = await Promise.all([
    want('quote') ? readQuote(symbol) : undefined,
    want('ratios') ? readList(getRatiosStrict(symbol)) : undefined,
    want('shareholding') ? readList(getShareholdingStrict(symbol)) : undefined,
    want('peers') ? readList(getPeersStrict(symbol)) : undefined,
    want('documents') ? readList(getDocumentsStrict(symbol)) : undefined,
    want('financials') ? readFinancials(symbol) : undefined,
  ]);

  const read = { quote, ratios, shareholding, peers, documents, financials };
  const unavailable = (Object.keys(read) as Array<keyof typeof read>).filter((key) => want(key) && read[key] === undefined);

  return {
    symbol: company.symbol,
    found: true,
    company: want('company') ? company : undefined,
    ...read,
    ...(unavailable.length ? { unavailable } : {}),
  };
}
