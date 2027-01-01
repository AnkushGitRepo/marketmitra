// Side-by-side fund comparison: which funds are picked, the comparison rows, and which fund
// wins each row. Pure, so it tests without a browser. A tie or a missing figure never wins.

import { formatNumber, formatPercent, returnTone, type Tone } from './format';
import { parseSchemeCode, type FundSummary } from './types';

export const MAX_COMPARE = 3;

export interface CompareItem {
  readonly scheme_code: number;
  readonly name: string;
}

export interface ToggleResult {
  readonly selected: readonly CompareItem[];
  /** True when a fund could not be added because the selection is full. */
  readonly blocked: boolean;
}

export function toggleSelection(selected: readonly CompareItem[], item: CompareItem): ToggleResult {
  if (selected.some((s) => s.scheme_code === item.scheme_code)) {
    return { selected: selected.filter((s) => s.scheme_code !== item.scheme_code), blocked: false };
  }
  if (selected.length >= MAX_COMPARE) return { selected, blocked: true };
  return { selected: [...selected, item], blocked: false };
}

/** The distinct valid scheme codes in `?codes=1,2,3`, in order; anything else is dropped. */
function distinctCodes(raw: string | null): number[] {
  if (!raw) return [];
  const codes = raw.split(',').flatMap((part) => parseSchemeCode(part.trim()) ?? []);
  return [...new Set(codes)];
}

/** The codes a comparison shows: the first three of them. */
export function parseCompareCodes(raw: string | null): number[] {
  return distinctCodes(raw).slice(0, MAX_COMPARE);
}

/** True when the list names more funds than one comparison holds. */
export function hasExtraCompareCodes(raw: string | null): boolean {
  return distinctCodes(raw).length > MAX_COMPARE;
}

export function compareHref(codes: readonly number[]): string {
  return `/funds/compare?codes=${codes.join(',')}`;
}

/** A saved selection from storage; untrusted, so anything that is not exactly the shape is ignored. */
export function parseStoredSelection(raw: string | null): CompareItem[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: CompareItem[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) return [];
    const { scheme_code, name } = entry as { scheme_code?: unknown; name?: unknown };
    if (typeof scheme_code !== 'number' || parseSchemeCode(String(scheme_code)) === null || typeof name !== 'string') return [];
    if (!out.some((s) => s.scheme_code === scheme_code)) out.push({ scheme_code, name });
    if (out.length === MAX_COMPARE) break;
  }
  return out;
}

export type CompareGroupId = 'returns' | 'risk' | 'cost';

/** The comparison table reads in three blocks; the fit row at the bottom of the last one is added by the page. */
export const COMPARE_GROUPS: readonly { readonly id: CompareGroupId; readonly title: string }[] = [
  { id: 'returns', title: 'Returns & SIP' },
  { id: 'risk', title: 'Risk-adjusted efficiency' },
  { id: 'cost', title: 'Cost & portfolio fit' },
];

/** The measures that decide a risk-and-cost trade-off, as opposed to a raw return. */
export const RISK_COST_KEYS = ['sharpe_3y', 'sortino_3y', 'std_dev_3y', 'max_drawdown_3y', 'expense_ratio'] as const;

export interface CompareRow {
  readonly key: string;
  readonly group: CompareGroupId;
  readonly label: string;
  /** Which end of the range wins. */
  readonly better: 'higher' | 'lower';
  readonly read: (fund: FundSummary) => number | null;
  readonly render: (fund: FundSummary) => { text: string; tone: Tone };
}

const percentRow = (key: string, group: CompareGroupId, label: string, read: (f: FundSummary) => number | null): CompareRow => ({
  key, group, label, better: 'higher', read,
  render: (f) => ({ text: formatPercent(read(f)), tone: returnTone(read(f)) }),
});

export const COMPARE_ROWS: readonly CompareRow[] = [
  percentRow('ret_1y', 'returns', '1 year return', (f) => f.ret_1y),
  percentRow('ret_3y', 'returns', '3 year return (p.a.)', (f) => f.ret_3y),
  percentRow('ret_5y', 'returns', '5 year return (p.a.)', (f) => f.ret_5y),
  percentRow('sip_xirr_3y', 'returns', '3 year SIP return', (f) => f.sip_xirr_3y),
  percentRow('sip_xirr_5y', 'returns', '5 year SIP return', (f) => f.sip_xirr_5y),
  {
    key: 'sharpe_3y', group: 'risk', label: 'Sharpe ratio', better: 'higher', read: (f) => f.sharpe_3y,
    render: (f) => ({ text: formatNumber(f.sharpe_3y), tone: 'flat' }),
  },
  {
    key: 'sortino_3y', group: 'risk', label: 'Sortino ratio', better: 'higher', read: (f) => f.sortino_3y,
    render: (f) => ({ text: formatNumber(f.sortino_3y), tone: 'flat' }),
  },
  {
    key: 'std_dev_3y', group: 'risk', label: 'Volatility', better: 'lower', read: (f) => f.std_dev_3y,
    render: (f) => ({ text: f.std_dev_3y === null ? formatNumber(null) : `${formatNumber(f.std_dev_3y, 1)}%`, tone: 'flat' }),
  },
  // Drawdowns are negative, so the shallowest fall is the highest number.
  percentRow('max_drawdown_3y', 'risk', 'Worst 3 year fall', (f) => f.max_drawdown_3y),
  {
    key: 'expense_ratio', group: 'cost', label: 'Expense ratio', better: 'lower', read: (f) => f.expense_ratio,
    render: (f) => ({ text: f.expense_ratio === null ? formatNumber(null) : `${formatNumber(f.expense_ratio)}%`, tone: 'flat' }),
  },
];

type ComparableFund = FundSummary & { readonly is_active?: boolean };

/** True when funds span different categories or sub-categories (e.g. ELSS vs Mid Cap, or Equity vs Debt, #690). */
export function hasMixedCategories(funds: readonly FundSummary[]): boolean {
  const groups = new Set(funds.map((f) => `${f.category}\0${f.sub_category ?? ''}`));
  return groups.size > 1;
}

/** Plain caution message when comparing mixed categories or dormant funds, or null when clean (#690). */
export function compareCaution(funds: readonly ComparableFund[]): string | null {
  const mixed = hasMixedCategories(funds);
  const dormant = funds.some((f) => f.is_active === false);
  if (mixed && dormant) {
    return 'These funds span different categories and include an inactive scheme, so row winners are not marked.';
  }
  if (mixed) {
    return 'These funds span different categories, so row winners are not marked.';
  }
  if (dormant) {
    return 'Includes an inactive scheme whose last NAV is frozen; inactive schemes are excluded from row winners.';
  }
  return null;
}

/** The scheme code that wins `row`, or null when fewer than two active funds have a figure or the best is tied. */
export function bestFor(row: CompareRow, funds: readonly ComparableFund[]): number | null {
  const eligible = funds.filter((f) => f.is_active !== false);
  const known = eligible.flatMap((f) => {
    const value = row.read(f);
    return value !== null && Number.isFinite(value) ? [{ code: f.scheme_code, value }] : [];
  });
  if (known.length < 2) return null;
  const best = known.reduce((a, b) => ((row.better === 'higher' ? b.value > a.value : b.value < a.value) ? b : a));
  const leaders = known.filter((k) => k.value === best.value);
  return leaders.length === 1 ? best.code : null;
}

/** The winner of every row, keyed by row key: the shape the compare endpoint returns. */
export function bestByRow(funds: readonly ComparableFund[]): Record<string, number | null> {
  if (hasMixedCategories(funds)) {
    return Object.fromEntries(COMPARE_ROWS.map((row) => [row.key, null]));
  }
  return Object.fromEntries(COMPARE_ROWS.map((row) => [row.key, bestFor(row, funds)]));
}
