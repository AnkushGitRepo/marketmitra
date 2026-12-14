import { describe, expect, it } from 'vitest';
import {
  checkSubscription,
  computeValuation,
  validateIpoMetrics,
} from './verifiedMetrics';

describe('checkSubscription', () => {
  it('accepts a total inside the category range at the same timestamp', () => {
    const r = checkSubscription({
      qib: 4.2,
      nii: 2.1,
      retail: 1.4,
      total: 2.6,
      categories_as_of: '2026-12-12T17:00:00+05:30',
      total_as_of: '2026-12-12T17:30:00+05:30',
    });
    expect(r.status).toBe('ok');
    expect(r.min).toBe(1.4);
    expect(r.max).toBe(4.2);
    expect(r.reportable_total).toBe(2.6);
    expect(r.flags).toEqual([]);
  });

  it('discards a total above the highest category', () => {
    const r = checkSubscription({ qib: 1.1, nii: 0.9, retail: 1.5, total: 6.3 });
    expect(r.status).toBe('corrupted_total');
    expect(r.reportable_total).toBeNull();
    expect(r.flags.join(' ')).toMatch(/outside/i);
  });

  it('discards a total below the lowest category', () => {
    const r = checkSubscription({ qib: 3, nii: 2, retail: 2.5, total: 0.4 });
    expect(r.status).toBe('corrupted_total');
    expect(r.reportable_total).toBeNull();
  });

  it('tolerates rounding at the edge of the range', () => {
    const r = checkSubscription({ qib: 2, nii: 1, retail: 1.5, total: 2.004 });
    expect(r.status).toBe('ok');
  });

  it('flags a day mismatch between categories and total and withholds the total', () => {
    const r = checkSubscription({
      qib: 0,
      nii: 0.4,
      retail: 0.8,
      total: 0.5,
      categories_as_of: '2026-12-11T17:00:00+05:30',
      total_as_of: '2026-12-12T17:00:00+05:30',
    });
    expect(r.status).toBe('timestamp_mismatch');
    expect(r.reportable_total).toBeNull();
  });

  it('reports insufficient data when a category is missing', () => {
    const r = checkSubscription({ qib: 2, nii: null, retail: 1, total: 1.5 });
    expect(r.status).toBe('insufficient_data');
    expect(r.reportable_total).toBeNull();
  });

  it('treats a timestamp only on one side as unverifiable, not a mismatch', () => {
    const r = checkSubscription({ qib: 2, nii: 1, retail: 1.5, total: 1.6, categories_as_of: '2026-12-12' });
    expect(r.status).toBe('ok');
    expect(r.flags.join(' ')).toMatch(/timestamp/i);
  });

  it('does not mutate its input', () => {
    const input = Object.freeze({ qib: 1, nii: 2, retail: 3, total: 2 });
    expect(() => checkSubscription(input)).not.toThrow();
  });
});

describe('computeValuation', () => {
  // Atomberg Technologies, upper band ₹127; ~54.87 crore post-issue shares.
  const base = { upper_price: 127, post_issue_shares_cr: 54.87, revenue_cr: 1293 };

  it('computes market cap and price to sales', () => {
    const v = computeValuation(base);
    expect(v.post_issue_market_cap_cr).toBeCloseTo(6968.5, 0);
    expect(v.price_to_sales).toBeCloseTo(5.39, 2);
  });

  it('marks P/E as loss-making when PAT is negative', () => {
    const v = computeValuation({ ...base, pat_cr: -12.4 });
    expect(v.pe).toBeNull();
    expect(v.pe_label).toBe('N/A (Loss-making)');
  });

  it('computes P/E when profitable', () => {
    const v = computeValuation({ ...base, pat_cr: 100 });
    expect(v.pe).toBeCloseTo(69.69, 1);
    expect(v.pe_label).toBe('69.7x');
  });

  it('marks P/E not computable when PAT is not supplied', () => {
    const v = computeValuation(base);
    expect(v.pe).toBeNull();
    expect(v.pe_label).toBe('Not disclosed in retrieved snippets');
  });

  it('computes enterprise value and EV/Sales from debt and cash', () => {
    const v = computeValuation({ ...base, borrowings_cr: 200, cash_cr: 150 });
    expect(v.enterprise_value_cr).toBeCloseTo(7018.5, 0);
    expect(v.ev_to_sales).toBeCloseTo(5.43, 2);
  });

  it('leaves EV null when debt or cash is missing', () => {
    const v = computeValuation({ ...base, borrowings_cr: 200 });
    expect(v.enterprise_value_cr).toBeNull();
    expect(v.ev_to_sales).toBeNull();
  });

  it('computes contingent liabilities as a percentage of net worth', () => {
    const v = computeValuation({ ...base, contingent_liabilities_cr: 393.81, net_worth_cr: 800 });
    expect(v.contingent_liability_to_net_worth_pct).toBeCloseTo(49.23, 2);
  });

  it('returns nulls, not NaN or Infinity, for zero or missing denominators', () => {
    const v = computeValuation({ upper_price: 127, post_issue_shares_cr: 54.87, revenue_cr: 0, net_worth_cr: 0, contingent_liabilities_cr: 10 });
    expect(v.price_to_sales).toBeNull();
    expect(v.contingent_liability_to_net_worth_pct).toBeNull();
  });

  it('returns nulls when price or shares are missing', () => {
    const v = computeValuation({ revenue_cr: 100 });
    expect(v.post_issue_market_cap_cr).toBeNull();
    expect(v.price_to_sales).toBeNull();
  });

  it('prefers a stated post-issue market cap only when shares are absent', () => {
    expect(computeValuation({ stated_market_cap_cr: 6969, revenue_cr: 1293 }).post_issue_market_cap_cr).toBe(6969);
    const both = computeValuation({ ...base, stated_market_cap_cr: 1 });
    expect(both.post_issue_market_cap_cr).toBeCloseTo(6968.5, 0);
  });
});

describe('validateIpoMetrics', () => {
  it('combines both checks and the advisory-free note', () => {
    const out = validateIpoMetrics({
      subscription: { qib: 1, nii: 2, retail: 3, total: 2 },
      valuation: { upper_price: 100, post_issue_shares_cr: 10, revenue_cr: 500 },
    });
    expect(out.subscription?.status).toBe('ok');
    expect(out.valuation?.price_to_sales).toBeCloseTo(2, 5);
    expect(out.note).toMatch(/not investment advice/i);
  });

  it('works with only one section', () => {
    expect(validateIpoMetrics({}).subscription).toBeNull();
    expect(validateIpoMetrics({}).valuation).toBeNull();
  });
});
