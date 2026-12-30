// Pure types, Zod schemas, defaults, query serialization, and formatting for
// the precomputed Stock SIP screener & dashboard compounders view (issue #463, ADR 0088).

import { z } from 'zod';

export const SIP_TENURES = ['1Y', '3Y', '5Y', '10Y'] as const;
export type SipTenure = (typeof SIP_TENURES)[number];

export const SIP_MARKET_CAP_TIERS = ['Large', 'Mid', 'Small'] as const;
export type SipMarketCapTier = (typeof SIP_MARKET_CAP_TIERS)[number];

export const SIP_BOARDS = ['mainboard', 'sme', 'all'] as const;
export type SipBoard = (typeof SIP_BOARDS)[number];

export const SIP_SORT_KEYS = [
  'sip_xirr_1y',
  'sip_xirr_3y',
  'sip_xirr_5y',
  'sip_xirr_10y',
  'corpus_1y',
  'corpus_3y',
  'corpus_5y',
  'corpus_10y',
  'max_sip_drawdown_5y',
  'nifty50_sip_alpha_5y',
  'rolling_3y_consistency_pct',
  'market_cap',
  'current_price',
  'avg_daily_volume',
] as const;
export type SipSortKey = (typeof SIP_SORT_KEYS)[number];

export const DEFAULT_SIP_MIN_MARKET_CAP = 1000; // ₹1,000 Cr floor (penny-stock noise filter)
export const DEFAULT_SIP_MIN_AVG_VOLUME = 50000; // >50k shares/day trailing 30d liquidity floor
export const DEFAULT_SIP_LIMIT = 50;
export const MAX_SIP_LIMIT = 500;

export const SEBI_SIP_DISCLAIMER =
  'Past XIRR is computed on split-adjusted historical closes (₹5,000/month whole-share baseline, excluding dividends, brokerage, and taxes) and does not indicate future returns.';

export interface StockSipRow {
  readonly symbol: string;
  readonly company_name: string | null;
  readonly sector: string | null;
  readonly market_cap: number | null;
  readonly market_cap_tier: string | null;
  readonly current_price: number | null;
  readonly avg_daily_volume: number | null;
  readonly sip_xirr_1y: number | null;
  readonly sip_xirr_3y: number | null;
  readonly sip_xirr_5y: number | null;
  readonly sip_xirr_10y: number | null;
  readonly total_invested_5y: number | null;
  readonly corpus_1y: number | null;
  readonly corpus_3y: number | null;
  readonly corpus_5y: number | null;
  readonly corpus_10y: number | null;
  readonly max_sip_drawdown_5y: number | null;
  readonly nifty50_sip_alpha_5y: number | null;
  readonly rolling_3y_consistency_pct: number | null;
  readonly min_single_share_sip: number | null;
  readonly updated_at: string | null;
}

export interface StockSipPage {
  readonly rows: StockSipRow[];
  readonly total: number;
  /** The data service did not answer, so the empty rows do not mean "no matches". */
  readonly unavailable?: boolean;
}

export const stockSipFiltersSchema = z.object({
  tenure: z.enum(SIP_TENURES).optional(),
  sector: z.string().trim().min(1).max(128).optional(),
  market_cap_tier: z.enum(SIP_MARKET_CAP_TIERS).optional(),
  min_market_cap: z.number().finite().min(0).optional(),
  min_avg_volume: z.number().int().min(0).optional(),
  max_price: z.number().finite().positive().optional(),
  search: z.string().trim().min(1).max(80).optional(),
  board: z.enum(SIP_BOARDS).optional(),
  sort_by: z.enum(SIP_SORT_KEYS).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  limit: z.number().int().min(1).max(MAX_SIP_LIMIT).optional(),
  offset: z.number().int().min(0).optional(),
});

export type StockSipFilters = z.infer<typeof stockSipFiltersSchema>;

export function xirrFieldForTenure(tenure: SipTenure): SipSortKey {
  switch (tenure) {
    case '1Y':
      return 'sip_xirr_1y';
    case '3Y':
      return 'sip_xirr_3y';
    case '10Y':
      return 'sip_xirr_10y';
    case '5Y':
    default:
      return 'sip_xirr_5y';
  }
}

export function corpusFieldForTenure(
  tenure: SipTenure,
): 'corpus_1y' | 'corpus_3y' | 'corpus_5y' | 'corpus_10y' {
  switch (tenure) {
    case '1Y':
      return 'corpus_1y';
    case '3Y':
      return 'corpus_3y';
    case '10Y':
      return 'corpus_10y';
    case '5Y':
    default:
      return 'corpus_5y';
  }
}

export function withStockSipDefaults(filters: StockSipFilters): Required<
  Pick<StockSipFilters, 'min_market_cap' | 'min_avg_volume' | 'sort_by' | 'order' | 'limit' | 'offset' | 'board'>
> &
  Omit<StockSipFilters, 'min_market_cap' | 'min_avg_volume' | 'sort_by' | 'order' | 'limit' | 'offset' | 'board'> {
  const tenure = filters.tenure ?? '5Y';
  return {
    ...filters,
    tenure,
    min_market_cap: filters.min_market_cap ?? DEFAULT_SIP_MIN_MARKET_CAP,
    min_avg_volume: filters.min_avg_volume ?? DEFAULT_SIP_MIN_AVG_VOLUME,
    sort_by: filters.sort_by ?? xirrFieldForTenure(tenure),
    order: filters.order ?? 'desc',
    limit: filters.limit ?? DEFAULT_SIP_LIMIT,
    offset: filters.offset ?? 0,
    board: filters.board ?? 'mainboard',
  };
}

export function buildStockSipQuery(filters: StockSipFilters): string {
  const qs = new URLSearchParams();
  if (filters.sector) qs.set('sector', filters.sector);
  if (filters.market_cap_tier) qs.set('market_cap_tier', filters.market_cap_tier);
  if (filters.min_market_cap !== undefined) qs.set('min_market_cap', String(filters.min_market_cap));
  if (filters.min_avg_volume !== undefined) qs.set('min_avg_volume', String(filters.min_avg_volume));
  if (filters.max_price !== undefined) qs.set('max_price', String(filters.max_price));
  if (filters.search) qs.set('search', filters.search);
  if (filters.board) qs.set('board', filters.board);
  if (filters.sort_by) qs.set('sort_by', filters.sort_by);
  if (filters.order) qs.set('order', filters.order);
  if (filters.limit !== undefined) qs.set('limit', String(filters.limit));
  if (filters.offset !== undefined) qs.set('offset', String(filters.offset));
  return qs.toString();
}

export type ParsedStockSipParams =
  | { readonly ok: true; readonly filters: StockSipFilters }
  | { readonly ok: false; readonly message: string };

type ParamSource = Pick<URLSearchParams, 'get'>;

export function parseStockSipParams(params: ParamSource): ParsedStockSipParams {
  const filters: StockSipFilters = {};

  const tenure = params.get('tenure');
  if (tenure) {
    const parsed = stockSipFiltersSchema.shape.tenure.safeParse(tenure.toUpperCase());
    if (!parsed.success) {
      return { ok: false, message: 'tenure must be one of 1Y, 3Y, 5Y, or 10Y' };
    }
    filters.tenure = parsed.data;
  }

  const sector = params.get('sector')?.trim();
  if (sector) filters.sector = sector.slice(0, 128);

  const search = (params.get('search') ?? params.get('q'))?.trim();
  if (search) filters.search = search.slice(0, 80);

  const tier = params.get('market_cap_tier');
  if (tier) {
    const parsed = stockSipFiltersSchema.shape.market_cap_tier.safeParse(tier);
    if (!parsed.success) {
      return { ok: false, message: 'market_cap_tier must be Large, Mid, or Small' };
    }
    filters.market_cap_tier = parsed.data;
  }

  const minMcap = params.get('min_market_cap');
  if (minMcap !== null && minMcap !== '') {
    const num = Number(minMcap);
    if (!Number.isFinite(num) || num < 0) {
      return { ok: false, message: `min_market_cap must be a non-negative number, got "${minMcap}"` };
    }
    filters.min_market_cap = num;
  }

  const minVol = params.get('min_avg_volume');
  if (minVol !== null && minVol !== '') {
    const num = Number(minVol);
    if (!Number.isInteger(num) || num < 0) {
      return { ok: false, message: `min_avg_volume must be a non-negative whole number, got "${minVol}"` };
    }
    filters.min_avg_volume = num;
  }

  const maxPrice = params.get('max_price');
  if (maxPrice !== null && maxPrice !== '') {
    const num = Number(maxPrice);
    if (!Number.isFinite(num) || num <= 0) {
      return { ok: false, message: `max_price must be a positive number, got "${maxPrice}"` };
    }
    filters.max_price = num;
  }

  const board = params.get('board');
  if (board) {
    const parsed = stockSipFiltersSchema.shape.board.safeParse(board);
    if (!parsed.success) {
      return { ok: false, message: 'board must be "mainboard", "sme" or "all"' };
    }
    filters.board = parsed.data;
  }

  const sortBy = params.get('sort_by');
  if (sortBy) {
    const parsed = stockSipFiltersSchema.shape.sort_by.safeParse(sortBy);
    if (!parsed.success) {
      return { ok: false, message: `sort_by is not a valid Stock SIP column: "${sortBy}"` };
    }
    filters.sort_by = parsed.data;
  }

  const order = params.get('order');
  if (order) {
    const parsed = stockSipFiltersSchema.shape.order.safeParse(order);
    if (!parsed.success) {
      return { ok: false, message: 'order must be "asc" or "desc"' };
    }
    filters.order = parsed.data;
  }

  const limitRaw = params.get('limit');
  if (limitRaw !== null && limitRaw !== '') {
    const limit = Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SIP_LIMIT) {
      return { ok: false, message: `limit must be a whole number from 1 to ${MAX_SIP_LIMIT}` };
    }
    filters.limit = limit;
  }

  const offsetRaw = params.get('offset');
  if (offsetRaw !== null && offsetRaw !== '') {
    const offset = Number(offsetRaw);
    if (!Number.isInteger(offset) || offset < 0) {
      return { ok: false, message: 'offset must be a whole number, 0 or more' };
    }
    filters.offset = offset;
  }

  return { ok: true, filters };
}

export function formatCompactInr(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1e7) return `₹${(value / 1e7).toFixed(2)} Cr`;
  if (Math.abs(value) >= 1e5) return `₹${(value / 1e5).toFixed(2)}L`;
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

export function formatSignedPercent(value: number | null, digits = 1): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`;
}
