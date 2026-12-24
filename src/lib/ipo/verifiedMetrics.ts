// Deterministic IPO arithmetic for the /ipo skill (#540): subscription sanity check and valuation maths,
// so the model never does them in its head. Pure functions: no clock, no network, no mutation of inputs.

/** Rounding slack when a published total sits exactly on a category multiple (aggregators round to 2 dp). */
const RANGE_TOLERANCE = 0.005;
const NOT_DISCLOSED = 'Not disclosed in retrieved snippets';
const NOT_ADVICE = 'Computed from the figures supplied, not investment advice.';

type Num = number | null | undefined;

export interface SubscriptionInput {
  readonly qib?: Num;
  readonly nii?: Num;
  readonly retail?: Num;
  readonly total?: Num;
  /** ISO timestamp (or date) the category multiples were read. */
  readonly categories_as_of?: string | null;
  /** ISO timestamp (or date) the total multiple was read. */
  readonly total_as_of?: string | null;
}

export type SubscriptionStatus = 'ok' | 'corrupted_total' | 'timestamp_mismatch' | 'insufficient_data';

export interface SubscriptionCheck {
  readonly status: SubscriptionStatus;
  readonly min: number | null;
  readonly max: number | null;
  /** The total, only when it passed every check; otherwise null and the model reports categories alone. */
  readonly reportable_total: number | null;
  readonly flags: readonly string[];
}

export interface ValuationInput {
  readonly upper_price?: Num;
  /** Post-issue shares outstanding, in crore. */
  readonly post_issue_shares_cr?: Num;
  /** A market cap the source states; used only when price and shares are not both supplied. */
  readonly stated_market_cap_cr?: Num;
  /** Latest full-year revenue from operations, ₹ crore. */
  readonly revenue_cr?: Num;
  /** Latest full-year reported PAT, ₹ crore (negative when loss-making). */
  readonly pat_cr?: Num;
  readonly borrowings_cr?: Num;
  readonly cash_cr?: Num;
  readonly net_worth_cr?: Num;
  readonly contingent_liabilities_cr?: Num;
}

export interface ValuationResult {
  readonly post_issue_market_cap_cr: number | null;
  readonly enterprise_value_cr: number | null;
  readonly price_to_sales: number | null;
  readonly ev_to_sales: number | null;
  readonly pe: number | null;
  readonly pe_label: string;
  readonly contingent_liability_to_net_worth_pct: number | null;
}

export interface IpoMetricsInput {
  readonly subscription?: SubscriptionInput;
  readonly valuation?: ValuationInput;
}

export interface IpoMetricsResult {
  readonly subscription: SubscriptionCheck | null;
  readonly valuation: ValuationResult | null;
  readonly note: string;
}

function isNum(v: Num): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Two decimals, so the model copies a clean figure rather than float noise. */
function round2(v: number | null): number | null {
  return v === null ? null : Math.round(v * 100) / 100;
}

function ratio(numerator: Num, denominator: Num): number | null {
  if (!isNum(numerator) || !isNum(denominator) || denominator <= 0) return null;
  return numerator / denominator;
}

function day(ts: string | null | undefined): string | null {
  const m = ts?.trim().match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : null;
}

/** Does the total sit inside the min–max of the QIB / NII / Retail multiples, read on the same day? */
export function checkSubscription(input: SubscriptionInput): SubscriptionCheck {
  const cats = [input.qib, input.nii, input.retail];
  if (!cats.every(isNum)) {
    return {
      status: 'insufficient_data',
      min: null,
      max: null,
      reportable_total: null,
      flags: ['A QIB, NII or Retail multiple is missing, so the total cannot be verified. Report only the categories you have, with their timestamp.'],
    };
  }
  const min = Math.min(...cats);
  const max = Math.max(...cats);
  const flags: string[] = [];

  const catDay = day(input.categories_as_of);
  const totalDay = day(input.total_as_of);
  if (catDay && totalDay && catDay !== totalDay) {
    return {
      status: 'timestamp_mismatch',
      min,
      max,
      reportable_total: null,
      flags: [`Category multiples are from ${catDay} but the total is from ${totalDay}. Do not mix days; report one consistent set.`],
    };
  }
  if (!catDay || !totalDay) {
    flags.push('A timestamp is missing, so the total and categories cannot be confirmed as the same day. State the source and time you read them.');
  }

  if (!isNum(input.total)) {
    return { status: 'ok', min, max, reportable_total: null, flags: [...flags, 'No total supplied; report the category multiples only.'] };
  }
  if (input.total < min - RANGE_TOLERANCE || input.total > max + RANGE_TOLERANCE) {
    return {
      status: 'corrupted_total',
      min,
      max,
      reportable_total: null,
      flags: [`Total ${input.total}x is outside the category range ${min}x–${max}x, which is impossible. Discard it and report the verified categories with their timestamp.`],
    };
  }
  return { status: 'ok', min, max, reportable_total: input.total, flags };
}

function peLabel(pat: Num, pe: number | null): string {
  if (!isNum(pat)) return NOT_DISCLOSED;
  if (pat < 0) return 'N/A (Loss-making)';
  if (pat === 0) return 'N/A (zero PAT)';
  if (pe === null) return 'N/A (no market cap)';
  return `${pe.toFixed(1)}x`;
}

/** Market cap, EV, P/S, EV/Sales, P/E and contingent-liability cover. Anything uncomputable is null, never NaN. */
export function computeValuation(input: ValuationInput): ValuationResult {
  const fromShares =
    isNum(input.upper_price) && isNum(input.post_issue_shares_cr) ? input.upper_price * input.post_issue_shares_cr : null;
  const marketCap = fromShares ?? (isNum(input.stated_market_cap_cr) ? input.stated_market_cap_cr : null);

  const ev =
    marketCap !== null && isNum(input.borrowings_cr) && isNum(input.cash_cr)
      ? marketCap + input.borrowings_cr - input.cash_cr
      : null;
  const pe = isNum(input.pat_cr) && input.pat_cr > 0 ? ratio(marketCap, input.pat_cr) : null;
  const contingent = ratio(input.contingent_liabilities_cr, input.net_worth_cr);

  return {
    post_issue_market_cap_cr: round2(marketCap),
    enterprise_value_cr: round2(ev),
    price_to_sales: round2(ratio(marketCap, input.revenue_cr)),
    ev_to_sales: round2(ratio(ev, input.revenue_cr)),
    pe: round2(pe),
    pe_label: peLabel(input.pat_cr, pe),
    contingent_liability_to_net_worth_pct: round2(contingent === null ? null : contingent * 100),
  };
}

export function validateIpoMetrics(input: IpoMetricsInput): IpoMetricsResult {
  return {
    subscription: input.subscription ? checkSubscription(input.subscription) : null,
    valuation: input.valuation ? computeValuation(input.valuation) : null,
    note: NOT_ADVICE,
  };
}
