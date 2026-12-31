// Which holdings have no active alert for a price fall (#1075). Pure.

import type { Alert, PortfolioRulesParams } from './types';

/**
 * Whether an alert on one symbol can fire when its price falls (the direction of a `price_threshold`, `percent_move`
 * or `portfolio_pnl`, the edge of a `week52_breach`). A P/E, IPO or fund NAV alert does not follow the price.
 */
function firesOnFall({ type, params }: Alert): boolean {
  const { direction, edge } = params as { direction?: string; edge?: string };
  switch (type) {
    case 'trailing_stop':
    case 'cumulative_drawdown':
      return true;
    case 'price_threshold':
    case 'portfolio_pnl':
      return direction === 'below';
    case 'percent_move':
      return direction === 'down' || direction === 'either';
    case 'week52_breach':
      return edge === 'low';
    default:
      return false;
  }
}

/** What is known about held symbols that stops an alert from ever reporting on them. Upper-case. */
export interface SymbolFacts {
  /** No daily price history, so a drawdown alert cannot be judged. */
  readonly noHistory?: ReadonlySet<string>;
  /** No price now, so the portfolio rules skip the holding. */
  readonly unpriced?: ReadonlySet<string>;
}

/**
 * Whether this alert is active and would report a fall in the symbol. A `portfolio_pnl` with no symbol follows the
 * whole book's total, so it does not count. The portfolio rules look at every priced holding, and count only when they
 * have a below-average-cost line: without one, nothing in them reports a fall.
 */
export function watchesPrice(alert: Alert, symbol: string, facts: SymbolFacts = {}): boolean {
  if (alert.status !== 'active') return false;
  const held = symbol.toUpperCase();
  if (alert.type === 'portfolio_rules') {
    return !facts.unpriced?.has(held) && ((alert.params as Partial<PortfolioRulesParams>).costDrawdownPct?.length ?? 0) > 0;
  }
  if (alert.type === 'cumulative_drawdown' && facts.noHistory?.has(held)) return false;
  return alert.symbol?.toUpperCase() === held && firesOnFall(alert);
}

/** Held symbols with no active alert for a price fall, upper-cased, once each, in holding order. */
export function uncoveredSymbols(
  holdings: readonly { readonly symbol: string }[],
  alerts: readonly Alert[],
  facts: SymbolFacts = {}
): string[] {
  return [...new Set(holdings.map((h) => h.symbol.toUpperCase()))].filter(
    (symbol) => !alerts.some((a) => watchesPrice(a, symbol, facts))
  );
}

/**
 * Takes holdings in order while all of each one's alerts fit under the limit; from the first that does not, the rest
 * are left out.
 */
export function planCover(
  holdings: readonly { readonly symbol: string; readonly size: number }[],
  alertCount: number,
  maxAlerts: number
): { fits: string[]; overLimit: string[]; alerts: number } {
  const totals = holdings.map((_, i) => holdings.slice(0, i + 1).reduce((sum, h) => sum + h.size, 0));
  const fitting = totals.filter((total) => alertCount + total <= maxAlerts).length;
  return {
    fits: holdings.slice(0, fitting).map((h) => h.symbol),
    overLimit: holdings.slice(fitting).map((h) => h.symbol),
    alerts: fitting > 0 ? totals[fitting - 1]! : 0,
  };
}
