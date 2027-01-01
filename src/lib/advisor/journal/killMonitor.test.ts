import { describe, expect, it } from 'vitest';
import { healthy, year } from '../screen/fixtures';
import type { AnnualYear } from '../screen/types';
import { evaluateKill, killKey, seriesFor, type KillRule } from './killMonitor';

const rule = (over: Partial<KillRule> = {}): KillRule => ({
  metric: 'roce_pct', operator: '<', threshold: 12, consecutivePeriods: 2, periodUnit: 'year', ...over,
});
const quarters = (...rows: Array<[string, number]>) => rows.map(([quarterEnd, pct]) => ({ quarterEnd, pct }));
const weak = (n: number) => [0, 1, 2, 3, 4, 5].map((b) => year(b, b < n ? { profitBeforeTax: 40 } : {}));

describe('evaluateKill', () => {
  it('fires when the breach lasts the required number of periods', () => {
    const r = evaluateKill(rule(), healthy({ annual: weak(2) }));
    expect(r.status).toBe('fired');
    expect(r.observed).toHaveLength(2);
  });
  it('does not fire for a single bad year when two are required', () => {
    expect(evaluateKill(rule(), healthy({ annual: weak(1) })).status).toBe('ok');
  });
  it('does not fire for a healthy company', () => {
    expect(evaluateKill(rule(), healthy()).status).toBe('ok');
  });
  it('is unknown — never fired — when data is missing', () => {
    const d = healthy({ annual: [year(0, { interest: null }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });
    expect(evaluateKill(rule(), d).status).toBe('unknown');
  });
  it('is unknown when the unit does not match the metric', () => {
    expect(evaluateKill(rule({ periodUnit: 'quarter' }), healthy()).status).toBe('unknown');
  });
  it('handles debt/equity above a ceiling', () => {
    const d = healthy({ annual: [year(0, { borrowings: 900 }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });
    expect(evaluateKill(rule({ metric: 'debt_to_equity', operator: '>', threshold: 0.8, consecutivePeriods: 1 }), d).status).toBe('fired');
  });
  describe('debt/equity with negative net worth', () => {
    const ceiling = (over: Partial<KillRule> = {}) =>
      rule({ metric: 'debt_to_equity', operator: '>', threshold: 0.8, consecutivePeriods: 1, ...over });
    const negative = { reserves: -200 }; // equity capital 50, so net worth is -150
    const company = (...latest: Array<Partial<AnnualYear>>) =>
      healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, latest[b] ?? {})) });

    it('breaches a ceiling, and says so instead of giving a ratio', () => {
      const r = evaluateKill(ceiling(), company(negative));
      expect(r.status).toBe('fired');
      expect(r.observed).toEqual(['negative net worth']);
      expect(r.detail).toMatch(/net worth was negative/i);
    });
    it('does not need the borrowings figure to know net worth is negative', () => {
      expect(evaluateKill(ceiling(), company({ ...negative, borrowings: null })).status).toBe('fired');
    });
    it('treats zero net worth as a breach too, without calling it negative', () => {
      const r = evaluateKill(ceiling(), company({ reserves: -50 }));
      expect(r.status).toBe('fired');
      expect(r.observed).toEqual(['zero net worth']);
      expect(r.detail).toMatch(/net worth was zero/i);
    });
    it('counts as a breached year alongside a ratio above the ceiling', () => {
      const r = evaluateKill(ceiling({ consecutivePeriods: 2 }), company(negative, { borrowings: 1400 }));
      expect(r.status).toBe('fired');
      expect(r.observed).toEqual(['negative net worth', 2]);
    });
    it('does not fire a multi-year criterion when another year is within the ceiling', () => {
      expect(evaluateKill(ceiling({ consecutivePeriods: 2 }), company(negative)).status).toBe('ok');
    });
    it('stays unknown when another year in the window is missing', () => {
      const d = company(negative, { reserves: null });
      expect(evaluateKill(ceiling({ consecutivePeriods: 2 }), d).status).toBe('unknown');
    });
    it('is never "below" a floor', () => {
      expect(evaluateKill(ceiling({ operator: '<' }), company(negative)).status).toBe('ok');
    });
    it('is still not judged for lenders', () => {
      const d = { ...company(negative), sector: 'Financial Services', industry: 'Private Sector Bank' };
      expect(evaluateKill(ceiling(), d).status).toBe('unknown');
    });
  });
  describe('ROCE with no capital employed (#900)', () => {
    const floor = (over: Partial<KillRule> = {}) => rule({ consecutivePeriods: 1, ...over });
    // Equity capital 50, borrowings 100: capital employed is -250. Interest is 10.
    const wiped = { reserves: -400 };
    const lossMaking = { ...wiped, profitBeforeTax: -80 };
    const company = (...latest: Array<Partial<AnnualYear>>) =>
      healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, latest[b] ?? {})) });

    it('breaches a floor when there is also an operating loss', () => {
      const r = evaluateKill(floor(), company(lossMaking));
      expect(r.status).toBe('fired');
      expect(r.observed).toEqual(['operating loss with no capital employed']);
      expect(r.detail).toMatch(/operating loss with no capital employed/i);
    });
    it('counts zero capital employed the same way', () => {
      expect(evaluateKill(floor(), company({ reserves: -150, profitBeforeTax: -80 })).status).toBe('fired');
    });
    it('is never "above" a ceiling', () => {
      expect(evaluateKill(floor({ operator: '>' }), company(lossMaking)).status).toBe('ok');
    });
    it('stays unknown when the business still earns an operating profit, or breaks even', () => {
      expect(evaluateKill(floor(), company(wiped)).status).toBe('unknown');
      expect(evaluateKill(floor({ operator: '>' }), company(wiped)).status).toBe('unknown');
      expect(evaluateKill(floor(), company({ ...wiped, profitBeforeTax: -10 })).status).toBe('unknown');
    });
    it('stays unknown without the borrowings figure', () => {
      expect(evaluateKill(floor(), company({ ...lossMaking, borrowings: null })).status).toBe('unknown');
    });
    it('stays unknown for lenders, whose deposits are not in the capital figure', () => {
      const d = { ...company(lossMaking), sector: 'Financial Services', industry: 'Housing Finance Company' };
      expect(evaluateKill(floor(), d).status).toBe('unknown');
    });
    it('counts as a breached year alongside a ROCE below the floor', () => {
      const r = evaluateKill(floor({ consecutivePeriods: 2 }), company(lossMaking, { profitBeforeTax: 40 }));
      expect(r.status).toBe('fired');
      expect(r.observed[0]).toBe('operating loss with no capital employed');
      expect(r.observed[1]).toBeCloseTo(6.25);
    });
  });
  describe('net profit growth from a loss or break-even (#900)', () => {
    const floor = (over: Partial<KillRule> = {}) =>
      rule({ metric: 'net_profit_growth_pct', threshold: 0, consecutivePeriods: 1, ...over });
    /** Net profit, newest first. */
    const profits = (...values: number[]) =>
      healthy({ annual: [0, 1, 2, 3, 4, 5].map((b) => year(b, b < values.length ? { netProfit: values[b] } : {})) });

    it('breaches a floor of zero or more when the loss widens', () => {
      for (const threshold of [0, 15]) {
        const r = evaluateKill(floor({ threshold }), profits(-101, -100));
        expect(r.status).toBe('fired');
        expect(r.observed).toEqual(['loss widened']);
      }
      expect(evaluateKill(floor(), profits(-101, -100)).detail).toMatch(/loss widened/i);
    });
    it('breaches a negative floor only when the loss widened by more than that', () => {
      expect(evaluateKill(floor({ threshold: -20 }), profits(-150, -100)).status).toBe('fired');
      expect(evaluateKill(floor({ threshold: -20 }), profits(-110, -100)).status).toBe('unknown');
    });
    it('does not judge a floor below -100% on a widening loss', () => {
      expect(evaluateKill(floor({ threshold: -150 }), profits(-900, -100)).status).toBe('unknown');
    });
    it('breaches when break-even turns into a loss', () => {
      const r = evaluateKill(floor(), profits(-5, 0));
      expect(r.status).toBe('fired');
      expect(r.observed).toEqual(['loss after break-even']);
      expect(evaluateKill(floor({ threshold: -20 }), profits(-5, 0)).status).toBe('unknown');
    });
    it('a widening loss is never "above" a ceiling', () => {
      expect(evaluateKill(floor({ operator: '>' }), profits(-200, -100)).status).toBe('ok');
      expect(evaluateKill(floor({ operator: '>' }), profits(-5, 0)).status).toBe('ok');
      expect(evaluateKill(floor({ operator: '>', threshold: -20 }), profits(-110, -100)).status).toBe('unknown');
    });
    it('a turnaround is not below a floor', () => {
      for (const prior of [-100, 0]) {
        const r = evaluateKill(floor({ threshold: 15 }), profits(50, prior));
        expect(r.status).toBe('ok');
        expect(r.observed).toEqual(['turned to profit']);
      }
    });
    it('a turnaround has no rate to put against a ceiling', () => {
      expect(evaluateKill(floor({ operator: '>', threshold: 50 }), profits(50, -100)).status).toBe('unknown');
    });
    it('stays unknown for a narrowing, unchanged or erased loss, and for break-even twice', () => {
      for (const d of [profits(-50, -100), profits(-100, -100), profits(0, -100), profits(0, 0)]) {
        expect(evaluateKill(floor(), d).status).toBe('unknown');
        expect(evaluateKill(floor({ operator: '>' }), d).status).toBe('unknown');
      }
    });
    it('applies to lenders too: a widening loss means the same for them', () => {
      expect(evaluateKill(floor(), { ...profits(-200, -100), sector: 'Financial Services' }).status).toBe('fired');
    });
    it('fires a multi-year criterion across a swing into loss and a widening loss', () => {
      const r = evaluateKill(floor({ consecutivePeriods: 2 }), profits(-200, -100, 100));
      expect(r.status).toBe('fired');
      expect(r.observed).toEqual(['loss widened', -200]);
    });
    it('does not fire when another year in the window was a turnaround', () => {
      const mixed = evaluateKill(floor({ consecutivePeriods: 2 }), profits(120, 100, -50));
      expect(mixed.status).toBe('ok');
      expect(mixed.observed[1]).toBe('turned to profit');
    });
    it('leaves revenue growth from a zero base unknown', () => {
      const d = healthy({ annual: [year(0), year(1, { sales: 0 }), year(2), year(3), year(4), year(5)] });
      expect(evaluateKill(floor({ metric: 'revenue_growth_pct' }), d).status).toBe('unknown');
    });
  });
  it('does not apply a ROCE rule to lenders, and says why (#922)', () => {
    const d = healthy({ sector: 'Financial Services', industry: 'Private Sector Bank', annual: weak(2) });
    const r = evaluateKill(rule(), d);
    expect(r.status).toBe('unknown');
    expect(r.notApplied).toMatch(/deposits/);
    expect(r.detail).toBe(r.notApplied);
  });
  it('still applies a ROCE rule to a financial company that does not lend (#922)', () => {
    const d = healthy({ sector: 'Financial Services', industry: 'Life Insurance', annual: weak(2) });
    expect(evaluateKill(rule(), d).status).toBe('fired');
  });
  it('cannot judge a ROCE rule for a financial company with no industry (#922)', () => {
    const d = healthy({ sector: 'Financial Services', industry: null, annual: weak(2) });
    const r = evaluateKill(rule(), d);
    expect(r.status).toBe('unknown');
    expect(r.notApplied).toBeUndefined();
    expect(r.detail).toMatch(/industry/i);
  });
  it('says why a debt/equity rule is not applied to a lender', () => {
    const d = healthy({ sector: 'Financial Services', industry: 'Private Sector Bank' });
    const r = evaluateKill(rule({ metric: 'debt_to_equity', operator: '>', threshold: 0.8, consecutivePeriods: 1 }), d);
    expect(r.notApplied).toMatch(/debt is the business/i);
  });
  it('cannot judge a debt/equity rule for a financial company with no industry (#931)', () => {
    const d = healthy({ sector: 'Financial Services', industry: null, annual: [year(0, { borrowings: 9000 }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });
    const r = evaluateKill(rule({ metric: 'debt_to_equity', operator: '>', threshold: 0.8, consecutivePeriods: 1 }), d);
    expect(r.status).toBe('unknown');
    expect(r.notApplied).toBeUndefined();
    expect(r.detail).toMatch(/industry/i);
  });
  it('debt/equity is not judged for lenders, whose debt is the business', () => {
    const d = healthy({ sector: 'Financial Services', industry: 'Private Sector Bank', annual: [year(0, { borrowings: 9000 }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });
    const r = rule({ metric: 'debt_to_equity', operator: '>', threshold: 0.8, consecutivePeriods: 1 });
    expect(evaluateKill(r, d).status).toBe('unknown');
  });
  describe('debt/equity and the stored sector (#936)', () => {
    const leveraged = (sector: string, industry: string | null) =>
      healthy({ sector, industry, annual: [year(0, { borrowings: 9000 }), ...[1, 2, 3, 4, 5].map((b) => year(b))] });
    const ceiling = () => rule({ metric: 'debt_to_equity', operator: '>', threshold: 0.8, consecutivePeriods: 1 });

    it.each([
      ['Banks', 'Private Sector Bank'],
      ['Banks', null],
      ['Finance', 'Housing Finance Company'],
      ['Finance', null],
    ])('is not applied to a lender under sector %s, industry %s', (sector, industry) => {
      const r = evaluateKill(ceiling(), leveraged(sector, industry));
      expect(r.status).toBe('unknown');
      expect(r.notApplied).toMatch(/debt is the business/i);
    });

    it.each(['Holding Company', 'Asset Management Company'])('still fires for %s under sector Finance', (industry) => {
      expect(evaluateKill(ceiling(), leveraged('Finance', industry)).status).toBe('fired');
    });
  });
  it('pledge: fires above the ceiling, unknown when no source supplies it', () => {
    const r = rule({ metric: 'promoter_pledge_pct', operator: '>', threshold: 10, consecutivePeriods: 1, periodUnit: 'quarter' });
    expect(evaluateKill(r, healthy({ promoterPledgePct: 15 })).status).toBe('fired');
    expect(evaluateKill(r, healthy({ promoterPledgePct: 3 })).status).toBe('ok');
    expect(evaluateKill(r, healthy({ promoterPledgePct: null })).status).toBe('unknown');
  });
  it('promoter holding below a floor over quarters', () => {
    const d = healthy({ promoter: quarters(['2026-09-30', 40], ['2026-06-30', 41], ['2026-03-31', 42]) });
    expect(evaluateKill(rule({ metric: 'promoter_holding_pct', consecutivePeriods: 2, threshold: 45, periodUnit: 'quarter' }), d).status).toBe('fired');
  });
  it('does not read the quarters either side of a missing one as consecutive (#929)', () => {
    const d = healthy({ promoter: quarters(['2026-09-30', 40], ['2026-03-31', 41], ['2025-12-31', 42]) });
    const floor = (consecutivePeriods: number) =>
      evaluateKill(rule({ metric: 'promoter_holding_pct', consecutivePeriods, threshold: 45, periodUnit: 'quarter' }), d);
    const r = floor(2);
    expect(r.status).toBe('unknown');
    expect(r.detail).toMatch(/quarter is missing/i);
    expect(floor(1).status).toBe('fired');
  });
  it('fires across half-yearly filings and names them so (#929)', () => {
    const floor = (consecutivePeriods: number, ...rows: Array<[string, number]>) =>
      evaluateKill(
        rule({ metric: 'promoter_holding_pct', consecutivePeriods, threshold: 45, periodUnit: 'quarter' }),
        healthy({ promoter: quarters(...rows) }),
      );
    const r = floor(2, ['2026-09-30', 40], ['2026-03-31', 41]);
    expect(r.status).toBe('fired');
    expect(r.detail).toMatch(/last 2 half-yearly filing/);
    const gappy = floor(3, ['2026-09-30', 40], ['2026-03-31', 41], ['2025-03-31', 42]);
    expect(gappy.status).toBe('unknown');
    expect(gappy.detail).toMatch(/half-yearly shareholding filing is missing/i);
  });
  it('revenue growth is computed year on year', () => {
    const d = healthy({ annual: [year(0, { sales: 900 }), year(1, { sales: 1000 }), year(2, { sales: 1100 }), year(3), year(4), year(5)] });
    const s = seriesFor('revenue_growth_pct', d);
    expect(s.values[0]).toBeCloseTo(-10);
    expect(evaluateKill(rule({ metric: 'revenue_growth_pct', threshold: 0, consecutivePeriods: 1 }), d).status).toBe('fired');
  });
  it('free cash flow negative two years running', () => {
    const d = healthy({ annual: [year(0, { freeCashFlow: -1 }), year(1, { freeCashFlow: -2 }), ...[2, 3, 4, 5].map((b) => year(b))] });
    expect(evaluateKill(rule({ metric: 'free_cash_flow_cr', threshold: 0 }), d).status).toBe('fired');
  });
});

describe('a missing fiscal year (#923)', () => {
  /** Rows for the given years back from FY2026, newest first; a skipped number is a missing year. */
  const company = (backs: number[], over: Partial<AnnualYear> = {}) =>
    healthy({ annual: backs.map((b) => year(b, over)) });

  it('is not a consecutive breach', () => {
    const r = evaluateKill(rule(), company([0, 2, 3, 4], { profitBeforeTax: 40 }));
    expect(r.status).toBe('unknown');
    expect(r.detail).toMatch(/fiscal year is missing/i);
  });
  it('gives no growth across the gap', () => {
    const d = healthy({ annual: [year(0, { sales: 500, netProfit: -200 }), year(2, { netProfit: -100 }), year(3)] });
    for (const metric of ['revenue_growth_pct', 'net_profit_growth_pct'] as const) {
      expect(seriesFor(metric, d).values).toEqual([]);
      expect(evaluateKill(rule({ metric, threshold: 0, consecutivePeriods: 1 }), d).status).toBe('unknown');
    }
  });
  it('needs one more unbroken row than periods for growth', () => {
    const d = company([0, 1, 3, 4], { sales: 1000 });
    const growth = (consecutivePeriods: number) =>
      evaluateKill(rule({ metric: 'revenue_growth_pct', threshold: 5, consecutivePeriods }), d);
    expect(growth(1).status).toBe('fired');
    expect(growth(2).status).toBe('unknown');
  });
  it('still judges the unbroken years newer than the gap', () => {
    const d = company([0, 1, 3], { profitBeforeTax: 40 });
    expect(evaluateKill(rule(), d).status).toBe('fired');
  });
});

describe('killKey', () => {
  it('is stable and distinguishes criteria', () => {
    expect(killKey(rule())).toBe(killKey(rule()));
    expect(killKey(rule())).not.toBe(killKey(rule({ threshold: 10 })));
  });
});
