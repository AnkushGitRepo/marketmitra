import { describe, expect, it } from 'vitest';

import { checkFit } from '@/lib/advisor/diagnostics/fit';
import { stressTest } from '@/lib/advisor/diagnostics/stress';
import { buildPortfolioFacts } from '@/lib/ai/briefPrompts';
import { buildRiskCards, sectorWeights, type HoldingLike } from '@/lib/portfolio/portfolioMetrics';
import { simulateWhatIf } from '@/lib/portfolio/rebalance';
import { portfolioBlocks } from '@/lib/research/portfolioBlocks';
import { scenarioBlocks } from '@/lib/research/portfolio/blocks';
import { sectorShares } from '@/lib/research/portfolio/analysis';

import { canonicalSector } from './sectorNames';

const h = (symbol: string, sector: string | null): HoldingLike => ({ symbol, name: symbol, quantity: 1, avgPrice: 100, ltp: 100, sector, dayChange: 0 });
/** One financial book under three stored names, a quarter each, and one software holding. */
const book = [h('AAA', 'Banks'), h('BBB', 'Finance'), h('CCC', 'Financial Services'), h('DDD', 'IT - Software')];

describe('canonicalSector (#964)', () => {
  it.each([
    ['Banks', 'Financial Services'],
    ['finance', 'Financial Services'],
    ['Financial Services', 'Financial Services'],
    ['Information Technology', 'Technology'],
    ['IT - Software', 'Technology'],
    ['Pharmaceuticals & Biotechnology', 'Healthcare'],
    ['Petroleum Products', 'Energy'],
    ['Fast Moving Consumer Goods', 'Consumer Defensive'],
    ['Auto Components', 'Automobile and Auto Components'],
    ['Ferrous Metals', 'Metals & Mining'],
    ['Cement & Cement Products', 'Construction Materials'],
    ['Power', 'Utilities'],
    ['Realty', 'Real Estate'],
  ])('reads %s as %s', (stored, expected) => {
    expect(canonicalSector(stored)).toBe(expected);
  });

  it.each(['Consumer Cyclical', 'Consumer Durables', 'Automobiles and Trucks', 'Basic Materials', 'Chemicals', 'Industrials', 'Capital Goods', 'Construction', 'Telecom - Services'])(
    'leaves %s as it is, being no other name for a sector',
    (stored) => {
      expect(canonicalSector(stored)).toBe(stored);
    }
  );
});

describe('concentration counts one sector once (#964)', () => {
  it('on the allocation chart and risk card', () => {
    expect(sectorWeights(book).map((s) => [s.name, s.pct])).toEqual([['Financial Services', 75], ['Technology', 25]]);
    expect(buildRiskCards(book)[1]).toMatchObject({ text: '75.0% allocation in Financial Services across 3 distinct tickers.', severity: 'high' });
  });

  it('in the what-if, the brief, the research blocks and the stress test', () => {
    expect(simulateWhatIf(book, 0, []).before.topSector).toEqual({ name: 'Financial Services', pct: 75 });
    const facts = buildPortfolioFacts(book.map((x) => ({ ...x, ltp: 100, dayChange: 0 })), []);
    expect(facts.topSector).toEqual({ sector: 'Financial Services', weightPct: 75 });
    expect(portfolioBlocks(book)[1]).toMatchObject({ slices: [{ label: 'Financial Services', value: 300 }, { label: 'Technology', value: 100 }] });
    const positions = book.map((x) => ({ ...x, sector: x.sector, weightPct: 25, value: 100, invested: 100, pl: 0, plPct: 0, volatilityPct: 10, fundamentals: null }));
    expect(sectorShares(positions)[0]).toEqual({ sector: 'Financial Services', weightPct: 75 });
    expect(JSON.stringify(scenarioBlocks(positions))).not.toContain('"Banks"');
    expect(stressTest(book, { kind: 'sector', sector: 'Financial Services', fallPct: 10 }, 20).lossINR).toBeCloseTo(30);
  });

  it('when checking whether a new holding fits the sector limit', () => {
    const limits = { maxStockPct: 100, maxSectorPct: 60 } as Parameters<typeof checkFit>[0]['limits'];
    const fit = checkFit({ holdings: book, symbol: 'EEE', sector: 'Insurance', amountINR: 100, limits, excludedSectors: [], excludedTickers: [] });
    const sectorCheck = fit.checks.find((c) => c.id === 'sector-limit');
    expect(sectorCheck).toMatchObject({ status: 'fail', chip: 'Financial Services 80.0%' });
    expect(fit.checks.find((c) => c.id === 'overlap')?.chip).toBe('3 in sector');
  });
});
