// Holdings with no active alert for a price fall, and adding the default pair to them when the user asks (#1075). The press is
// the consent, so the auto-guardrails setting is neither read nor changed. Nothing is sent outside the app.

import { listHoldings } from '@/lib/holdings';
import { deliverNotification } from '@/lib/notifications/deliver';
import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { logEvent } from '@/lib/system/eventLog';
import { ALERTS_PER_HOLDING, planCover, uncoveredSymbols } from './coverage';
import { releaseCoverLock, takeCoverLock } from './coverLock';
import { DEFAULT_DRAWDOWN_WINDOW_SESSIONS, defaultAlertInputs, guardrailDefaultsForUser } from './guardrails';
import { MAX_ALERTS_PER_USER, createAlert, listAlerts } from './store';
import { isPriceableSymbol } from './symbolCheck';

const NOTE = 'Default alert for a holding with none for a price fall. You added it; edit or remove it anytime.';

export interface Coverage {
  /** Uncovered holdings that alerts can be added for. */
  readonly symbols: readonly string[];
  /** Uncovered holdings nothing can price. */
  readonly unpriceable: readonly string[];
  readonly trailPct: number;
  readonly drawdownPct: number;
  readonly windowSessions: number;
  /** How many holdings' pairs still fit under the alert limit. */
  readonly roomFor: number;
  readonly maxAlerts: number;
}

export interface CoverOutcome {
  readonly added: readonly string[];
  /** Got only one alert of the pair. */
  readonly partial: readonly string[];
  readonly failed: readonly string[];
  readonly overLimit: readonly string[];
  readonly unpriceable: readonly string[];
  readonly alertsCreated: number;
}

export type CoverResult = ({ readonly status: 'done' } & CoverOutcome) | { readonly status: 'busy' };

async function readUncovered(userId: string) {
  const [holdings, alerts] = await Promise.all([listHoldings(userId), listAlerts(userId)]);
  const uncovered = uncoveredSymbols(holdings, alerts);
  return { uncovered, alertCount: alerts.length };
}

async function splitPriceable(symbols: readonly string[]) {
  const priceable = await mapWithConcurrency(symbols, DATA_SERVICE_CONCURRENCY, isPriceableSymbol);
  return { symbols: symbols.filter((_, i) => priceable[i]), unpriceable: symbols.filter((_, i) => !priceable[i]) };
}

export async function getCoverage(userId: string): Promise<Coverage> {
  const { uncovered, alertCount } = await readUncovered(userId);
  const [split, defaults] = await Promise.all([splitPriceable(uncovered), guardrailDefaultsForUser(userId)]);
  return {
    ...split,
    ...defaults,
    windowSessions: DEFAULT_DRAWDOWN_WINDOW_SESSIONS,
    roomFor: Math.max(0, Math.floor((MAX_ALERTS_PER_USER - alertCount) / ALERTS_PER_HOLDING)),
    maxAlerts: MAX_ALERTS_PER_USER,
  };
}

/** How many of the symbol's pair were saved. A failure is logged, and the other symbols carry on. */
async function addPair(userId: string, symbol: string, defaults: Awaited<ReturnType<typeof guardrailDefaultsForUser>>): Promise<number> {
  let saved = 0;
  try {
    for (const input of defaultAlertInputs(symbol, defaults)) {
      await createAlert(userId, { ...input, note: NOTE, source: 'user' });
      saved += 1;
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    await logEvent({ level: 'error', source: 'alerts.cover', message: `could not add a default alert: ${reason}` });
  }
  return saved;
}

/** One in-app record for the whole press. No channels are passed, so nothing is emailed or pushed. */
async function recordSummary(userId: string, symbols: readonly string[], alertsCreated: number): Promise<void> {
  try {
    await deliverNotification(userId, {
      kind: 'system',
      title: `Added ${alertsCreated} price ${alertsCreated === 1 ? 'alert' : 'alerts'}`,
      body: `You added default price alerts for ${symbols.join(', ')}. See, edit or remove them on the Alerts page.`,
      href: '/alerts',
      meta: { symbols: [...symbols], source: 'user' },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    await logEvent({ level: 'error', source: 'alerts.cover', message: `could not record the summary: ${reason}` });
  }
}

/** Adds the pair to those of `requested` that are still uncovered when the request runs. */
export async function coverHoldings(userId: string, requested: readonly string[]): Promise<CoverResult> {
  if (!(await takeCoverLock(userId))) return { status: 'busy' };
  try {
    const wanted = new Set(requested.map((s) => s.toUpperCase()));
    const { uncovered, alertCount } = await readUncovered(userId);
    const { symbols, unpriceable } = await splitPriceable(uncovered.filter((s) => wanted.has(s)));
    const { fits, overLimit } = planCover(symbols, alertCount, MAX_ALERTS_PER_USER);
    const defaults = await guardrailDefaultsForUser(userId);

    const saved: { symbol: string; count: number }[] = [];
    for (const symbol of fits) saved.push({ symbol, count: await addPair(userId, symbol, defaults) });

    const withCount = (match: (count: number) => boolean) => saved.filter((s) => match(s.count)).map((s) => s.symbol);
    const alertsCreated = saved.reduce((sum, s) => sum + s.count, 0);
    if (alertsCreated > 0) await recordSummary(userId, withCount((n) => n > 0), alertsCreated);

    return {
      status: 'done',
      added: withCount((n) => n === ALERTS_PER_HOLDING),
      partial: withCount((n) => n > 0 && n < ALERTS_PER_HOLDING),
      failed: withCount((n) => n === 0),
      overLimit,
      unpriceable,
      alertsCreated,
    };
  } finally {
    // A lock that cannot be released expires by itself; the result of the work matters more.
    await releaseCoverLock(userId).catch(() => undefined);
  }
}
