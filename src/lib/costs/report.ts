// What the cost dashboard shows (#577). Only figures the app counted or measured itself; anything else says it is not measured.

import { getControls, type Controls } from './controls';
import { listUsage, OPERATOR, utcDay, type UsageRow } from './ledger';

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface Headroom {
  service: string;
  /** Null when the app cannot measure it. */
  used: number | null;
  allowance: number | null;
  unit: string;
  note: string;
}

export interface CostReport {
  controls: Controls;
  today: { ai: UsageTotals; email: UsageTotals };
  last30Days: { ai: UsageTotals; email: UsageTotals };
  estimatedRupees30Days: number | null;
  days: { day: string; aiCalls: number; tokens: number; emails: number; jobRuns: number }[];
  jobRunsToday: number;
  headroom: Headroom[];
}

const ZERO: UsageTotals = { calls: 0, inputTokens: 0, outputTokens: 0 };

export function sumUsage(rows: readonly UsageRow[]): UsageTotals {
  return rows.reduce<UsageTotals>(
    (t, r) => ({ calls: t.calls + r.calls, inputTokens: t.inputTokens + r.inputTokens, outputTokens: t.outputTokens + r.outputTokens }),
    ZERO
  );
}

/** Null until both rates are set: a guessed price would be worse than none. */
export function estimateRupees(totals: UsageTotals, rates: Controls['rates']): number | null {
  if (rates.inputPerMillion === null || rates.outputPerMillion === null) return null;
  const rupees = (totals.inputTokens * rates.inputPerMillion + totals.outputTokens * rates.outputPerMillion) / 1_000_000;
  return Math.round(rupees * 100) / 100;
}

export const daysAgo = (n: number, now: Date = new Date()): string => utcDay(new Date(now.getTime() - n * 86_400_000));

async function mongoStorageMb(): Promise<number | null> {
  try {
    const stats = await (await (await import('@/lib/mongodb')).getDb()).stats();
    return Math.round(((stats.dataSize + stats.indexSize) / 1_048_576) * 10) / 10;
  } catch (err) {
    console.error('[costs] could not read database size', err);
    return null;
  }
}

export async function buildCostReport(now: Date = new Date()): Promise<CostReport> {
  const [controls, everyone, storageMb] = await Promise.all([getControls(), listUsage(daysAgo(29, now), OPERATOR), mongoStorageMb()]);
  const today = utcDay(now);
  const of = (metric: UsageRow['metric'], rows = everyone) => rows.filter((r) => r.metric === metric);
  const todays = everyone.filter((r) => r.day === today);
  const days = [...new Set(everyone.map((r) => r.day))].sort().reverse();
  const last30 = { ai: sumUsage(of('aiCall')), email: sumUsage(of('email')) };
  const month = sumUsage(of('email').filter((r) => r.day.startsWith(today.slice(0, 7))));
  const dayEmails = sumUsage(of('email', todays)).calls;
  const unmeasured = (service: string, note: string): Headroom => ({ service, used: null, allowance: null, unit: '', note });

  return {
    controls,
    today: { ai: sumUsage(of('aiCall', todays)), email: sumUsage(of('email', todays)) },
    last30Days: last30,
    estimatedRupees30Days: estimateRupees(last30.ai, controls.rates),
    jobRunsToday: sumUsage(of('jobRun', todays)).calls,
    days: days.map((day) => {
      const rows = everyone.filter((r) => r.day === day);
      const ai = sumUsage(of('aiCall', rows));
      return { day, aiCalls: ai.calls, tokens: ai.inputTokens + ai.outputTokens, emails: sumUsage(of('email', rows)).calls, jobRuns: sumUsage(of('jobRun', rows)).calls };
    }),
    headroom: [
      { service: 'Resend emails today', used: dayEmails, allowance: 100, unit: 'emails', note: 'Free plan figure; confirm it on your Resend page.' },
      { service: 'Resend emails this month', used: month.calls, allowance: 3000, unit: 'emails', note: 'Counted since this dashboard was deployed.' },
      { service: 'MongoDB Atlas storage', used: storageMb, allowance: 512, unit: 'MB', note: 'Data plus indexes against the free cluster figure.' },
      unmeasured('Vercel Active CPU', 'Not measured by the app. Check Vercel > Usage.'),
      unmeasured('Neon storage', 'Not measured by the app. Check the Neon console.'),
      unmeasured('Upstash commands', 'Not measured by the app. Check the Upstash console.'),
      unmeasured('Google Cloud Run', 'Not measured by the app. Set a budget alert in Google Cloud; an alert does not stop spending.'),
      unmeasured('News tone scoring', 'Runs in the data service and is not counted here. The operator AI switch stops it once that service is set up to ask.'),
    ],
  };
}
