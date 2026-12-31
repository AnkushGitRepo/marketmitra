// Which holdings no active price alert watches (#1075). Pure.

import type { Alert, AlertType, PortfolioRulesParams } from './types';

/** Alerts on one symbol that follow its price. A P/E, IPO or fund NAV alert does not. */
const PRICE_TYPES: ReadonlySet<AlertType> = new Set([
  'price_threshold',
  'percent_move',
  'week52_breach',
  'portfolio_pnl',
  'trailing_stop',
  'cumulative_drawdown',
]);

/**
 * Whether this alert is an active price alert for the symbol. A `portfolio_pnl` with no symbol follows the whole
 * book's total, so it does not count. The portfolio rules look at every holding, and count only when they have a
 * below-average-cost line: without one, nothing in them reports a fall.
 */
export function watchesPrice(alert: Alert, symbol: string): boolean {
  if (alert.status !== 'active') return false;
  if (alert.type === 'portfolio_rules') {
    return ((alert.params as Partial<PortfolioRulesParams>).costDrawdownPct?.length ?? 0) > 0;
  }
  return PRICE_TYPES.has(alert.type) && alert.symbol?.toUpperCase() === symbol.toUpperCase();
}

/** Held symbols with no active price alert, upper-cased, once each, in holding order. */
export function uncoveredSymbols(holdings: readonly { readonly symbol: string }[], alerts: readonly Alert[]): string[] {
  return [...new Set(holdings.map((h) => h.symbol.toUpperCase()))].filter((symbol) => !alerts.some((a) => watchesPrice(a, symbol)));
}

export const ALERTS_PER_HOLDING = 2;

/** Splits the symbols into those whose whole pair fits under the alert limit and those it leaves out. */
export function planCover(symbols: readonly string[], alertCount: number, maxAlerts: number): { fits: string[]; overLimit: string[] } {
  const room = Math.max(0, Math.floor((maxAlerts - alertCount) / ALERTS_PER_HOLDING));
  return { fits: symbols.slice(0, room), overLimit: symbols.slice(room) };
}
