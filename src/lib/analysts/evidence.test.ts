import { describe, expect, it } from 'vitest';
import { buildSignals } from '@/lib/stock/signals';
import { breachEvidence } from './evidence';
import type { ThesisCriterion } from './types';

const news = (title: string, sentiment: 'positive' | 'negative' | 'neutral', published_at: string) => ({ title, sentiment, published_at, url: `https://n.example/${title.length}`, source: 'ET' });
const signals = (items: ReturnType<typeof news>[]) =>
  buildSignals({ sector: null, industry: null, ratios: [], peers: [], price: 100, bars: [], range52: null, profitAndLoss: [], balanceSheet: [], cashFlow: [], shareholding: [], news: items.map((n) => ({ title: n.title, sentiment: n.sentiment, published_at: n.published_at })) });
const crit = (over: Partial<ThesisCriterion> = {}): ThesisCriterion => ({ id: 'negativeNewsPct', metric: 'negativeNewsPct', op: 'above', threshold: 25, baseline: 10, why: '', source: 'default', enabled: true, breached: true, ...over });

describe('breachEvidence', () => {
  const items = [news('Bank fined by RBI', 'negative', '2026-12-20T00:00:00Z'), news('Provisions rise', 'negative', '2026-12-21T00:00:00Z'), news('Loan growth steady', 'positive', '2026-12-19T00:00:00Z'), news('Q3 date set', 'neutral', '2026-12-18T00:00:00Z'), news('Asset quality worry', 'negative', '2026-12-17T00:00:00Z'), news('Another negative', 'negative', '2026-12-16T00:00:00Z')];
  it('says the figure against the limit and lists the newest negative headlines behind it', () => {
    const e = breachEvidence(crit(), signals(items), items);
    expect(e.summary).toMatch(/Share of negative headlines is 66\.7% against a limit of 25%/);
    expect(e.headlines.map((h) => h.title)).toEqual(['Provisions rise', 'Bank fined by RBI', 'Asset quality worry']);
    expect(e.headlines[0]).toMatchObject({ source: 'ET', url: expect.stringContaining('https://') });
  });
  it('gives the figure alone for a criterion that is not about headlines', () => {
    const e = breachEvidence(crit({ metric: 'debtToEquity', id: 'debtToEquity', op: 'above', threshold: 1 }), signals(items), items);
    expect(e.headlines).toEqual([]);
    expect(e.summary).toMatch(/Debt to equity/i);
  });
  it('still answers when the figure can no longer be read', () => {
    const e = breachEvidence(crit(), signals([]), []);
    expect(e.headlines).toEqual([]);
    expect(e.summary).toMatch(/no longer|cannot be read/i);
  });
});

describe('breachEvidence with net worth at or below zero', () => {
  it('says net worth is negative instead of "cannot be read"', () => {
    const s = { quality: { debtToEquity: null, isFinancial: false, noNetWorth: true } } as unknown as Parameters<typeof breachEvidence>[1];
    const e = breachEvidence(crit({ id: 'debtToEquity', metric: 'debtToEquity', op: 'above', threshold: 1 }), s, []);
    expect(e.summary).toBe('Net worth is zero or negative, so debt to equity has no meaning; this counts as past the 1x limit.');
  });
});
