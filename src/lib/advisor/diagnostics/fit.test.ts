import { describe, expect, it } from 'vitest';
import { HOLDINGS } from './fixtures';
import { checkFit, fitVerdict } from './fit';

const base = { holdings: HOLDINGS, limits: { maxStockPct: 25, maxSectorPct: 50 }, excludedSectors: [], excludedTickers: [] };
const status = (r: ReturnType<typeof checkFit>, id: string) => r.checks.find((c) => c.id === id)?.status;

describe('checkFit', () => {
  it('passes a small addition in a light sector', () => {
    const r = checkFit({ ...base, symbol: 'new', sector: 'Energy', amountINR: 100 });
    expect(r.symbol).toBe('NEW');
    expect(status(r, 'stock-limit')).toBe('pass');
    expect(status(r, 'sector-limit')).toBe('pass');
    expect(r.breaches).toBe(0);
  });

  it('fails when adding would take a held stock past its limit', () => {
    const r = checkFit({ ...base, symbol: 'AAA', sector: 'Financials', amountINR: 500 });
    expect(status(r, 'stock-limit')).toBe('fail');
    expect(status(r, 'sector-limit')).toBe('fail');
    expect(r.breaches).toBe(2);
  });

  it('shows the weight before and after', () => {
    const r = checkFit({ ...base, symbol: 'AAA', sector: 'Financials', amountINR: 500 });
    expect(r.checks.find((c) => c.id === 'sector-limit')?.detail).toBe('Financials goes from 60.0% to 73.3% of the portfolio, against your 50% limit.');
  });

  it('fails an excluded ticker or sector', () => {
    expect(status(checkFit({ ...base, symbol: 'ZZZ', sector: 'Tobacco', amountINR: 100, excludedSectors: ['tobacco'] }), 'exclusion')).toBe('fail');
    expect(status(checkFit({ ...base, symbol: 'zzz', sector: null, amountINR: 100, excludedTickers: ['ZZZ'] }), 'exclusion')).toBe('fail');
    expect(status(checkFit({ ...base, symbol: 'ZZZ', sector: 'Energy', amountINR: 100 }), 'exclusion')).toBe('pass');
  });

  it.each([
    ['Banks', 'Financial Services'],
    ['Insurance', 'financial services'],
    ['IT - Software', 'Technology'],
    ['IT - Software', 'Information Technology'],
    ['Technology', 'Information Technology'],
    ['Information Technology', 'Technology'],
    ['Realty', 'Real Estate'],
    ['Real Estate', 'Realty'],
    ['FAST MOVING CONSUMER GOODS', 'Consumer Defensive'],
    ['Oil', 'Oil, Gas & Consumable Fuels'],
    ['Ferrous Metals', 'Metals & Mining'],
    ['Cement & Cement Products', 'Basic Materials'],
    [' Banks ', ' Financial Services '],
    ['Banks', 'banks'],
  ])('excludes a company stored as %s when %s is excluded (#971)', (sector, excluded) => {
    expect(status(checkFit({ ...base, symbol: 'ZZZ', sector, amountINR: 100, excludedSectors: [excluded] }), 'exclusion')).toBe('fail');
  });

  // An exclusion covers what sits inside the named sector, never the wider sector around it or its neighbours.
  it.each([
    ['Insurance', 'Banks'],
    ['Financial Services', 'Banks'],
    ['Technology', 'IT - Software'],
    ['Consumer Cyclical', 'Automobiles'],
    ['Healthcare', 'Technology'],
  ])('does not exclude %s when only %s is excluded (#971)', (sector, excluded) => {
    // Financial Services with Banks excluded is warned about (#987), but still not excluded.
    expect(status(checkFit({ ...base, symbol: 'ZZZ', sector, amountINR: 100, excludedSectors: [excluded] }), 'exclusion')).not.toBe('fail');
  });

  const exclusion = (sector: string, industry: string | null, excludedSectors: string[]) =>
    checkFit({ ...base, symbol: 'ZZZ', sector, industry, amountINR: 100, excludedSectors }).checks[0];

  it.each([
    [null, ['Banks']],
    ['Financial Services', ['Insurance']],
    ['Banks - Regional', ['Banks']],
  ])('warns, without excluding, a Financial Services company with industry %s when %s is excluded (#987)', (industry, excluded) => {
    const check = exclusion('Financial Services', industry, excluded);
    expect(check).toMatchObject({ status: 'unknown', chip: 'Exclusions ?' });
    expect(check.detail).toContain(`may be in ${excluded[0]}`);
  });

  it.each([
    ['Financial Services', 'Banks', ['Banks']],
    ['Technology', 'IT - Software', ['IT - Software']],
  ])('excludes a company with sector %s and industry %s when %s is excluded (#1114)', (sector, industry, excluded) => {
    expect(exclusion(sector, industry, excluded).status).toBe('fail');
  });

  it('names every excluded part it may be in (#987)', () => {
    expect(exclusion('financial services', null, ['Banks', 'Tobacco', 'insurance']).detail).toContain('may be in Banks or insurance');
  });

  it('does not warn when the industry says it is something else (#987)', () => {
    expect(exclusion('Financial Services', 'Insurance', ['Banks']).status).toBe('pass');
  });

  it('does not warn when nothing inside Financial Services is excluded, or for another sector (#987)', () => {
    expect(exclusion('Financial Services', null, ['Technology']).status).toBe('pass');
    expect(exclusion('Healthcare', null, ['Banks']).status).toBe('pass');
  });

  it('still fails outright when Financial Services itself is excluded (#987)', () => {
    expect(exclusion('Financial Services', null, ['Banks', 'Financial Services']).status).toBe('fail');
  });

  it('counts a warning as no breach', () => {
    expect(checkFit({ ...base, symbol: 'ZZZ', sector: 'Financial Services', amountINR: 100, excludedSectors: ['Banks'] }).breaches).toBe(0);
  });

  it('reports the sector check as unknown when the sector is not known', () => {
    expect(status(checkFit({ ...base, symbol: 'ZZZ', sector: null, amountINR: 100 }), 'sector-limit')).toBe('unknown');
  });

  it('gives each check a short chip for compact display', () => {
    const r = checkFit({ ...base, symbol: 'AAA', sector: 'Financials', amountINR: 500 });
    expect(r.checks.map((c) => c.chip)).toEqual(['Exclusions', 'Stock 60.0%', 'Financials 73.3%', '1 in sector']);
    expect(checkFit({ ...base, symbol: 'ZZZ', sector: null, amountINR: 10 }).checks[2].chip).toBe('Sector ?');
  });

  it('mentions overlap with sectors already held', () => {
    const r = checkFit({ ...base, symbol: 'ZZZ', sector: 'Financials', amountINR: 10 });
    expect(r.checks.find((c) => c.id === 'overlap')?.detail).toContain('2 holdings');
  });
});

describe('fitVerdict', () => {
  const fit = (sector: string | null, excludedSectors: string[] = []) =>
    fitVerdict(checkFit({ ...base, symbol: 'ZZZ', sector, amountINR: 1, excludedSectors }).checks);

  it('does not say a stock passes when a rule could not be checked (#987)', () => {
    expect(fit('Energy')).toBe('Passes all 4 rules');
    expect(fit('Financial Services', ['Banks'])).not.toMatch(/passes/i);
    expect(fit(null)).not.toMatch(/passes/i);
    expect(fit('Energy', ['Energy'])).toBe('Over one rule');
  });
});
