import { describe, expect, it } from 'vitest';
import { DEFAULT_SCREEN_CONFIG as cfg } from './config';
import { healthy, year } from './fixtures';
import { deriveRoce, lenderStatus, median, runScreen } from './rules';
import type { ScreenData } from './types';

const statusOf = (d: ScreenData, id: string) => runScreen(d, cfg).gates.find((g) => g.id === id)!;

const FIVE_QUARTERS = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30'];

describe('lenderStatus', () => {
  const status = (industry: string | null, sector = 'Financial Services') => lenderStatus({ sector, industry }, cfg);

  it.each([
    'Private Sector Bank', 'Public Sector Bank', 'Other Bank', 'Banks', 'Banks - Regional', 'Finance',
    'Non Banking Financial Company (NBFC)', 'Housing Finance Company', 'Microfinance Institutions',
    'Financial Institution', 'Credit Services', 'Mortgage Finance',
  ])('treats %s as a lender', (industry) => {
    expect(status(industry)).toBe('lender');
  });

  it.each([
    'Asset Management Company', 'Life Insurance', 'General Insurance', 'Exchange and Data Platform',
    'Depositories Clearing Houses and Other Intermediaries', 'Stockbroking & Allied',
    'Financial Technology (Fintech)', 'Holding Company', 'Capital Markets',
  ])('does not treat %s as a lender', (industry) => {
    expect(status(industry)).toBe('not_lender');
  });

  it('goes by the industry even when the sector is named differently', () => {
    expect(status('Private Sector Bank', 'Banks')).toBe('lender');
  });

  it('falls back to the sector without an industry', () => {
    expect(status(null, 'Banks')).toBe('lender');
    expect(status(null)).toBe('unknown');
    expect(status(null, 'Consumer Goods')).toBe('not_lender');
  });
});

describe('runScreen', () => {
  it('passes a healthy company when pledge data is supplied', () => {
    const r = runScreen(healthy(), cfg);
    expect(r.gates.filter((g) => g.status !== 'pass')).toEqual([]);
    expect(r.eligible).toBe(true);
    expect(r.score).toBe(100);
  });

  it('is deterministic', () => {
    expect(runScreen(healthy(), cfg)).toEqual(runScreen(healthy(), cfg));
  });

  it('keeps unknown pledge visible without blocking eligibility until a source exists (#758)', () => {
    const r = runScreen(healthy({ promoterPledgePct: null }), cfg);
    const g = r.gates.find((x) => x.id === 'pledge')!;
    expect(g.status).toBe('unknown');
    expect(g.hard).toBe(false);
    expect(r.eligible).toBe(true);
  });

  it('fails a pledge above the ceiling', () => {
    expect(statusOf(healthy({ promoterPledgePct: 12 }), 'pledge').status).toBe('fail');
  });

  it('fails low ROCE and reports the values', () => {
    const d = healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, { profitBeforeTax: 50 })) });
    const g = statusOf(d, 'roce');
    expect(g.status).toBe('fail');
    expect(g.actual).toMatch(/avg/);
  });

  it('marks ROCE unknown when inputs are missing', () => {
    const d = healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, b === 2 ? { interest: null } : {})) });
    expect(statusOf(d, 'roce').status).toBe('unknown');
  });

  it('fails high debt/equity and negative equity', () => {
    const high = healthy({ annual: [year(0, { borrowings: 900 }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });
    expect(statusOf(high, 'debt_equity').status).toBe('fail');
    const neg = healthy({ annual: [year(0, { reserves: -500 }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });
    expect(statusOf(neg, 'debt_equity').actual).toBe('negative equity');
  });

  it('marks debt/equity unknown when Financial Services has no industry (#931)', () => {
    const r = runScreen(healthy({ sector: 'Financial Services', industry: null }), cfg);
    expect(r.gates.find((g) => g.id === 'debt_equity')!.status).toBe('unknown');
    expect(r.eligible).toBe(false);
  });

  const leveraged = (sector: string | null, industry: string | null) =>
    healthy({ sector, industry, annual: [year(0, { borrowings: 9000 }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });

  it.each([
    ['Banks', 'Private Sector Bank'],
    ['Banks', null],
    ['Finance', 'Non Banking Financial Company (NBFC)'],
    ['Finance', 'Housing Finance Company'],
    ['Finance', null],
  ])('exempts a lender stored under sector %s, industry %s, from debt/equity (#936)', (sector, industry) => {
    const r = runScreen(leveraged(sector, industry), cfg);
    const g = r.gates.find((x) => x.id === 'debt_equity')!;
    expect(g.status).toBe('not_applicable');
    expect(g.detail).toContain(industry ?? sector);
    expect(r.flags.join(' ')).toMatch(/Debt\/equity was skipped/);
  });

  it.each([
    ['Finance', 'Holding Company'],
    ['Finance', 'Asset Management Company'],
    ['Financial Services', 'Life Insurance'],
    ['Financial Services', 'Asset Management Company'],
    ['Consumer Goods', null],
  ])('still judges debt/equity under sector %s, industry %s (#931, #936)', (sector, industry) => {
    expect(statusOf(leveraged(sector, industry), 'debt_equity').status).toBe('fail');
  });

  it('judges lenders on 5-year average ROE (>= 10%) instead of skipping return checks (#931)', () => {
    const weak = healthy({
      sector: 'Financial Services',
      industry: 'Private Sector Bank',
      annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, { netProfit: 20, equityCapital: 100, reserves: 400 })),
    });
    const weakGate = runScreen(weak, cfg).gates.find((x) => x.id === 'roce')!;
    expect(weakGate.status).toBe('fail');
    expect(weakGate.label).toContain('ROE (lender)');
    expect(weakGate.actual).toMatch(/avg 4\.0%/);

    const strong = healthy({
      sector: 'Financial Services',
      industry: 'Private Sector Bank',
      annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, { netProfit: 100, equityCapital: 100, reserves: 400 })),
    });
    const strongGate = runScreen(strong, cfg).gates.find((x) => x.id === 'roce')!;
    expect(strongGate.status).toBe('pass');
    expect(strongGate.actual).toMatch(/avg 20\.0%/);
  });

  it('judges ROCE for a financial company that does not lend (#922)', () => {
    const d = healthy({
      sector: 'Financial Services',
      industry: 'Asset Management Company',
      annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, { profitBeforeTax: 12 })),
    });
    expect(statusOf(d, 'roce').status).toBe('fail');
  });

  it('leaves ROCE unknown, blocking eligibility, when a financial company has no industry (#922)', () => {
    const r = runScreen(healthy({ sector: 'Financial Services', industry: null }), cfg);
    const g = r.gates.find((x) => x.id === 'roce')!;
    expect(g.status).toBe('unknown');
    expect(g.detail).toMatch(/industry/i);
    expect(r.eligible).toBe(false);
  });

  it('honours a per-sector D/E override', () => {
    const d = healthy({
      sector: 'Utilities',
      annual: [year(0, { borrowings: 900 }), ...[1, 2, 3, 4, 5].map((b) => year(b))],
    });
    const lenient = { ...cfg, debtToEquityBySector: { Utilities: 2 } };
    expect(runScreen(d, lenient).gates.find((g) => g.id === 'debt_equity')!.status).toBe('pass');
  });

  it('allows one negative-FCF year but not two', () => {
    const one = healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, b === 1 ? { freeCashFlow: -5 } : {})) });
    expect(statusOf(one, 'fcf').status).toBe('pass');
    const two = healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, b <= 1 ? { freeCashFlow: -5 } : {})) });
    expect(statusOf(two, 'fcf').status).toBe('fail');
  });

  it('fails when revenue falls in more than one year', () => {
    // newest first: 900 < 1100 (down), 800 < 1200 (down), 1200 < 1300 (down)
    const sales = [900, 1100, 1000, 800, 1200, 1300];
    const d = healthy({ annual: sales.map((s, b) => year(b, { sales: s })) });
    const g = statusOf(d, 'growth_consistency');
    expect(g.status).toBe('fail');
    expect(g.actual).toContain('revenue down 3');
  });

  it('tolerates a single down year', () => {
    const sales = [900, 1100, 1000, 950, 900, 800];
    const d = healthy({ annual: sales.map((s, b) => year(b, { sales: s })) });
    expect(statusOf(d, 'growth_consistency').status).toBe('pass');
  });

  it('fails a sustained promoter decline but not a one-quarter dip', () => {
    const sliding = healthy({
      promoter: [58, 59, 60, 61, 62].map((pct, i) => ({ quarterEnd: FIVE_QUARTERS[i], pct })),
    });
    expect(statusOf(sliding, 'promoter_trend').status).toBe('fail');
    const dip = healthy({
      promoter: [59.5, 60, 60, 60, 60].map((pct, i) => ({ quarterEnd: FIVE_QUARTERS[i], pct })),
    });
    expect(statusOf(dip, 'promoter_trend').status).toBe('pass');
  });

  it('does not average or compare years across a missing one (#930)', () => {
    const d = healthy({ annual: [0, 1, 3, 4, 5, 6].map((b) => year(b)) });
    for (const id of ['roce', 'fcf', 'growth_consistency']) expect(statusOf(d, id).status).toBe('unknown');
    expect(runScreen(d, cfg).eligible).toBe(false);
  });

  it('marks promoter trend unknown when a quarter is missing (#929)', () => {
    const dates = ['2026-09-30', '2026-06-30', '2025-12-31', '2025-09-30', '2025-06-30'];
    const g = statusOf(healthy({ promoter: dates.map((quarterEnd) => ({ quarterEnd, pct: 60 })) }), 'promoter_trend');
    expect(g.status).toBe('unknown');
    expect(g.detail).toMatch(/quarter is missing/i);
  });

  it('judges a half-yearly filer on its filings and says so (#929)', () => {
    const dates = ['2026-09-30', '2026-03-31', '2025-09-30', '2025-03-31', '2024-09-30'];
    const g = statusOf(healthy({ promoter: [58, 59, 60, 61, 62].map((pct, i) => ({ quarterEnd: dates[i], pct })) }), 'promoter_trend');
    expect(g.status).toBe('fail');
    expect(g.detail).toBe('Over the last 4 half-yearly filings.');
    expect(g.threshold).toMatch(/every half-year for 4 half-years/);
  });

  it('marks promoter trend unknown with too little history', () => {
    expect(statusOf(healthy({ promoter: [{ quarterEnd: 'x', pct: 60 }] }), 'promoter_trend').status).toBe('unknown');
  });

  it('fails an expensive P/E versus own history and passes a cheap one', () => {
    // healthy historic P/E is 15 every year
    expect(statusOf(healthy({ currentPe: 30 }), 'valuation').status).toBe('fail');
    expect(statusOf(healthy({ currentPe: 12 }), 'valuation').status).toBe('pass');
  });

  it('marks valuation unknown without enough P/E points or with negative P/E', () => {
    const sparse = healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, { priceAtYearEnd: null })) });
    expect(statusOf(sparse, 'valuation').status).toBe('unknown');
    expect(statusOf(healthy({ currentPe: -3 }), 'valuation').status).toBe('unknown');
  });

  it('rejects stale data', () => {
    const r = runScreen(healthy({ asOf: '2028-06-01' }), cfg);
    expect(r.gates.find((g) => g.id === 'data_fresh')!.status).toBe('fail');
    expect(r.eligible).toBe(false);
  });

  it('rejects a missing fiscal year', () => {
    const years = [0, 1, 3, 4, 5].map((b) => year(b));
    const r = runScreen(healthy({ annual: years }), cfg);
    expect(r.gates.find((g) => g.id === 'data_complete')!.status).toBe('fail');
  });

  it('flags — but does not block on — sources that disagree', () => {
    const r = runScreen(healthy({ reportedRocePct: 60 }), cfg);
    expect(r.flags.join(' ')).toMatch(/sources may disagree/);
    expect(r.eligible).toBe(true);
  });

  it('takes thresholds from config', () => {
    const strict = { ...cfg, minAvgRocePct: 95 };
    expect(runScreen(healthy(), strict).gates.find((g) => g.id === 'roce')!.status).toBe('fail');
  });
});

describe('helpers', () => {
  it('median handles odd, even and empty', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it('deriveRoce uses (PBT+interest)/(equity+reserves+borrowings)', () => {
    expect(deriveRoce(year(0, { profitBeforeTax: 100, interest: 20, equityCapital: 100, reserves: 400, borrowings: 100 }))).toBeCloseTo(20);
    expect(deriveRoce(year(0, { interest: null }))).toBeNull();
  });
});
