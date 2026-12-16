import { describe, expect, it } from 'vitest';
import { alertEmailData, type AlertEmailSource } from './emailModel';

const base: AlertEmailSource = {
  alert: { type: 'price_threshold', symbol: 'TCS', params: { direction: 'below', threshold: 2600 }, note: null, peakPrice: null },
  quote: { price: '2562.1', change_pct: '-2.58', prev_close: '2630', week52_high: '3350', week52_low: '1976.8' },
  companyName: 'Tata Consultancy Services',
  holding: { quantity: 10 },
  observedValue: 2562.1,
  now: new Date('2026-12-16T09:11:00Z'),
};

describe('alertEmailData', () => {
  it('describes a stop-loss with the holding impact', () => {
    expect(alertEmailData(base)).toEqual({
      type: 'STOP-LOSS',
      direction: 'down',
      stockName: 'Tata Consultancy Services',
      ticker: 'TCS',
      exchange: 'NSE',
      triggeredAt: '2:41 PM IST',
      currentPrice: '₹2,562.10',
      priceLabel: 'at 2:41 PM',
      changePct: '2.58%',
      changePeriod: 'today',
      triggerLabel: 'Stop-loss level',
      triggerLevel: '₹2,600.00',
      holdingImpact: '₹679.00',
      holdingDetail: 'lower today, on 10 shares',
    });
  });

  it('leaves the holding out when the stock is not held', () => {
    expect(alertEmailData({ ...base, holding: null })).toMatchObject({ holdingImpact: '', holdingDetail: '' });
  });

  it('calls a conviction entry level a price target, not a stop-loss', () => {
    const data = alertEmailData({ ...base, alert: { ...base.alert, note: 'Conviction target: TCS at or below your entry price' } });
    expect(data).toMatchObject({ type: 'PRICE TARGET', triggerLabel: 'Price target' });
  });

  it('uses the peak for a trailing stop', () => {
    const data = alertEmailData({ ...base, alert: { ...base.alert, type: 'trailing_stop', params: { trailPct: 10 }, peakPrice: 3000 } });
    expect(data).toMatchObject({ type: 'STOP-LOSS', triggerLabel: 'Trailing stop', triggerLevel: '₹2,700.00' });
  });

  it('reports a drawdown over its window', () => {
    const data = alertEmailData({
      ...base,
      observedValue: -12,
      alert: { ...base.alert, type: 'cumulative_drawdown', params: { windowSessions: 10, pct: 10 } },
    });
    expect(data).toMatchObject({ type: 'DRAWDOWN', changePct: '12.00%', changePeriod: 'over 10 sessions', triggerLevel: '10%' });
  });

  it('covers a big move and a 52-week level', () => {
    expect(alertEmailData({ ...base, alert: { ...base.alert, type: 'percent_move', params: { direction: 'down', pct: 2 } } })).toMatchObject({
      type: 'BIG MOVE',
      triggerLevel: '2%',
    });
    expect(alertEmailData({ ...base, alert: { ...base.alert, type: 'week52_breach', params: { edge: 'low' } } })).toMatchObject({
      type: '52-WEEK',
      triggerLabel: '52-week low',
      triggerLevel: '₹1,976.80',
    });
  });

  it('returns null for alerts with no designed email, or with missing figures', () => {
    expect(alertEmailData({ ...base, alert: { ...base.alert, type: 'valuation_pe', params: { maxPe: 10 } } })).toBeNull();
    expect(alertEmailData({ ...base, quote: undefined })).toBeNull();
    expect(alertEmailData({ ...base, quote: { ...base.quote!, change_pct: null } })).toBeNull();
    expect(alertEmailData({ ...base, alert: { ...base.alert, symbol: null } })).toBeNull();
  });
});
