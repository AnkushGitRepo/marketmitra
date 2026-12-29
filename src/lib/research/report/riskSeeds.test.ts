import { describe, expect, it } from 'vitest';
import { riskSeeds } from './riskSeeds';
import type { YearFigures } from './statements';

const year = (over: Partial<YearFigures> = {}): YearFigures => ({
  periodEnd: '2026-03-31',
  label: 'FY26',
  sales: 1000,
  operatingProfit: 300,
  netProfit: 100,
  interest: 30,
  eps: 5,
  borrowings: 400,
  totalDebt: 450,
  cash: 150,
  equity: 800,
  totalAssets: 2000,
  cfo: 250,
  fcf: 80,
  cfoToEbitda: 83,
  ...over,
});

const seeds = (over: Partial<YearFigures>): string[] => riskSeeds({ years: [year(over)], pledge: null, fiiChange: null, announcements: null });

describe('riskSeeds: net worth', () => {
  it('raises a risk when net worth is negative', () => {
    expect(seeds({ equity: -500 })).toEqual(['Net worth (equity capital plus reserves) is negative in FY26, at −₹500 Cr, so debt to equity has no meaning.']);
  });
  it('raises it with zero or missing borrowings', () => {
    for (const borrowings of [0, null]) expect(seeds({ equity: -500, borrowings })[0]).toContain('is negative in FY26');
  });
  it('raises a risk when net worth is zero', () => {
    expect(seeds({ equity: 0 })[0]).toContain('is zero in FY26');
  });
  it('raises nothing for a positive or unknown net worth', () => {
    expect(seeds({})).toEqual([]);
    expect(seeds({ equity: null })).toEqual([]);
  });
});
