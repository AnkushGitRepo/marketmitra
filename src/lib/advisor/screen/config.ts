// Every threshold of the quality screen lives here — change a number, change
// the screen. Nothing else in the codebase hard-codes a gate value.
export interface ScreenConfig {
  /** Gate 1: average of the last `roceYears` derived ROCE values, in %. */
  minAvgRocePct: number;
  /** Gate 1 (lenders): average of the last `roceYears` derived ROE values, in % (#931). */
  minAvgLenderRoePct: number;
  roceYears: number;
  /** Gate 2: borrowings ÷ (equity capital + reserves). */
  maxDebtToEquity: number;
  /** Per-sector override of maxDebtToEquity (sector names as the API returns them). */
  debtToEquityBySector: Record<string, number>;
  /** Sectors where D/E is not judged as a whole; lenders are exempt under any sector (see `isDebtExempt`). */
  debtToEquityExemptSectors: string[];
  /** Matches the industry (or, without one, the sector) of a lender. Deposits are not in the
   * capital figures, so ROCE is skipped for them. The sources name these differently. */
  lenderIndustryPattern: RegExp;
  /** Gate 3: years of positive free cash flow needed out of `fcfWindowYears`. */
  minPositiveFcfYears: number;
  fcfWindowYears: number;
  /** Gate 4: tolerated down years (revenue; profit) in the last `growthWindowYears` changes. */
  maxDownYears: number;
  growthWindowYears: number;
  /** Gate 5: promoter pledge ceiling, % of promoter holding. */
  maxPromoterPledgePct: number;
  /** Gate 6: fail if promoter holding fell in each of the last N quarters and by at least minTotalDropPts. */
  promoterDeclineQuarters: number;
  promoterMinTotalDropPts: number;
  /** Gate 7: current P/E must be ≤ median historical P/E × this factor (1 = at or below the median). */
  valuationMedianFactor: number;
  valuationYears: number;
  minValuationPoints: number;
  /** Data sanity. */
  maxDataAgeMonths: number;
  /** Derived vs reported ROCE disagreement (percentage points) that raises a warning flag. */
  roceCrossCheckTolerancePts: number;
}

export const DEFAULT_SCREEN_CONFIG: ScreenConfig = {
  minAvgRocePct: 15,
  minAvgLenderRoePct: 10,
  roceYears: 5,
  maxDebtToEquity: 0.5,
  debtToEquityBySector: {},
  debtToEquityExemptSectors: ['Financial Services'],
  lenderIndustryPattern: /\bbanks?\b|non[ -]?banking|\bnbfc\b|housing finance|mortgage|micro ?finance|credit services|financial institution|^finance$/i,
  minPositiveFcfYears: 4,
  fcfWindowYears: 5,
  maxDownYears: 1,
  growthWindowYears: 5,
  maxPromoterPledgePct: 5,
  promoterDeclineQuarters: 4,
  promoterMinTotalDropPts: 1,
  valuationMedianFactor: 1,
  valuationYears: 5,
  minValuationPoints: 3,
  maxDataAgeMonths: 15,
  roceCrossCheckTolerancePts: 8,
};
