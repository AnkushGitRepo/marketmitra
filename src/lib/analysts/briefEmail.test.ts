import { describe, expect, it } from 'vitest';
import type { Dispatch } from './dispatch';
import { portfolioPositions } from './dispatch';
import { dispatchToEmailInput, positionLine } from './briefEmail';

describe('portfolioPositions', () => {
  it('averages the cost across lots and gives the gain against the latest price', () => {
    const p = portfolioPositions([{ symbol: 'PNB', quantity: 10, avgPrice: 100 }, { symbol: 'PNB', quantity: 10, avgPrice: 140 }, { symbol: 'ACC', quantity: 5, avgPrice: 2000 }], { PNB: 142, ACC: 1800 });
    expect(p.PNB).toEqual({ avgPrice: 120, pnlPct: 18.3 });
    expect(p.ACC).toEqual({ avgPrice: 2000, pnlPct: -10 });
  });
  it('leaves out a holding with no usable price or cost', () => {
    expect(portfolioPositions([{ symbol: 'X', quantity: 1, avgPrice: 0 }, { symbol: 'Y', quantity: 1, avgPrice: 10 }], { X: 5 })).toEqual({});
  });
});

describe('positionLine', () => {
  it('says the average cost and the gain or loss in words', () => {
    expect(positionLine({ avgPrice: 120.5, pnlPct: 17.8 })).toBe('average cost ₹120.5, 17.8% above it');
    expect(positionLine({ avgPrice: 2000, pnlPct: -10 })).toBe('average cost ₹2,000, 10% below it');
    expect(positionLine(undefined)).toBe('');
  });
});

const item = (over: Partial<Dispatch['attention'][number]> = {}): Dispatch['attention'][number] => ({ symbol: 'PNB', kind: 'price', alert: 'high', title: 'PNB Drops 4.5% to ₹142', impact: 'negative', weightPct: 10.1, body: 'Closed at ₹142.', question: 'Was it news?', ...over });

describe('dispatchToEmailInput', () => {
  const d: Dispatch = { day: '2026-12-21', title: 'Morning brief: 1 holding needs a look', pulse: 'One needs a look.', attention: [item({ position: { avgPrice: 120.5, pnlPct: 17.8 } })], catalysts: [], quiet: [{ symbol: 'IGL', text: '' }], analystCount: 2 };
  it('maps a brief to the email: date, ticker-free headline, weight and position', () => {
    const m = dispatchToEmailInput(d, 'https://app.test');
    expect(m.dateLabel).toBe('21 Dec 2026');
    expect(m.attention[0]).toMatchObject({ symbol: 'PNB', headline: 'Drops 4.5% to ₹142', weight: '10.1% of your portfolio', narrative: 'Closed at ₹142.', position: 'average cost ₹120.5, 17.8% above it' });
    expect(m.quiet).toEqual(['IGL']);
  });
});
