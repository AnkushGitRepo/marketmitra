// The Screener feature's shared filter contract (ADR 0025) — the single
// explicit schema both the Screener page's filter panel and Mitra's
// run_screener tool consume, so Mitra can never express a filter the UI
// itself can't represent. v1 is fixed-field min/max + sector-equality only
// — no custom query/expression builder (a deliberate later-phase boundary,
// see the ADR).
//
// RANGE_FIELD_DEFS is the single source of truth for every numeric filter:
// the UI's field list and the zod schema's `<key>_min`/`<key>_max` shape
// are both derived from this one array (via a mapped type keyed off its
// literal `key`s), so there's no second place to keep in sync by hand.

import { z } from 'zod';

const RANGE_FIELD_DEFS = [
  { key: 'market_cap', label: 'Market cap', unit: '₹ Cr' },
  { key: 'pe', label: 'P/E ratio' },
  { key: 'pb', label: 'P/B ratio' },
  { key: 'roe', label: 'ROE', unit: '%' },
  { key: 'roce', label: 'ROCE', unit: '%' },
  { key: 'dividend_yield', label: 'Dividend yield', unit: '%' },
  { key: 'debt_to_equity', label: 'Debt/Equity' },
  { key: 'sales_growth_3y_cagr', label: 'Sales growth (3y CAGR)', unit: '%' },
  { key: 'profit_growth_3y_cagr', label: 'Profit growth (3y CAGR)', unit: '%' },
] as const satisfies readonly { key: string; label: string; unit?: string }[];

export type RangeFieldKey = (typeof RANGE_FIELD_DEFS)[number]['key'];

export interface ScreenerRangeField {
  key: RangeFieldKey;
  label: string;
  type: 'range';
  unit?: string;
}

export interface ScreenerSelectField {
  key: 'sector';
  label: string;
  type: 'select';
  /** Options aren't hardcoded here — Screener.in's actual sector strings
   * shouldn't be hand-maintained and drift from reality. Resolved at
   * request time from GET /api/screener/facets. */
  optionsSource: 'sectors' | 'industries';
}

export type ScreenerField = ScreenerRangeField | ScreenerSelectField;

export const SCREENER_RANGE_FIELDS: ScreenerRangeField[] = RANGE_FIELD_DEFS.map((f) => ({
  ...f,
  type: 'range' as const,
}));

export const SCREENER_FIELDS: ScreenerField[] = [
  ...SCREENER_RANGE_FIELDS,
  { key: 'sector', label: 'Sector', type: 'select', optionsSource: 'sectors' },
];

// Every percentage-shaped field (ROE, ROCE, Dividend Yield, and the two
// growth CAGRs) is stored and returned as a raw percentage number (14.4
// meaning 14.4%), never a 0-1 fraction — a deliberate consistency decision
// (see the CAGR computation's own comment in scraper.py) so no layer here
// needs to special-case which fields are "already ×100."

type RangeShape = {
  [K in RangeFieldKey as `${K}_min` | `${K}_max`]: z.ZodOptional<z.ZodNumber>;
};

const rangeShape = Object.fromEntries(
  RANGE_FIELD_DEFS.flatMap((f) => [
    [`${f.key}_min`, z.number().optional()],
    [`${f.key}_max`, z.number().optional()],
  ])
) as RangeShape;

const RANGE_FIELD_KEYS = RANGE_FIELD_DEFS.map((f) => f.key) as [RangeFieldKey, ...RangeFieldKey[]];

/** Listing boards (ADR 0066). The API default, with no `board`, is the main board only. */
export const SCREENER_BOARDS = ['mainboard', 'sme', 'all'] as const;
export type ScreenerBoard = (typeof SCREENER_BOARDS)[number];
export const BOARD_LABELS: Record<ScreenerBoard, string> = { all: 'All stocks', mainboard: 'Main board', sme: 'SME' };

/** Longest sector/industry name and search text the data service accepts. */
export const MAX_TEXT_FILTER_LENGTH = 128;
export const MAX_SEARCH_LENGTH = 64;

export const screenerFiltersSchema = z.object({
  ...rangeShape,
  /** Server-side sort column (any range field); omitted = market cap desc. */
  sort_by: z.enum(RANGE_FIELD_KEYS).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  /** Which listing board: `mainboard` (the default), `sme` (NSE SME platform: small, thinly traded companies) or `all`. */
  board: z.enum(SCREENER_BOARDS).optional(),
  sector: z.string().trim().min(1).max(MAX_TEXT_FILTER_LENGTH).optional(),
  industry: z.string().trim().min(1).max(MAX_TEXT_FILTER_LENGTH).optional(),
  /** Company name / symbol contains-match. */
  q: z.string().trim().min(1).max(MAX_SEARCH_LENGTH).optional(),
  limit: z.number().int().min(1).max(500).optional(),
  /** Rows to skip — pagination. */
  offset: z.number().int().min(0).max(100_000).optional(),
});

export type ScreenerFilters = z.infer<typeof screenerFiltersSchema>;

// Result/facet shapes + the query-string builder live here, not in
// screener.ts, specifically so the Screener page's 'use client' component
// can import them without dragging in screener.ts's `getJson` import of
// fundamentalsApi.ts — which (since the live-quote fix) pulls in
// yahoo-finance2, a Node-only package that breaks the client bundle.
// This file has zero I/O and no such dependency, so it's safe for either side.

export interface ScreenerResultRow {
  symbol: string;
  name: string;
  sector: string | null;
  industry: string | null;
  market_cap: number | null;
  current_price: number | null;
  pe: number | null;
  book_value: number | null;
  pb: number | null;
  dividend_yield: number | null;
  roce: number | null;
  roe: number | null;
  face_value: number | null;
  debt_to_equity: number | null;
  sales_growth_3y_cagr: number | null;
  profit_growth_3y_cagr: number | null;
  /** True for a company on the NSE SME platform (absent from older API versions). */
  is_sme?: boolean;
  fetch_status: string;
  source_tier: string;
  fetched_at: string;
  quote_updated_at?: string | null;
  fundamentals_updated_at?: string | null;
}

export interface ScreenerStats {
  universe: number;
  /** Both boards' universe sizes, whatever board the rest of the stats are for. */
  by_board?: { mainboard: number; sme: number };
  with_quotes: number;
  with_fundamentals: number;
  quotes_updated_at: string | null;
  fundamentals_updated_at: string | null;
  /** Companies priced by the latest quote run (absent from older API versions, like the next one). */
  quotes_current?: number;
  fundamentals_oldest_at?: string | null;
}

export interface ScreenerFacets {
  sectors: string[];
  industries: string[];
  /** Companies per sector / industry (absent from older API versions). */
  sector_counts?: Record<string, number>;
  industry_counts?: Record<string, number>;
  /** The data service did not answer, so the empty lists are an outage, not "no options". */
  unavailable?: boolean;
  /** Only the industry list of a chosen sector could not be loaded (set in the browser). */
  industriesUnavailable?: boolean;
}

export const SECTORS_UNAVAILABLE_LABEL = 'Sectors could not load';
export const INDUSTRIES_UNAVAILABLE_LABEL = 'Industries could not load';

// Runtime checks for what fundamentals-api sends back (the shapes above). The app parses every reply with these, so a
// drifted or broken service reads as "not available", never as bad data.
// Unknown keys are kept: the two deploy separately, so the service may be ahead.
const text = z.string().nullable();
const figure = z.number().nullable();

export const screenerResultRowSchema = z.looseObject({
  symbol: z.string().min(1),
  name: z.string(),
  sector: text,
  industry: text,
  market_cap: figure,
  current_price: figure,
  pe: figure,
  book_value: figure,
  pb: figure,
  dividend_yield: figure,
  roce: figure,
  roe: figure,
  face_value: figure,
  debt_to_equity: figure,
  sales_growth_3y_cagr: figure,
  profit_growth_3y_cagr: figure,
  is_sme: z.boolean().optional(),
  fetch_status: z.string(),
  source_tier: z.string(),
  fetched_at: z.string(),
  quote_updated_at: text.optional(),
  fundamentals_updated_at: text.optional(),
}) satisfies z.ZodType<ScreenerResultRow>;

export const screenerStatsSchema = z.looseObject({
  universe: z.number(),
  by_board: z.object({ mainboard: z.number(), sme: z.number() }).optional(),
  with_quotes: z.number(),
  with_fundamentals: z.number(),
  quotes_updated_at: text,
  fundamentals_updated_at: text,
  quotes_current: z.number().optional(),
  fundamentals_oldest_at: text.optional(),
}) satisfies z.ZodType<ScreenerStats>;

export const screenerFacetsSchema = z.looseObject({
  sectors: z.array(z.string()),
  industries: z.array(z.string()),
  sector_counts: z.record(z.string(), z.number()).optional(),
  industry_counts: z.record(z.string(), z.number()).optional(),
}) satisfies z.ZodType<ScreenerFacets>;

export interface ScreenerPage {
  rows: ScreenerResultRow[];
  /** All companies matching the filters, ignoring limit/offset. */
  total: number;
  /** True when the data service could not answer (down, error, bad reply). Absent for a real result, even an empty one. */
  unavailable?: true;
}

/** Why no company could match: a minimum above its maximum. Null when every range is possible. */
export function invertedRangeMessage(filters: ScreenerFilters): string | null {
  for (const { key } of RANGE_FIELD_DEFS) {
    const min = filters[`${key}_min`];
    const max = filters[`${key}_max`];
    if (min !== undefined && max !== undefined && min > max) return `${key}_min cannot be more than ${key}_max`;
  }
  return null;
}

export function buildScreenerQuery(filters: ScreenerFilters): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== '') {
      qs.set(key, String(value));
    }
  }
  return qs.toString();
}
