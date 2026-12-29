import { deriveRoce } from '../screen/rules';
import type { ScreenData } from '../screen/types';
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
}

interface Series {
  unit: 'year' | 'quarter';
  /** Newest first. */
  values: KillObservation[];
}

function growth(values: Array<number | null>): Array<number | null> {
  // values newest first; growth of i vs i+1
  return values.slice(0, -1).map((v, i) => {
    const prior = values[i + 1];
    return v === null || prior === null || prior <= 0 ? null : ((v - prior) / prior) * 100;
  });
}

export function seriesFor(metric: KillMetric, data: ScreenData): Series {
  switch (metric) {
    case 'roce_pct':
      return { unit: 'year', values: data.annual.map(deriveRoce) };
    case 'debt_to_equity':
      // Debt is the business for lenders: the screen does not judge them on it, so neither does the monitor.
      if (DEFAULT_SCREEN_CONFIG.debtToEquityExemptSectors.includes(data.sector ?? '')) return { unit: 'year', values: [] };
      return {
        unit: 'year',
        values: data.annual.map((y): KillObservation => {
          if (y.equityCapital === null || y.reserves === null) return null;
          const equity = y.equityCapital + y.reserves;
          if (equity < 0) return 'negative net worth';
          if (equity === 0) return 'zero net worth';
          return y.borrowings === null ? null : y.borrowings / equity;
        }),
      };
    case 'free_cash_flow_cr':
      return { unit: 'year', values: data.annual.map((y) => y.freeCashFlow) };
    case 'revenue_growth_pct':
      return { unit: 'year', values: growth(data.annual.map((y) => y.sales)) };
    case 'net_profit_growth_pct':
      return { unit: 'year', values: growth(data.annual.map((y) => y.netProfit)) };
    case 'promoter_holding_pct':
      return { unit: 'quarter', values: data.promoter.map((p) => p.pct) };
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
  const window = series.values.slice(0, rule.consecutivePeriods);
  if (window.length < rule.consecutivePeriods || window.some((v) => v === null)) {
    return { status: 'unknown', observed: window, detail: 'Not enough data to evaluate this criterion.' };
  }
  const readings = window as Array<Exclude<KillObservation, null>>;
  // No positive net worth is worse than any ratio: over every ceiling, never under a floor.
  const breached = readings.every((v) => {
    if (typeof v !== 'number') return rule.operator === '>';
    return rule.operator === '<' ? v < rule.threshold : v > rule.threshold;
  });
  return {
    status: breached ? 'fired' : 'ok',
    observed: window,
    detail: breached ? firedDetail(rule, readings) : 'Not breached.',
  };
}

function firedDetail(rule: KillRule, readings: Array<Exclude<KillObservation, null>>): string {
  const span = `${rule.consecutivePeriods} ${rule.periodUnit}(s)`;
  const noRatio = readings.filter((v) => typeof v !== 'number');
  if (noRatio.length === 0) return `${rule.metric} was ${rule.operator} ${rule.threshold} for the last ${span}.`;
  const kinds = new Set(noRatio);
  const state = kinds.size > 1 ? 'zero or negative' : kinds.has('zero net worth') ? 'zero' : 'negative';
  return `Net worth was ${state} in ${noRatio.length} of the last ${span}, which breaches a ${rule.metric} ceiling of ${rule.threshold}.`;
}

/** Stable identity of a criterion, so one breach notifies once. */
export const killKey = (r: KillRule) =>
  `${r.metric}${r.operator}${r.threshold}x${r.consecutivePeriods}${r.periodUnit}`;
