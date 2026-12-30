import type { AnnualYear, PromoterPoint, ScreenData } from './types';

// Raw API row shapes (a structural subset of the fundamentals-api responses).
export interface RawLineItem {
  label: string;
  period_type: string;
  period_end: string;
  value: string | null;
}
export interface RawRatio {
  name: string;
  value: string | null;
}
export interface RawShareholding {
  category: string;
  percentage: string;
  quarter_end: string;
}
export interface RawPrice {
  trade_date: string;
  close: string | null;
}

export interface RawScreenInputs {
  symbol: string;
  sector: string | null;
  industry: string | null;
  asOf: string;
  profitAndLoss: RawLineItem[];
  balanceSheet: RawLineItem[];
  cashFlow: RawLineItem[];
  ratios: RawRatio[];
  shareholding: RawShareholding[];
  prices: RawPrice[];
}

// The sources spell the same line differently across companies and years.
const ALIASES = {
  sales: ['Sales', 'Revenue from Operations'],
  netProfit: ['Net Profit'],
  profitBeforeTax: ['Profit before tax', 'Profit Before Tax'],
  interest: ['Interest'],
  eps: ['EPS in Rs'],
  borrowings: ['Borrowings'],
  equityCapital: ['Equity Capital'],
  reserves: ['Reserves'],
  freeCashFlow: ['Free Cash Flow'],
} as const;

const toNum = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function pick(items: RawLineItem[], aliases: readonly string[], periodEnd: string): number | null {
  for (const label of aliases) {
    const hit = items.find((i) => i.label === label && i.period_end === periodEnd && i.period_type === 'annual');
    const n = toNum(hit?.value);
    if (n !== null) return n;
  }
  return null;
}

/** Closing price on the last trading day on/before `isoDate` (within 10 days). */
export function priceOnOrBefore(prices: RawPrice[], isoDate: string): number | null {
  let best: RawPrice | null = null;
  for (const p of prices) {
    if (p.trade_date <= isoDate && (best === null || p.trade_date > best.trade_date)) best = p;
  }
  if (!best) return null;
  const gapDays = (Date.parse(isoDate) - Date.parse(best.trade_date)) / 86_400_000;
  return gapDays <= 10 ? toNum(best.close) : null;
}

const monthNumber = (isoDate: string): number => Number(isoDate.slice(0, 4)) * 12 + Number(isoDate.slice(5, 7));

/** The fiscal year ends among the annual period ends, newest first. A company can change its year end, so no single
 * month is required (#930). Ends on the commoner month are taken first, and any other must be at least a year from all
 * of those already taken, which leaves out a half-year or other row falling inside a fiscal year. */
function fiscalYearEnds(annualEnds: readonly string[]): string[] {
  const month = (d: string) => d.slice(5, 7);
  const count = (d: string) => annualEnds.filter((e) => month(e) === month(d)).length;
  return [...new Set(annualEnds)]
    .sort((a, b) => count(b) - count(a) || month(a).localeCompare(month(b)) || b.localeCompare(a))
    .reduce<string[]>(
      (kept, end) => (kept.every((k) => Math.abs(monthNumber(k) - monthNumber(end)) >= 12) ? [...kept, end] : kept),
      [],
    )
    .sort()
    .reverse();
}

export function normalizeScreenInputs(raw: RawScreenInputs): ScreenData {
  const ends = fiscalYearEnds(raw.profitAndLoss.filter((i) => i.period_type === 'annual').map((i) => i.period_end));

  const annual: AnnualYear[] = ends.map((periodEnd) => ({
    periodEnd,
    sales: pick(raw.profitAndLoss, ALIASES.sales, periodEnd),
    netProfit: pick(raw.profitAndLoss, ALIASES.netProfit, periodEnd),
    profitBeforeTax: pick(raw.profitAndLoss, ALIASES.profitBeforeTax, periodEnd),
    interest: pick(raw.profitAndLoss, ALIASES.interest, periodEnd),
    eps: pick(raw.profitAndLoss, ALIASES.eps, periodEnd),
    borrowings: pick(raw.balanceSheet, ALIASES.borrowings, periodEnd),
    equityCapital: pick(raw.balanceSheet, ALIASES.equityCapital, periodEnd),
    reserves: pick(raw.balanceSheet, ALIASES.reserves, periodEnd),
    freeCashFlow: pick(raw.cashFlow, ALIASES.freeCashFlow, periodEnd),
    priceAtYearEnd: priceOnOrBefore(raw.prices, periodEnd),
  }));

  const promoter: PromoterPoint[] = raw.shareholding
    .filter((s) => s.category === 'Promoters')
    .map((s) => ({ quarterEnd: s.quarter_end, pct: Number(s.percentage) }))
    .filter((p) => Number.isFinite(p.pct))
    .sort((a, b) => b.quarterEnd.localeCompare(a.quarterEnd));

  const ratio = (name: string) => toNum(raw.ratios.find((r) => r.name === name)?.value);
  return {
    symbol: raw.symbol,
    sector: raw.sector,
    industry: raw.industry,
    asOf: raw.asOf,
    annual,
    promoter,
    reportedRocePct: ratio('ROCE'),
    currentPe: ratio('Stock P/E'),
    promoterPledgePct: null,
  };
}
