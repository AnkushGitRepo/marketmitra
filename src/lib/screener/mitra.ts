// Shared by Mitra's `run_screener` (data) and `open_screener` (navigation +
// data) tools (ADR 0034): runs a screen and shapes the result for a language
// model — compact rows, the true match count, and an honest coverage note —
// plus the deep link that opens the same screen on /screener.

import { getScreenerStats, runScreenerPage } from '@/lib/dashboard/screener';
import {
  buildScreenerQuery,
  invertedRangeMessage,
  type RangeFieldKey,
  type ScreenerFilters,
  type ScreenerResultRow,
} from '@/lib/dashboard/screenerSchema';
import { hasNegativeNetWorth } from '@/lib/research/portfolio/analysis';

export const MODEL_RESULT_LIMIT = 20;

/** Fields that only exist for companies whose Screener.in fundamentals have
 * been scraped — filtering/sorting on them silently narrows the universe. */
const FUNDAMENTAL_FIELDS: readonly RangeFieldKey[] = [
  'roe',
  'roce',
  'debt_to_equity',
  'sales_growth_3y_cagr',
  'profit_growth_3y_cagr',
];

export function usesFundamentals(filters: ScreenerFilters): boolean {
  if (filters.sector || filters.industry) return true;
  if (filters.sort_by && FUNDAMENTAL_FIELDS.includes(filters.sort_by)) return true;
  return FUNDAMENTAL_FIELDS.some(
    (f) => filters[`${f}_min`] !== undefined || filters[`${f}_max`] !== undefined,
  );
}

/** `/screener?...` showing exactly these filters. Paging is dropped
 * (the page starts at 1); an empty filter set still carries a sort so the page
 * shows the whole market instead of its default preset. */
export function screenerUrl(filters: ScreenerFilters): string {
  const { limit: _limit, offset: _offset, ...rest } = filters;
  void _limit;
  void _offset;
  const query = buildScreenerQuery(Object.keys(rest).length > 0 ? rest : { sort_by: 'market_cap' });
  return `/screener?${query}`;
}

export interface CompactScreenRow {
  symbol: string;
  name: string;
  /** `sme` for a company on the NSE SME platform (small, thinly traded). */
  board: 'mainboard' | 'sme';
  sector: string | null;
  market_cap_cr: number | null;
  price: number | null;
  pe: number | null;
  pb: number | null;
  roe_pct: number | null;
  roce_pct: number | null;
  dividend_yield_pct: number | null;
  debt_to_equity: number | null;
  /** Present when net worth is negative, which is why `debt_to_equity` is null. */
  debt_to_equity_note?: string;
  sales_growth_3y_cagr_pct: number | null;
  profit_growth_3y_cagr_pct: number | null;
}

/** A ratio over negative equity reads as little debt to a model, so it is withheld with the reason. */
function debtFigures(row: ScreenerResultRow): Pick<CompactScreenRow, 'debt_to_equity' | 'debt_to_equity_note'> {
  return hasNegativeNetWorth({ fundamentals: row })
    ? { debt_to_equity: null, debt_to_equity_note: 'Net worth is negative, so debt to equity has no meaning.' }
    : { debt_to_equity: row.debt_to_equity };
}

function compact(row: ScreenerResultRow): CompactScreenRow {
  return {
    symbol: row.symbol,
    name: row.name,
    board: row.is_sme ? 'sme' : 'mainboard',
    sector: row.sector,
    market_cap_cr: row.market_cap === null ? null : Math.round(row.market_cap),
    price: row.current_price,
    pe: row.pe,
    pb: row.pb,
    roe_pct: row.roe,
    roce_pct: row.roce,
    dividend_yield_pct: row.dividend_yield,
    ...debtFigures(row),
    sales_growth_3y_cagr_pct: row.sales_growth_3y_cagr,
    profit_growth_3y_cagr_pct: row.profit_growth_3y_cagr,
  };
}

export interface ScreenForModel {
  /** All companies matching, not just those returned. */
  count: number;
  results: CompactScreenRow[];
  truncated: boolean;
  appliedFilters: ScreenerFilters;
  /** Present when the screen uses scraped-fundamentals fields. */
  coverage?: { companiesWithFundamentals: number; universe: number; note: string };
  /** Set when nothing matched, to steer the next attempt. */
  hint?: string;
  /** True when the data service could not answer, so `count: 0` means "unknown", not "no matches". */
  unavailable?: true;
  /** True when no company could match the filters (a minimum above its maximum); nothing was searched. */
  invalid?: true;
}

export async function screenForModel(
  filters: ScreenerFilters,
  limit: number = MODEL_RESULT_LIMIT,
): Promise<ScreenForModel> {
  const { limit: asked, offset = 0, ...applied } = filters;
  const inverted = invertedRangeMessage(applied);
  if (inverted) {
    return { count: 0, results: [], truncated: false, appliedFilters: applied, invalid: true, hint: `${inverted}. Fix the bounds and try again.` };
  }
  const [page, stats] = await Promise.all([
    // A caller may ask for fewer rows than the cap, never more.
    runScreenerPage({ ...applied, limit: Math.min(asked ?? limit, limit), offset }),
    usesFundamentals(applied) ? getScreenerStats(applied.board ?? 'mainboard') : Promise.resolve(null),
  ]);
  const out: ScreenForModel = {
    count: page.total,
    results: page.rows.map(compact),
    truncated: page.total > offset + page.rows.length,
    appliedFilters: applied,
  };
  if (page.unavailable) {
    out.unavailable = true;
    out.hint =
      'The screener data did not answer, so you cannot say whether anything matches. Tell the user it is not available right now and to try again shortly. Do not loosen the filters or guess.';
  } else if (page.total === 0) {
    out.hint =
      applied.sector || applied.industry
        ? 'No matches. If you guessed the sector/industry name, check the exact names with get_screener_options; otherwise loosen the least important bound.'
        : 'No matches. Loosen the least important bound.';
  }
  if (stats) {
    out.coverage = {
      companiesWithFundamentals: stats.with_fundamentals,
      universe: stats.universe,
      note:
        stats.with_fundamentals < stats.universe
          ? 'ROE/ROCE/debt/growth/sector filters only match companies whose fundamentals have been scraped so far, so some qualifying companies may be missing.'
          : 'Fundamentals are available for the whole universe.',
    };
  }
  return out;
}
