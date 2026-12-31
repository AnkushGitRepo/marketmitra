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

/**
 * Whether this alert is active and would report a fall in the symbol. A `portfolio_pnl` with no symbol follows the
 * whole book's total, so it does not count. The portfolio rules look at every holding, and count only when they have
 * a below-average-cost line: without one, nothing in them reports a fall.
 */
export function watchesPrice(alert: Alert, symbol: string): boolean {
  if (alert.status !== 'active') return false;
  if (alert.type === 'portfolio_rules') {
    return ((alert.params as Partial<PortfolioRulesParams>).costDrawdownPct?.length ?? 0) > 0;
  }
  return alert.symbol?.toUpperCase() === symbol.toUpperCase() && firesOnFall(alert);
}

/** Held symbols with no active alert for a price fall, upper-cased, once each, in holding order. */
export function uncoveredSymbols(holdings: readonly { readonly symbol: string }[], alerts: readonly Alert[]): string[] {
  return [...new Set(holdings.map((h) => h.symbol.toUpperCase()))].filter((symbol) => !alerts.some((a) => watchesPrice(a, symbol)));
}

export const ALERTS_PER_HOLDING = 2;

/** Splits the symbols into those whose whole pair fits under the alert limit and those it leaves out. */
export function planCover(symbols: readonly string[], alertCount: number, maxAlerts: number): { fits: string[]; overLimit: string[] } {
  const room = Math.max(0, Math.floor((maxAlerts - alertCount) / ALERTS_PER_HOLDING));
  return { fits: symbols.slice(0, room), overLimit: symbols.slice(room) };
}
