// Totals for the wizard's holdings list header. Pure, so it tests without a DOM.

import { holdingCost } from '@/lib/portfolio/valuation';

export interface SummaryRow {
  readonly quantity: number;
  readonly avgPrice: number;
}

export function summarizeHoldings(rows: readonly SummaryRow[]): { readonly count: number; readonly invested: number } {
  return { count: rows.length, invested: rows.reduce((sum, r) => sum + holdingCost(r), 0) };
}

/** "13 holdings · ₹52,469 invested" (Indian digit grouping, whole rupees). */
export function formatSummary(rows: readonly SummaryRow[]): string {
  const { count, invested } = summarizeHoldings(rows);
  const rupees = Math.round(invested).toLocaleString('en-IN');
  return `${count} ${count === 1 ? 'holding' : 'holdings'} · ₹${rupees} invested`;
}

/** The stocks whose saved purchase lots need a look after an edit or removal (#679). */
export function withStaleLots(symbols: readonly string[], symbol: string, stale: boolean): readonly string[] {
  const others = symbols.filter((s) => s !== symbol);
  return stale ? [...others, symbol] : others;
}
