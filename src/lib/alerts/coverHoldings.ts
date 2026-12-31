// Holdings with no active alert for a price fall, and adding the default pair to them when the user asks (#1075). The press is
// the consent, so the auto-guardrails setting is neither read nor changed. Nothing is sent outside the app.

import { getQuotesWithStatus } from '@/lib/dashboard/fundamentalsApi';
import { listHoldings } from '@/lib/holdings';
import { deliverNotification } from '@/lib/notifications/deliver';
import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { logEvent } from '@/lib/system/eventLog';
import { planCover, uncoveredSymbols } from './coverage';
import { releaseCoverLock, takeCoverLock } from './coverLock';
import { DEFAULT_DRAWDOWN_WINDOW_SESSIONS, defaultAlertInputs, guardrailDefaultsForUser } from './guardrails';
import { hasPriceHistory } from './priceHistory';
import { MAX_ALERTS_PER_USER, createAlert, listAlerts } from './store';
import { isPriceableSymbol } from './symbolCheck';
import type { Alert } from './types';

const NOTE = 'Default alert for a holding with none for a price fall. You added it; edit or remove it anytime.';

/** The default pair: a trailing stop and a drawdown watch. */
const ALERTS_PER_HOLDING = 2;

export interface Coverage {
  /** Uncovered holdings that alerts can be added for. */
  readonly symbols: readonly string[];
  /** Uncovered holdings nothing can price. */
  readonly unpriceable: readonly string[];
  readonly trailPct: number;
  readonly drawdownPct: number;
  readonly windowSessions: number;
  /** How many of `symbols`, in order, fit under the alert limit. */
  readonly roomFor: number;
  /** Those of them that get only the trailing stop: there is no price history for a drawdown alert. */
  readonly trailOnly: readonly string[];
  readonly alertsToAdd: number;
  readonly maxAlerts: number;
  /** Symbols, held or not, with an active drawdown alert that has no price history to be judged on (#1076). */
  readonly uncheckableDrawdown: readonly string[];
}

export interface CoverOutcome {
  /** Got the whole pair. */
  readonly added: readonly string[];
  /** Got the trailing stop, which is all they can have. */
  readonly trailOnly: readonly string[];
  /** Got only one alert of the pair because saving the other failed. */
  readonly partial: readonly string[];
  readonly failed: readonly string[];
  readonly overLimit: readonly string[];
  readonly unpriceable: readonly string[];
  readonly alertsCreated: number;
}

export type CoverResult = ({ readonly status: 'done' } & CoverOutcome) | { readonly status: 'busy' };

/** Those of `symbols` with no price now. Throws when that cannot be told, rather than calling them covered or not. */
async function unpricedAmong(symbols: readonly string[]): Promise<string[]> {
  if (symbols.length === 0) return [];
  const { quotes, fallbackFailed } = await getQuotesWithStatus([...symbols]);
  const priced = new Set(quotes.filter((q) => q.price !== null).map((q) => q.symbol.toUpperCase()));
  const unpriced = symbols.filter((s) => !priced.has(s));
  if (fallbackFailed && unpriced.length > 0) throw new Error('a price source did not answer');
  return unpriced;
}

async function readUncovered(userId: string) {
  const [holdings, alerts] = await Promise.all([listHoldings(userId), listAlerts(userId)]);
  // Holdings that no alert certainly covers: only for these do history and price matter.
  const unsure = uncoveredSymbols(
    holdings,
    alerts.filter((a) => a.type !== 'cumulative_drawdown' && a.type !== 'portfolio_rules')
  );
  const hasRules = alerts.some((a) => a.type === 'portfolio_rules' && a.status === 'active');
  const [history, unpriced] = await Promise.all([
    mapWithConcurrency(unsure, DATA_SERVICE_CONCURRENCY, hasPriceHistory),
    unpricedAmong(hasRules ? unsure : []),
  ]);
  const noHistory = new Set(unsure.filter((_, i) => !history[i]));
  const uncovered = uncoveredSymbols(holdings, alerts, { noHistory, unpriced: new Set(unpriced) });
  return { uncovered, noHistory, alerts, alertCount: alerts.length };
}

async function splitPriceable(symbols: readonly string[]) {
  const priceable = await mapWithConcurrency(symbols, DATA_SERVICE_CONCURRENCY, isPriceableSymbol);
  return { symbols: symbols.filter((_, i) => priceable[i]), unpriceable: symbols.filter((_, i) => !priceable[i]) };
}

/** Those with an active drawdown alert and no price history. `known` were already found to have none. */
async function uncheckableDrawdowns(alerts: readonly Alert[], known: ReadonlySet<string>): Promise<string[]> {
  const watched = [
    ...new Set(
      alerts.flatMap((a) => (a.type === 'cumulative_drawdown' && a.status === 'active' && a.symbol ? [a.symbol.toUpperCase()] : []))
    ),
  ];
  const history = await mapWithConcurrency(watched, DATA_SERVICE_CONCURRENCY, async (s) => !known.has(s) && (await hasPriceHistory(s)));
  return watched.filter((_, i) => !history[i]);
}

const sized = (symbols: readonly string[], noHistory: ReadonlySet<string>) =>
  symbols.map((symbol) => ({ symbol, size: noHistory.has(symbol) ? 1 : ALERTS_PER_HOLDING }));

export async function getCoverage(userId: string): Promise<Coverage> {
  const { uncovered, noHistory, alerts, alertCount } = await readUncovered(userId);
  const [split, defaults, uncheckableDrawdown] = await Promise.all([
    splitPriceable(uncovered),
    guardrailDefaultsForUser(userId),
    uncheckableDrawdowns(alerts, noHistory),
  ]);
  const plan = planCover(sized(split.symbols, noHistory), alertCount, MAX_ALERTS_PER_USER);
  return {
    ...split,
    ...defaults,
    windowSessions: DEFAULT_DRAWDOWN_WINDOW_SESSIONS,
    roomFor: plan.fits.length,
    trailOnly: plan.fits.filter((s) => noHistory.has(s)),
    alertsToAdd: plan.alerts,
    maxAlerts: MAX_ALERTS_PER_USER,
    uncheckableDrawdown,
  };
}

/** How many of the symbol's alerts were saved. A failure is logged, and the other symbols carry on. */
async function addDefaults(
  userId: string,
  symbol: string,
  defaults: Awaited<ReturnType<typeof guardrailDefaultsForUser>>,
  trailOnly: boolean
): Promise<number> {
  let saved = 0;
  try {
    for (const input of defaultAlertInputs(symbol, defaults).filter((i) => !trailOnly || i.type === 'trailing_stop')) {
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

/** Adds the default alerts to those of `requested` that are still uncovered when the request runs. */
export async function coverHoldings(userId: string, requested: readonly string[]): Promise<CoverResult> {
  if (!(await takeCoverLock(userId))) return { status: 'busy' };
  try {
    const wanted = new Set(requested.map((s) => s.toUpperCase()));
    const { uncovered, noHistory, alertCount } = await readUncovered(userId);
    const { symbols, unpriceable } = await splitPriceable(uncovered.filter((s) => wanted.has(s)));
    const { fits, overLimit } = planCover(sized(symbols, noHistory), alertCount, MAX_ALERTS_PER_USER);
    const defaults = await guardrailDefaultsForUser(userId);

    const saved: { symbol: string; count: number; size: number }[] = [];
    for (const { symbol, size } of sized(fits, noHistory)) {
      saved.push({ symbol, size, count: await addDefaults(userId, symbol, defaults, size === 1) });
    }

    const pick = (match: (s: { count: number; size: number }) => boolean) => saved.filter(match).map((s) => s.symbol);
    const alertsCreated = saved.reduce((sum, s) => sum + s.count, 0);
    if (alertsCreated > 0) await recordSummary(userId, pick((s) => s.count > 0), alertsCreated);

    return {
      status: 'done',
      added: pick((s) => s.count === ALERTS_PER_HOLDING),
      trailOnly: pick((s) => s.size === 1 && s.count === 1),
      partial: pick((s) => s.count > 0 && s.count < s.size),
      failed: pick((s) => s.count === 0),
      overLimit,
      unpriceable,
      alertsCreated,
    };
  } finally {
    // A lock that cannot be released expires by itself; the result of the work matters more.
    await releaseCoverLock(userId).catch(() => undefined);
  }
}
