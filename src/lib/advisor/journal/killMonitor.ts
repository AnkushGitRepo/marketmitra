import { deriveRoce, filesHalfYearly, lenderStatus, unbrokenPromoterQuarters, unbrokenYears } from '../screen/rules';
import type { AnnualYear, ScreenData } from '../screen/types';
import type { KillMetric } from '../memo/types';
import { DEFAULT_SCREEN_CONFIG } from '../screen/config';
import type { KillObservation } from './types';

// Thesis monitoring: decides whether a kill criterion has fired, from the same
// normalised data the screen uses. Pure and LLM-free — a criterion is a number
// and a comparison, so firing is a fact, not a judgement.

export interface KillRule {
  metric: KillMetric;
  operator: '<' | '>';
  threshold: number;
  consecutivePeriods: number;
  periodUnit: 'year' | 'quarter';
}

export type KillStatus = 'fired' | 'ok' | 'unknown';
export interface KillCheck {
  status: KillStatus;
  /** The values compared, newest first. */
  observed: KillObservation[];
  detail: string;
  /** Why this rule is not applied to this company at all, as opposed to data being missing. */
  notApplied?: string;
}

interface Series {
  unit: 'year' | 'quarter';
  /** Newest first. */
  values: KillObservation[];
  /** For 'loss widened' periods only: the change as a % of the prior loss (negative). */
  lossChangePct?: Array<number | null>;
  notApplied?: string;
  /** Why the series cannot be read, when that is not simply a missing figure. */
  unreadable?: string;
}

/** The screen does not judge lenders on these, so neither does the monitor. */
function lenderExemption(metric: KillMetric, data: ScreenData): Series | null {
  const none: Series = { unit: 'year', values: [] };
  if (metric === 'debt_to_equity') {
    switch (lenderStatus(data, DEFAULT_SCREEN_CONFIG)) {
      case 'lender':
        return { ...none, notApplied: 'Debt/equity is not applied to lenders: debt is the business.' };
      case 'unknown':
        return { ...none, unreadable: 'The industry is not known, so debt/equity cannot be judged for this financial company.' };
      case 'not_lender':
        return null;
    }
  }
  if (metric !== 'roce_pct') return null;
  switch (lenderStatus(data, DEFAULT_SCREEN_CONFIG)) {
    case 'lender':
      return { ...none, notApplied: 'ROCE is not applied to lenders: the capital figure leaves out deposits.' };
    case 'unknown':
      return { ...none, unreadable: 'The industry is not known, so ROCE cannot be judged for this financial company.' };
    case 'not_lender':
      return null;
  }
}

/** ROCE, or the one case without a ratio that is plainly bad: an operating loss and no capital employed.
 * An operating profit on no capital could be distress or an asset-light business, so it stays unknown. */
function roce(y: AnnualYear): KillObservation {
  const ratio = deriveRoce(y);
  if (ratio !== null) return ratio;
  const { profitBeforeTax, interest, equityCapital, reserves, borrowings } = y;
  if (profitBeforeTax === null || interest === null) return null;
  if (equityCapital === null || reserves === null || borrowings === null) return null;
  const noCapital = equityCapital + reserves + borrowings <= 0;
  return noCapital && profitBeforeTax + interest < 0 ? 'operating loss with no capital employed' : null;
}

/** Year-on-year profit growth. From a loss or break-even there is no rate, only sometimes a direction. */
function profitGrowth(latest: number | null, prior: number | null): KillObservation {
  if (latest === null || prior === null) return null;
  if (prior > 0) return ((latest - prior) / prior) * 100;
  if (latest > 0) return 'turned to profit';
  if (latest >= prior) return null; // loss narrowed, unchanged or erased; or break-even twice
  return prior === 0 ? 'loss after break-even' : 'loss widened';
}

function netProfitSeries(annual: AnnualYear[]): Series {
  const profits = annual.map((y) => y.netProfit);
  const values = profits.slice(0, -1).map((v, i) => profitGrowth(v, profits[i + 1]));
  const lossChangePct = values.map((v, i) => {
    if (v !== 'loss widened') return null;
    const prior = profits[i + 1] as number;
    return (((profits[i] as number) - prior) / -prior) * 100;
  });
  return { unit: 'year', values, lossChangePct };
}

function growth(values: Array<number | null>): Array<number | null> {
  // values newest first; growth of i vs i+1
  return values.slice(0, -1).map((v, i) => {
    const prior = values[i + 1];
    return v === null || prior === null || prior <= 0 ? null : ((v - prior) / prior) * 100;
  });
}

export function seriesFor(metric: KillMetric, data: ScreenData): Series {
  const exempt = lenderExemption(metric, data);
  if (exempt) return exempt;
  // Rows beyond a missing fiscal year are dropped, so they are never read as consecutive.
  const annual = unbrokenYears(data.annual);
  switch (metric) {
    case 'roce_pct':
      return { unit: 'year', values: annual.map(roce) };
    case 'debt_to_equity':
      return {
        unit: 'year',
        values: annual.map((y): KillObservation => {
          if (y.equityCapital === null || y.reserves === null) return null;
          const equity = y.equityCapital + y.reserves;
          if (equity < 0) return 'negative net worth';
          if (equity === 0) return 'zero net worth';
          return y.borrowings === null ? null : y.borrowings / equity;
        }),
      };
    case 'free_cash_flow_cr':
      return { unit: 'year', values: annual.map((y) => y.freeCashFlow) };
    case 'revenue_growth_pct':
      return { unit: 'year', values: growth(annual.map((y) => y.sales)) };
    case 'net_profit_growth_pct':
      return netProfitSeries(annual);
    case 'promoter_holding_pct':
      return { unit: 'quarter', values: unbrokenPromoterQuarters(data.promoter).map((p) => p.pct) };
    case 'promoter_pledge_pct':
      // Only the current figure is ever available.
      return { unit: 'quarter', values: [data.promoterPledgePct] };
  }
}

export function evaluateKill(rule: KillRule, data: ScreenData): KillCheck {
  const series = seriesFor(rule.metric, data);
  if (series.unit !== rule.periodUnit) {
    return { status: 'unknown', observed: [], detail: `${rule.metric} is only available per ${series.unit}, not per ${rule.periodUnit}.` };
  }
  if (series.notApplied) {
    return { status: 'unknown', observed: [], detail: series.notApplied, notApplied: series.notApplied };
  }
  const window = series.values.slice(0, rule.consecutivePeriods);
  if (window.length < rule.consecutivePeriods || window.some((v) => v === null)) {
    const cut = window.length < rule.consecutivePeriods ? gapDetail(rule.metric, series.unit, data) : null;
    const detail = cut ?? series.unreadable ?? 'Not enough data to evaluate this criterion.';
    return { status: 'unknown', observed: window, detail };
  }
  const readings = window as Reading[];
  const verdicts = readings.map((v, i) => breaches(rule, v, series.lossChangePct?.[i] ?? null));
  // One period within the limit settles it; otherwise one that cannot be judged leaves it open.
  if (verdicts.includes(false)) return { status: 'ok', observed: window, detail: 'Not breached.' };
  if (verdicts.includes(null)) {
    return { status: 'unknown', observed: window, detail: 'A period in the window cannot be compared with this threshold.' };
  }
  const period = rule.metric === 'promoter_holding_pct' && filesHalfYearly(data.promoter) ? 'half-yearly filing' : rule.periodUnit;
  return { status: 'fired', observed: window, detail: firedDetail(rule, readings, period) };
}

/** Why a series stops short when a period is missing from it; null when it is simply short. */
function gapDetail(metric: KillMetric, unit: Series['unit'], data: ScreenData): string | null {
  if (unit === 'year') {
    return unbrokenYears(data.annual).length < data.annual.length
      ? 'A fiscal year is missing, so the years either side of it are not treated as consecutive.'
      : null;
  }
  if (metric !== 'promoter_holding_pct' || unbrokenPromoterQuarters(data.promoter).length >= data.promoter.length) return null;
  return filesHalfYearly(data.promoter)
    ? 'A half-yearly shareholding filing is missing, so the filings either side of it are not treated as consecutive.'
    : 'A shareholding quarter is missing, so the quarters either side of it are not treated as consecutive.';
}

type Reading = Exclude<KillObservation, null>;

/** Whether one period breaches the rule; null when its meaning against this threshold is ambiguous. */
function breaches(rule: KillRule, v: Reading, lossChangePct: number | null): boolean | null {
  const below = rule.operator === '<';
  if (typeof v === 'number') return below ? v < rule.threshold : v > rule.threshold;
  switch (v) {
    // No positive net worth is worse than any ratio: over every ceiling, never under a floor.
    case 'negative net worth':
    case 'zero net worth':
      return !below;
    // Worse than any return: under every floor, never over a ceiling.
    case 'operating loss with no capital employed':
      return below;
    // Better than any decline, but no rate to hold against a ceiling.
    case 'turned to profit':
      return below ? false : null;
    case 'loss widened':
    case 'loss after break-even': {
      // Not growth, so short of any threshold from 0 up. A negative threshold asks how big the fall
      // was: only a loss that deepened by more than that (up to 100%) is certainly past it.
      const t = rule.threshold;
      const short = t >= 0 || (t >= -100 && lossChangePct !== null && lossChangePct < t);
      if (!short) return null;
      return below;
    }
  }
}

function firedDetail(rule: KillRule, readings: Reading[], period: string): string {
  const span = `${rule.consecutivePeriods} ${period}(s)`;
  const noRatio = readings.filter((v) => typeof v !== 'number');
  if (noRatio.length === 0) return `${rule.metric} was ${rule.operator} ${rule.threshold} for the last ${span}.`;
  const limit = rule.operator === '<' ? 'floor' : 'ceiling';
  return `${noRatioState(noRatio)} in ${noRatio.length} of the last ${span}, which breaches a ${rule.metric} ${limit} of ${rule.threshold}.`;
}

/** What happened in the periods that have no number (all from one metric). */
function noRatioState(readings: Reading[]): string {
  const kinds = new Set(readings);
  if (kinds.has('operating loss with no capital employed')) return 'There was an operating loss with no capital employed';
  if (kinds.has('loss widened') || kinds.has('loss after break-even')) {
    if (kinds.size > 1) return 'Net profit fell into or deeper into loss';
    return kinds.has('loss widened') ? 'The net loss widened' : 'Net profit went from break-even to a loss';
  }
  const state = kinds.size > 1 ? 'zero or negative' : kinds.has('zero net worth') ? 'zero' : 'negative';
  return `Net worth was ${state}`;
}

/** Stable identity of a criterion, so one breach notifies once. */
export const killKey = (r: KillRule) =>
  `${r.metric}${r.operator}${r.threshold}x${r.consecutivePeriods}${r.periodUnit}`;
