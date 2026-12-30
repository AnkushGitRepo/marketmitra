import { describe, expect, it } from 'vitest';

import { checkFit } from '@/lib/advisor/diagnostics/fit';
import { stressTest } from '@/lib/advisor/diagnostics/stress';
import { buildPortfolioFacts } from '@/lib/ai/briefPrompts';
import { buildRiskCards, sectorWeights, type HoldingLike } from '@/lib/portfolio/portfolioMetrics';
import { simulateWhatIf } from '@/lib/portfolio/rebalance';
import { portfolioBlocks } from '@/lib/research/portfolioBlocks';
import { scenarioBlocks } from '@/lib/research/portfolio/blocks';
import { sectorShares } from '@/lib/research/portfolio/analysis';

import { canonicalSector, isExcludedSector, parseSectorList, unrecognisedSectors } from './sectorNames';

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

describe('sector names that contain a comma (#989)', () => {
  const excludes = (stored: string, excluded: readonly string[]) => isExcludedSector(stored, excluded);

  it.each([
    ['Oil, Gas & Consumable Fuels', 'Oil, Gas & Consumable Fuels'],
    ['oil, gas & consumable fuels, Realty', 'Oil, Gas & Consumable Fuels|Realty'],
    ['Banks, Agricultural, Commercial & Construction Vehicles', 'Banks|Agricultural, Commercial & Construction Vehicles'],
    ['Paper,Forest & Jute Products', 'Paper, Forest & Jute Products'],
    ['Media, Entertainment & Publication', 'Media, Entertainment & Publication'],
    ['Oil, Gas, Consumable Fuels', 'Oil|Gas|Consumable Fuels'],
    [' Banks ,, Insurance, ', 'Banks|Insurance'],
  ])('reads %j as %s', (text, expected) => {
    expect(parseSectorList(text)).toEqual(expected.split('|'));
  });

  // A policy saved before the fix holds the two halves; it must exclude the whole name and everything it did before.
  it.each(['Oil, Gas & Consumable Fuels', 'Energy', 'Petroleum Products', 'Oil', 'Gas & Consumable Fuels'])(
    'excludes %s for a policy saved with the name split in two',
    (stored) => {
      expect(excludes(stored, ['Oil', 'Gas & Consumable Fuels'])).toBe(true);
    }
  );

  it('does the same for other split names, without widening to unrelated ones', () => {
    const saved = ['Paper', 'Forest & Jute Products'];
    expect(excludes('Paper, Forest & Jute Products', saved)).toBe(true);
    expect(excludes('Paper', saved)).toBe(true);
    expect(excludes('Chemicals', saved)).toBe(false);
    expect(excludes('Oil, Gas & Consumable Fuels', ['Gas & Consumable Fuels', 'Oil'])).toBe(false);
  });
});

describe('a comma name typed again still covers what its halves did (#989)', () => {
  it.each([
    ['Media', 'Media, Entertainment & Publication'],
    ['Entertainment & Publication', 'Media, Entertainment & Publication'],
    ['Paper', 'Paper, Forest & Jute Products'],
  ])('excludes %s under %s', (stored, typed) => {
    expect(isExcludedSector(stored, parseSectorList(typed))).toBe(true);
  });
});

describe('unrecognisedSectors (#987)', () => {
  it('names the entries that are no sector we know, as typed', () => {
    expect(unrecognisedSectors(['Financials', 'Banks', 'Health Care', 'healthcare'])).toEqual(['Financials', 'Health Care']);
  });

  it.each([
    'Technology',
    'Financial Services',
    'Communication Services',
    'Telecommunication',
    'Telecom - Services',
    'Services',
    'Diversified',
    'Media',
    'it - software',
    'Fast Moving Consumer Goods',
    'Oil, Gas & Consumable Fuels',
    'Cement & Cement Products',
  ])('knows %s', (name) => {
    expect(unrecognisedSectors([name])).toEqual([]);
  });

  it('does not warn about the halves of a comma name saved before #989', () => {
    expect(unrecognisedSectors(['Oil', 'Gas & Consumable Fuels', 'Gas & Consumable Fuels'])).toEqual(['Gas & Consumable Fuels']);
  });
});
