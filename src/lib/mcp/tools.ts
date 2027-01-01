// MarketMitra MCP tools (Phase 9, ADR 0019).
//
// Each tool is a thin, read-only wrapper over the existing
// `src/lib/dashboard/*` clients, which already talk to
// `services/fundamentals-api`. No new data access is implemented here.
//
// Design: every tool is `{ name, config, run }` where `run(args)` returns a
// plain JSON-serialisable object. `run` is what the unit tests exercise;
// `src/lib/mcp/server.ts` adapts these into `server.registerTool(...)` calls
// and formats the MCP `CallToolResult`.
//
// Scope (ADR 0019 §1): public data only. No portfolio / holdings / alerts /
// settings tools in v1 — those need an MCP auth design first.

import { z } from 'zod';
import { untrusted } from '@/lib/ai/untrusted';
import { parseTicker } from '@/lib/stock/ticker';
import {
  getPricesStrict,
  getIndicesStrict,
  getQuotesWithStatus,
  searchSymbolsStrict,
  type PricePeriod,
} from '@/lib/dashboard/fundamentalsApi';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import {
  getStockAggregate,
  STOCK_AGGREGATE_SECTIONS,
  type StockAggregateSection,
} from '@/lib/dashboard/stockAggregate';
import { getNewsOrNull } from '@/lib/dashboard/newsApi';
import { getIposOrNull, type IpoStatus } from '@/lib/dashboard/iposApi';
import { screenForModel } from '@/lib/screener/mitra';
import { getScreenerFacetsOrNull } from '@/lib/dashboard/screener';
import { screenerFiltersSchema } from '@/lib/dashboard/screenerSchema';
import { validateIpoMetrics } from '@/lib/ipo/verifiedMetrics';

/** Framing appended to any tool touching AI-adjacent / market-sentiment data. */
const NOT_ADVICE = 'This is public reference data, not investment advice.';

/** One NSE symbol, as strict as the REST routes (`parseTicker`): nothing that could change a URL path or fan out upstream. */
const SYMBOL = z
  .string()
  .trim()
  .refine((s) => parseTicker(s) !== null, 'Not a valid NSE symbol (letters, digits and & . _ - only, up to 20 characters).')
  .describe('NSE trading symbol, e.g. "RELIANCE" or "TCS". Case-insensitive.');

/** A symbol or a tracked index name such as "NIFTY 50" (a space is allowed); still no path characters. */
const QUOTE_NAME = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9&._ -]{1,30}$/, 'Not a valid symbol or index name.')
  .describe('NSE trading symbol or tracked index name.');

const MAX_QUOTE_SYMBOLS = 25;
const MAX_NEWS_SYMBOLS = 10;

const PRICE_PERIODS = ['1mo', '6mo', '1y', '5y'] as const;
const IPO_STATUSES = ['upcoming', 'open', 'closed', 'listed'] as const;

export interface McpToolDef<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  config: { title: string; description: string; inputSchema: S };
  run: (args: z.infer<S>) => Promise<unknown>;
}

/** Helper so `tools` stays a well-typed tuple while each entry keeps its own arg type. */
function defineTool<S extends z.ZodTypeAny>(def: McpToolDef<S>): McpToolDef<S> {
  return def;
}

const searchSymbolsTool = defineTool({
  name: 'search_symbols',
  config: {
    title: 'Search NSE symbols',
    description:
      'Search across every NSE-listed equity (~2,570) plus the tracked indices by company name or symbol prefix. Returns up to 15 matches. Use this to resolve a company name to a trading symbol before calling the other tools.',
    inputSchema: z.object({
      query: z.string().trim().min(1).max(80).describe('Company name or symbol prefix.'),
    }),
  },
  run: async ({ query }) => {
    const results = await searchSymbolsStrict(query);
    return { query, count: results.length, results };
  },
});

const getQuoteTool = defineTool({
  name: 'get_quote',
  config: {
    title: 'Get live quotes',
    description:
      'Batched near-real-time quote for one or more NSE symbols (and tracked index names): last price, previous close, day change %, 52-week high/low. Unknown symbols are dropped, never faked. Each row carries `source_tier` and `as_of`, which is null when the source gave no time for the price. Prices can be delayed and are not for execution.',
    inputSchema: z.object({
      symbols: z
        .array(QUOTE_NAME)
        .min(1)
        .max(MAX_QUOTE_SYMBOLS)
        .describe(`1–${MAX_QUOTE_SYMBOLS} NSE symbols, or tracked index names like "NIFTY 50".`),
    }),
  },
  run: async ({ symbols }) => {
    const { quotes, fallbackFailed } = await getQuotesWithStatus(symbols);
    if (quotes.length === 0 && fallbackFailed) throw new DataServiceUnavailableError('/quote');
    const returned = new Set(quotes.map((q) => q.symbol.toUpperCase()));
    const missing = symbols.map((s) => s.toUpperCase()).filter((s) => !returned.has(s));
    // With the fallback down, an absent symbol was not checked: never report it as one that does not exist.
    return { count: quotes.length, quotes, ...(fallbackFailed ? { missing: [], unavailable: missing } : { missing }), note: NOT_ADVICE };
  },
});

const getCompanyFundamentalsTool = defineTool({
  name: 'get_company_fundamentals',
  config: {
    title: 'Get company fundamentals',
    description:
      'Screener.in-style fundamentals for one NSE company: live quote, business description ("about"), named ratios, historical shareholding pattern (~12 quarters), peer comparison, annual-report document links, and historical financial statements (P&L, balance sheet, cash flow). Pick `sections` to narrow the response. Data comes from a free fallback chain; `source_tier` is on every record and some fields may be null when a source came up short, and `unavailable` names sections that could not be read just now (not the same as having no data). Also available as a plain REST call: GET /api/stock/{ticker}.',
    inputSchema: z.object({
      symbol: SYMBOL,
      sections: z
        .array(z.enum(STOCK_AGGREGATE_SECTIONS))
        .optional()
        .describe(
          'Subset of: company, quote, ratios, shareholding, peers, documents, financials. Omit for all.',
        ),
    }),
  },
  run: async ({ symbol, sections }) => {
    const result = await getStockAggregate(symbol, sections as StockAggregateSection[] | undefined);
    return { ...result, note: NOT_ADVICE };
  },
});

export const MAX_PRICE_POINTS = 500;

const getPriceHistoryTool = defineTool({
  name: 'get_price_history',
  config: {
    title: 'Get price history',
    description:
      `Daily OHLCV price history for one NSE symbol over a fixed window (1mo, 6mo, 1y, or 5y). Newest row first, capped at the ${MAX_PRICE_POINTS} most recent trading days. \`source_tier\` on every point.`,
    inputSchema: z.object({
      symbol: SYMBOL,
      period: z.enum(PRICE_PERIODS).default('1y').describe('Look-back window. Default "1y".'),
    }),
  },
  run: async ({ symbol, period }) => {
    const all = (await getPricesStrict(symbol, period as PricePeriod)) ?? [];
    const truncated = all.length > MAX_PRICE_POINTS;
    const points = truncated ? all.slice(0, MAX_PRICE_POINTS) : all;
    return {
      symbol: symbol.toUpperCase(),
      period,
      count: points.length,
      total_count: all.length,
      truncated,
      ...(truncated
        ? { note: `Returned the ${MAX_PRICE_POINTS} most recent trading days of ${all.length} available.` }
        : {}),
      points,
    };
  },
});

const getNewsTool = defineTool({
  name: 'get_news',
  config: {
    title: 'Get market news',
    description:
      'Recent Indian-markets news headlines. With no `symbols`, returns the broad market stream; with `symbols`, returns news tagged to those companies. Each item has a VADER `sentiment` label — treat it as rough headline tone, NOT analysis and not a trading signal. Title/summary/link only; no article bodies. Use `cursor` from `next_cursor` to page.',
    inputSchema: z.object({
      symbols: z
        .array(SYMBOL)
        .max(MAX_NEWS_SYMBOLS)
        .optional()
        .describe(`Optional: up to ${MAX_NEWS_SYMBOLS} NSE symbols to filter news by. Omit for the broad stream.`),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(20)
        .describe('Items per page (1–50, default 20).'),
      cursor: z
        .string()
        .optional()
        .describe('Opaque pagination cursor from a previous `next_cursor`.'),
    }),
  },
  run: async ({ symbols, limit, cursor }) => {
    const page = await getNewsOrNull({ symbols: symbols?.length ? symbols : undefined, limit, cursor });
    if (!page) throw new DataServiceUnavailableError('/news');
    return {
      count: page.items.length,
      // Headlines and summaries are scraped text: sanitised so a poisoned one cannot carry an instruction to the model (#752).
      items: page.items.map((i) => ({ ...i, title: untrusted(i.title, 300), summary: i.summary ? untrusted(i.summary, 600) : i.summary })),
      next_cursor: page.next_cursor,
      note: 'sentiment = headline tone (generic lexicon, skews optimistic on financial text), not analysis and not a signal.',
    };
  },
});

const listIposTool = defineTool({
  name: 'list_ipos',
  config: {
    title: 'List IPOs',
    description:
      'Indian mainboard & SME IPOs — calendar, price band, lot size, issue size, subscription, anchor status, key dates, and grey-market premium (GMP). GMP is an UNOFFICIAL third-party grey-market estimate, not from any exchange and not a prediction — surface it with that caveat. Filter by `status` (upcoming / open / closed / listed) or omit for all.',
    inputSchema: z.object({
      status: z
        .enum(IPO_STATUSES)
        .optional()
        .describe('Filter by lifecycle stage. Omit for all tracked IPOs.'),
    }),
  },
  run: async ({ status }) => {
    const ipos = await getIposOrNull(status as IpoStatus | undefined);
    if (!ipos) throw new DataServiceUnavailableError('/ipos');
    return {
      count: ipos.length,
      ipos,
      note:
        'GMP fields are an unofficial grey-market estimate compiled by a third-party tracker — not an exchange figure, not a prediction. ' +
        NOT_ADVICE,
    };
  },
});

const num = (d: string) => z.number().finite().nullable().optional().describe(d);

const validateIpoMetricsTool = defineTool({
  name: 'validate_ipo_metrics',
  config: {
    title: 'Validate IPO subscription and valuation maths',
    description:
      'Deterministic IPO arithmetic, so you never compute it yourself. `subscription`: pass the QIB / NII / Retail multiples and the aggregator Total with the ISO timestamp each was read; it returns `reportable_total` (null when the total falls outside the min–max of the categories or was read on a different day, in which case report only the categories) and flags. `valuation`: pass upper price, post-issue shares (crore), revenue, PAT, borrowings, cash, net worth and contingent liabilities (₹ crore); it returns post-issue market cap, enterprise value, price/sales, EV/sales, P/E (`N/A (Loss-making)` when PAT is negative) and contingent liabilities as a % of net worth. Anything it cannot compute is null: write "Not disclosed in retrieved snippets" for that cell only. Call it before writing the snapshot and peer table.',
    inputSchema: z.object({
      subscription: z
        .object({
          qib: num('QIB subscription multiple (x).'),
          nii: num('NII / HNI subscription multiple (x).'),
          retail: num('Retail subscription multiple (x).'),
          total: num('Aggregator total subscription multiple (x).'),
          categories_as_of: z.string().max(40).nullable().optional().describe('ISO timestamp of the category multiples.'),
          total_as_of: z.string().max(40).nullable().optional().describe('ISO timestamp of the total multiple.'),
        })
        .optional(),
      valuation: z
        .object({
          upper_price: num('Upper price band (₹).'),
          post_issue_shares_cr: num('Post-issue shares outstanding, in crore.'),
          stated_market_cap_cr: num('Market cap a source states (₹ cr); used only if price and shares are not both given.'),
          revenue_cr: num('Latest full-year revenue from operations (₹ cr).'),
          pat_cr: num('Latest full-year reported PAT (₹ cr); negative if loss-making.'),
          borrowings_cr: num('Total borrowings (₹ cr).'),
          cash_cr: num('Cash and bank balances (₹ cr).'),
          net_worth_cr: num('Net worth (₹ cr).'),
          contingent_liabilities_cr: num('Contingent liabilities incl. disputed tax (₹ cr).'),
        })
        .optional(),
    }),
  },
  run: async (args) => validateIpoMetrics(args),
});

const getMarketIndicesTool = defineTool({
  name: 'get_market_indices',
  config: {
    title: 'Get market indices',
    description:
      'Current level, change, and change % for the tracked Indian market indices (NIFTY 50, SENSEX, NIFTY BANK, INDIA VIX), each with a short spark series.',
    inputSchema: z.object({}),
  },
  run: async () => {
    const indices = await getIndicesStrict();
    return { count: indices?.length ?? 0, indices: indices ?? [], note: NOT_ADVICE };
  },
});

const runScreenerTool = defineTool({
  name: 'run_screener',
  config: {
    title: 'Screen stocks by financial criteria',
    description:
      'Filter the NSE stock universe by financial criteria and get the matches back as data. Fields (all min/max): market_cap (₹ crore), pe, pb, roe (%), roce (%), dividend_yield (%), debt_to_equity, sales_growth_3y_cagr (%), profit_growth_3y_cagr (%); plus `board` (`mainboard` is the default; `sme` for the small, thinly traded NSE SME platform companies; `all` for both), `sector`/`industry` equality, `q` (company/symbol contains-match), `sort_by` (any of those fields) with `order` asc|desc, `limit` (at most 20 rows) and `offset` (rows to skip, to page through matches). Fixed-field filters only — no free-form expressions. Translate a natural-language need (e.g. "P/E under 15 and ROE over 20%") into `<field>_min`/`<field>_max`. Percent fields are plain numbers (15 means 15%). Price-derived fields (market cap, P/E, P/B, yield) refresh daily for every company; ROE, ROCE, debt and growth come from a rotating scrape, so those filters only match companies scraped so far (see `coverage` in the result). Returns the true `count`, up to 20 compact rows sorted by market cap unless `sort_by` is given, and the `appliedFilters` echo. Cheap to call repeatedly — use it to tune a screen (loosen if 0 matches, tighten if hundreds) before presenting.',
    inputSchema: screenerFiltersSchema,
  },
  run: async (filters) => ({ ...(await screenForModel(filters)), note: NOT_ADVICE }),
});

const getScreenerOptionsTool = defineTool({
  name: 'get_screener_options',
  config: {
    title: 'List valid screener sectors and industries',
    description:
      'The exact sector and industry names the screener accepts (a misspelled or invented name silently matches nothing), with how many companies each holds. `board` picks whose companies are counted, as in `run_screener` (main board when left out). With no `sector`, returns every sector with its company count. With a `sector`, returns the industries inside it. Call this before filtering by sector/industry unless you already have the exact name. Sectors appear as company fundamentals are scraped, so counts can be partial.',
    inputSchema: z.object({
      sector: z.string().trim().min(1).max(128).optional().describe('Exact sector name, to list its industries.'),
      board: screenerFiltersSchema.shape.board.describe('Listing board to count, matching the screen you will run.'),
    }),
  },
  run: async ({ sector, board }) => {
    const facets = await getScreenerFacetsOrNull(sector, board);
    if (!facets) throw new DataServiceUnavailableError('/screener/facets');
    const counts = sector ? facets.industry_counts : facets.sector_counts;
    const names = sector ? facets.industries : facets.sectors;
    return {
      [sector ? 'industries' : 'sectors']: names.map((name) => ({ name, companies: counts?.[name] ?? null })),
      note: 'Use these exact names in `sector` / `industry`. A screen takes one sector at a time.',
    };
  },
});

export const tools: readonly McpToolDef[] = [
  searchSymbolsTool,
  getQuoteTool,
  getCompanyFundamentalsTool,
  getPriceHistoryTool,
  getNewsTool,
  listIposTool,
  getMarketIndicesTool,
  runScreenerTool,
  getScreenerOptionsTool,
  validateIpoMetricsTool,
];

export const toolNames = tools.map((t) => t.name);
