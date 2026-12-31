import { describe, expect, it } from 'vitest';
import { planCover, uncoveredSymbols, watchesPrice } from './coverage';
import type { Alert } from './types';

const alert = (over: Partial<Alert>): Alert => ({
  id: 'a1',
  userId: 'u1',
  type: 'price_threshold',
  symbol: 'TCS',
  params: { direction: 'below', threshold: 100 },
  note: null,
  status: 'active',
  rearm: false,
  cooldownMinutes: 60,
  armed: true,
  cooldownUntil: null,
  lastEvaluatedAt: null,
  triggeredAt: null,
  lastObservedValue: null,
  sentKeys: null,
  peakPrice: null,
  source: 'user',
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
});

const rules = (params: Record<string, unknown>): Alert => alert({ type: 'portfolio_rules', symbol: null, params: params as Alert['params'] });

describe('watchesPrice', () => {
  it.each([
    ['price_threshold', { direction: 'below', threshold: 100 }],
    ['percent_move', { direction: 'down', pct: 5 }],
    ['percent_move', { direction: 'either', pct: 5 }],
    ['week52_breach', { edge: 'low' }],
    ['portfolio_pnl', { direction: 'below', metric: 'unrealized_pnl_pct', threshold: -10 }],
    ['trailing_stop', { trailPct: 10 }],
    ['cumulative_drawdown', { windowSessions: 4, pct: 15 }],
  ] as const)('counts an active %s that can fire on a fall (%j), in any letter case', (type, params) => {
    expect(watchesPrice(alert({ type, symbol: 'tcs', params: params as Alert['params'] }), 'TCS')).toBe(true);
  });

  it.each([
    ['price_threshold', { direction: 'above', threshold: 100 }],
    ['percent_move', { direction: 'up', pct: 5 }],
    ['week52_breach', { edge: 'high' }],
    ['portfolio_pnl', { direction: 'above', metric: 'unrealized_pnl_pct', threshold: 10 }],
  ] as const)('does not count a %s that only fires on a rise (%j)', (type, params) => {
    expect(watchesPrice(alert({ type, params: params as Alert['params'] }), 'TCS')).toBe(false);
  });

  it.each(['valuation_pe', 'ipo', 'ipo_watch', 'nav_threshold'] as const)('does not count %s', (type) => {
    expect(watchesPrice(alert({ type }), 'TCS')).toBe(false);
  });

  it.each(['paused', 'triggered'] as const)('does not count a %s alert', (status) => {
    expect(watchesPrice(alert({ status }), 'TCS')).toBe(false);
  });

  it('counts a re-arming alert that is cooling down', () => {
    expect(watchesPrice(alert({ rearm: true, armed: false }), 'TCS')).toBe(true);
  });

  it('does not count another symbol, or a whole-portfolio value alert', () => {
    expect(watchesPrice(alert({ symbol: 'INFY' }), 'TCS')).toBe(false);
    expect(watchesPrice(alert({ type: 'portfolio_pnl', symbol: null }), 'TCS')).toBe(false);
  });

  it('counts portfolio rules for every holding only when they have a fall-below-cost line', () => {
    expect(watchesPrice(rules({ costDrawdownPct: [10] }), 'TCS')).toBe(true);
    expect(watchesPrice(rules({ costDrawdownPct: [], profitMilestonesPct: [100], week52High: true, maxPositionWeightPct: 20 }), 'TCS')).toBe(false);
  });
});

describe('uncoveredSymbols', () => {
  it('lists each uncovered symbol once, upper-cased, in holding order, without changing its input', () => {
    const holdings = Object.freeze([{ symbol: 'infy' }, { symbol: 'TCS' }, { symbol: 'INFY' }, { symbol: 'SBIN' }]);
    expect(uncoveredSymbols(holdings, [alert({})])).toEqual(['INFY', 'SBIN']);
  });
});

describe('what cannot be judged does not cover', () => {
  const drawdown = alert({ type: 'cumulative_drawdown', symbol: 'GOLDBEES', params: { windowSessions: 4, pct: 15 } as Alert['params'] });

  it('ignores a drawdown alert on a symbol with no price history', () => {
    const facts = { noHistory: new Set(['GOLDBEES']) };
    expect(watchesPrice(drawdown, 'goldbees', facts)).toBe(false);
    expect(uncoveredSymbols([{ symbol: 'GOLDBEES' }], [drawdown], facts)).toEqual(['GOLDBEES']);
    expect(uncoveredSymbols([{ symbol: 'GOLDBEES' }], [drawdown])).toEqual([]);
  });

  it('ignores the portfolio rules for a holding with no price', () => {
    const facts = { unpriced: new Set(['ABC']) };
    expect(uncoveredSymbols([{ symbol: 'ABC' }, { symbol: 'TCS' }], [rules({ costDrawdownPct: [10] })], facts)).toEqual(['ABC']);
  });
});

describe('planCover', () => {
  const pair = (symbol: string) => ({ symbol, size: 2 });

  it('adds whole holdings in order up to the alert limit', () => {
    expect(planCover([pair('A'), pair('B'), pair('C')], 95, 100)).toEqual({ fits: ['A', 'B'], overLimit: ['C'], alerts: 4 });
    expect(planCover([pair('A')], 120, 100)).toEqual({ fits: [], overLimit: ['A'], alerts: 0 });
  });

  it('counts a holding that gets one alert as one, and stops at the first that does not fit', () => {
    const one = { symbol: 'E', size: 1 };
    expect(planCover([one], 99, 100)).toEqual({ fits: ['E'], overLimit: [], alerts: 1 });
    expect(planCover([pair('A'), one], 99, 100)).toEqual({ fits: [], overLimit: ['A', 'E'], alerts: 0 });
  });
});
