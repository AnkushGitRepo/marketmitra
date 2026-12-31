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
  it.each(['price_threshold', 'percent_move', 'week52_breach', 'trailing_stop', 'cumulative_drawdown', 'portfolio_pnl'] as const)(
    'counts an active %s on the holding, in any letter case',
    (type) => {
      expect(watchesPrice(alert({ type, symbol: 'tcs' }), 'TCS')).toBe(true);
    }
  );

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

describe('planCover', () => {
  it('gives whole pairs only, up to the alert limit', () => {
    expect(planCover(['A', 'B', 'C'], 95, 100)).toEqual({ fits: ['A', 'B'], overLimit: ['C'] });
    expect(planCover(['A'], 99, 100)).toEqual({ fits: [], overLimit: ['A'] });
    expect(planCover(['A'], 120, 100)).toEqual({ fits: [], overLimit: ['A'] });
  });
});
