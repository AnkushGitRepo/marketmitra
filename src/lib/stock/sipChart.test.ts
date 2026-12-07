import { describe, expect, it } from 'vitest';
import { buildStockSipChart } from './sipChart';
import type { StockSipPoint } from './sip';

const sample: StockSipPoint[] = [
  {
    date: '2024-01-01',
    invested: 10_000,
    corpusValue: 10_000,
    equityValue: 9_500,
    cashWallet: 500,
    stockPrice: 500,
    sharesHeld: 19,
    sharesBought: 19,
    benchmarkCorpusValue: 10_000,
  },
  {
    date: '2025-01-01',
    invested: 1_20_000,
    corpusValue: 1_80_000,
    equityValue: 1_79_000,
    cashWallet: 1_000,
    stockPrice: 1_200,
    sharesHeld: 149,
    sharesBought: 10,
    benchmarkCorpusValue: 1_45_000,
  },
  {
    date: '2026-01-01',
    invested: 2_40_000,
    corpusValue: 4_80_000,
    equityValue: 4_79_500,
    cashWallet: 500,
    stockPrice: 2_500,
    sharesHeld: 191,
    sharesBought: 5,
    benchmarkCorpusValue: 3_10_000,
  },
];

describe('buildStockSipChart', () => {
  it('returns null with fewer than two points', () => {
    expect(buildStockSipChart(sample.slice(0, 1), { width: 720, height: 280 })).toBeNull();
  });

  it('uses a stepped path for cumulative invested capital and an area path for corpus', () => {
    const chart = buildStockSipChart(sample, { width: 720, height: 280, showBenchmark: true, showPrice: true });
    expect(chart).not.toBeNull();
    expect(chart?.investedPath).toContain('H');
    expect(chart?.investedPath).toContain('V');
    expect(chart?.corpusAreaPath.endsWith('Z')).toBe(true);
    expect(chart?.benchmarkPath).toBeTruthy();
    expect(chart?.pricePath).toBeTruthy();
  });

  it('scales stock price on its own right axis so ₹500–₹2,500 is not flattened against ₹4.8L corpus', () => {
    const chart = buildStockSipChart(sample, { width: 720, height: 280, showBenchmark: false, showPrice: true });
    const priceYs = chart?.marks.map((m) => m.priceY) ?? [];
    const span = Math.max(...priceYs) - Math.min(...priceYs);
    expect(span).toBeGreaterThan(100);
    expect(chart?.priceDomain).toEqual({ min: 500, max: 2500 });
    expect(chart?.benchmarkPath).toBeNull();
  });

  it('does not mutate the input array', () => {
    const copy = JSON.stringify(sample);
    buildStockSipChart(sample, { width: 720, height: 280, showBenchmark: true, showPrice: true });
    expect(JSON.stringify(sample)).toBe(copy);
  });
});
