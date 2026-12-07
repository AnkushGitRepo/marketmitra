// Whole-share Stock SIP simulator: integer NSE/BSE shares + cash rollover across instalments.
// Pure, so it tests without DOM or network. Reuses date/XIRR/amount helpers from lib/funds/sip.

import { monthsBefore, xirrPercent } from '@/lib/funds/sip';

export const STOCK_SIP_AMOUNTS = [2_000, 5_000, 10_000, 25_000] as const;
export const STOCK_SIP_YEARS = [1, 3, 5, 10] as const;
export const STOCK_SIP_FREQUENCIES = ['monthly', 'weekly'] as const;
export const STOCK_SIP_STEP_UPS = [0, 10, 15] as const;

export type StockSipFrequency = (typeof STOCK_SIP_FREQUENCIES)[number];

export interface StockPricePoint {
  readonly date: string;
  readonly close: number;
}

export interface StockSipOptions {
  readonly amount: number;
  readonly years: number;
  readonly frequency: StockSipFrequency;
  readonly stepUpPct: number;
}

export interface StockSipPoint {
  readonly date: string;
  readonly invested: number;
  readonly corpusValue: number;
  readonly equityValue: number;
  readonly cashWallet: number;
  readonly stockPrice: number;
  readonly sharesHeld: number;
  readonly sharesBought: number;
  readonly benchmarkCorpusValue: number | null;
}

export interface StockSipResult {
  readonly points: readonly StockSipPoint[];
  readonly instalments: number;
  readonly invested: number;
  readonly value: number;
  readonly equityValue: number;
  readonly uninvestedCash: number;
  readonly shares: number;
  readonly avgBuyPrice: number | null;
  readonly xirr: number | null;
  readonly benchmarkValue: number | null;
  readonly benchmarkXirr: number | null;
  readonly alphaPct: number | null;
  /** Worst peak-to-trough percentage drop in total SIP corpus over the window (<= 0). */
  readonly maxDrawdownPct: number;
}

const DAY_MS = 86_400_000;
const toMs = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const toIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function priceOnOrBefore(series: readonly StockPricePoint[], iso: string): number | null {
  let lo = 0;
  let hi = series.length - 1;
  let found: StockPricePoint | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const point = series[mid] as StockPricePoint;
    if (point.date.slice(0, 10) <= iso) {
      found = point;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found && Number.isFinite(found.close) && found.close > 0 ? found.close : null;
}

function buildSchedule(endIso: string, years: number, frequency: StockSipFrequency): { dates: string[]; yearStarts: string[] } {
  const totalMonths = years * 12;
  const startIso = monthsBefore(endIso, totalMonths);
  const yearStarts = Array.from({ length: years }, (_, k) => monthsBefore(endIso, (years - k) * 12));

  if (frequency === 'monthly') {
    return {
      dates: Array.from({ length: totalMonths }, (_, i) => monthsBefore(endIso, totalMonths - i)),
      yearStarts,
    };
  }

  const endMs = toMs(endIso);
  const dates: string[] = [];
  for (let ms = toMs(startIso); ms < endMs; ms += 7 * DAY_MS) {
    dates.push(toIso(ms));
  }
  return { dates, yearStarts };
}

function yearIndexFor(iso: string, yearStarts: readonly string[]): number {
  let idx = 0;
  for (let k = 1; k < yearStarts.length; k++) {
    if (iso >= (yearStarts[k] as string)) idx = k;
  }
  return idx;
}

function canUseBenchmark(benchmarkSeries: readonly StockPricePoint[] | undefined, startDate: string): benchmarkSeries is readonly StockPricePoint[] {
  if (!benchmarkSeries || benchmarkSeries.length < 2) return false;
  if (benchmarkSeries.some((p) => !Number.isFinite(p.close) || p.close <= 0)) return false;
  return (benchmarkSeries[0] as StockPricePoint).date.slice(0, 10) <= startDate;
}

/**
 * Simulate an Indian whole-share Stock SIP over the trailing `options.years` on split-adjusted closes.
 * Uninvested cash rolls forward into the next instalment until at least one whole share can be bought.
 * Returns null when inputs are invalid or price history is shorter than the requested tenure.
 */
export function simulateStockSip(
  rawSeries: readonly StockPricePoint[],
  options: StockSipOptions,
  benchmarkSeries?: readonly StockPricePoint[],
): StockSipResult | null {
  const { amount, years, frequency, stepUpPct } = options;
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(years) || years < 1) return null;
  if (!Number.isFinite(stepUpPct) || stepUpPct < 0 || stepUpPct > 100) return null;
  if (rawSeries.length < 2) return null;
  if (rawSeries.some((p) => !Number.isFinite(p.close) || p.close <= 0)) return null;

  const first = rawSeries[0] as StockPricePoint;
  const last = rawSeries[rawSeries.length - 1] as StockPricePoint;
  const lastIso = last.date.slice(0, 10);
  const startIso = monthsBefore(lastIso, years * 12);
  if (first.date.slice(0, 10) > startIso) return null;

  const { dates, yearStarts } = buildSchedule(lastIso, years, frequency);
  if (dates.length === 0) return null;

  let benchActive = canUseBenchmark(benchmarkSeries, startIso);
  let benchUnits = 0;
  const benchFlows: { ms: number; amount: number }[] = [];

  const points: StockSipPoint[] = [];
  const stockFlows: { ms: number; amount: number }[] = [];
  let cashWallet = 0;
  let shares = 0;
  let invested = 0;
  let buyCashSpent = 0;

  for (const date of dates) {
    const price = priceOnOrBefore(rawSeries, date);
    if (price === null) return null;

    const yearIdx = yearIndexFor(date, yearStarts);
    const installment = Math.round(amount * (1 + stepUpPct / 100) ** yearIdx);
    invested += installment;
    cashWallet += installment;

    const bought = Math.floor(cashWallet / price);
    if (bought > 0) {
      const spent = bought * price;
      shares += bought;
      cashWallet -= spent;
      buyCashSpent += spent;
    }

    let benchmarkCorpusValue: number | null = null;
    if (benchActive && benchmarkSeries) {
      const benchPrice = priceOnOrBefore(benchmarkSeries, date);
      if (benchPrice === null) {
        benchActive = false;
      } else {
        benchUnits += installment / benchPrice;
        benchmarkCorpusValue = benchUnits * benchPrice;
        benchFlows.push({ ms: toMs(date), amount: -installment });
      }
    }

    const equityValue = shares * price;
    points.push({
      date,
      invested,
      corpusValue: equityValue + cashWallet,
      equityValue,
      cashWallet,
      stockPrice: price,
      sharesHeld: shares,
      sharesBought: bought,
      benchmarkCorpusValue,
    });
    stockFlows.push({ ms: toMs(date), amount: -installment });
  }

  const equityValue = shares * last.close;
  const value = equityValue + cashWallet;
  const lastBenchPrice = benchActive && benchmarkSeries ? priceOnOrBefore(benchmarkSeries, lastIso) : null;
  const benchmarkValue = benchActive && lastBenchPrice !== null ? benchUnits * lastBenchPrice : null;

  points.push({
    date: lastIso,
    invested,
    corpusValue: value,
    equityValue,
    cashWallet,
    stockPrice: last.close,
    sharesHeld: shares,
    sharesBought: 0,
    benchmarkCorpusValue: benchmarkValue,
  });

  stockFlows.push({ ms: toMs(lastIso), amount: value });
  const xirr = xirrPercent(stockFlows, 50);

  let benchmarkXirr: number | null = null;
  if (benchmarkValue !== null && benchFlows.length > 0) {
    benchFlows.push({ ms: toMs(lastIso), amount: benchmarkValue });
    benchmarkXirr = xirrPercent(benchFlows, 50);
  } else if (!benchActive) {
    // Clear partial benchmark points if benchmark broke mid-window.
    for (let i = 0; i < points.length; i++) {
      const p = points[i] as StockSipPoint;
      if (p.benchmarkCorpusValue !== null) {
        points[i] = { ...p, benchmarkCorpusValue: null };
      }
    }
  }

  let peak = 0;
  let worst = 0;
  for (const p of points) {
    peak = Math.max(peak, p.corpusValue);
    if (peak > 0) worst = Math.min(worst, p.corpusValue / peak - 1);
  }

  return {
    points,
    instalments: dates.length,
    invested,
    value,
    equityValue,
    uninvestedCash: cashWallet,
    shares,
    avgBuyPrice: shares > 0 ? buyCashSpent / shares : null,
    xirr,
    benchmarkValue,
    benchmarkXirr,
    alphaPct: xirr !== null && benchmarkXirr !== null ? xirr - benchmarkXirr : null,
    maxDrawdownPct: worst * 100,
  };
}
