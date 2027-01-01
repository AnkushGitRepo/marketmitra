// The alert-evaluation cycle (ADR 0014 §3). Pulled out of the cron route
// handler so it can be invoked directly (tests, a manual admin trigger).

import { getCompany, getPrices, getQuotes, getRatios, type PricePointOut } from '@/lib/dashboard/fundamentalsApi';
import { fetchIndexHistory, isTrackedIndexName } from '@/lib/dashboard/yahooQuote';
import { getIposOrNull, type Ipo } from '@/lib/dashboard/iposApi';
import { istToday } from '@/lib/dashboard/ipoFilters';
import { listHoldings, type Holding } from '@/lib/holdings';
import { getFund } from '@/lib/funds/api';
import { alertEmailData } from './emailModel';
import type { FundDetail } from '@/lib/funds/types';
import { peFromRatios } from '@/lib/stock/pe';
import { logEvent } from '@/lib/system/eventLog';
import type { NotificationPayload } from '@/lib/notifications/types';
import {
  closeNSessionsAgo,
  decideAlertTransition,
  evaluate52WeekBreach,
  evaluateCumulativeDrawdown,
  evaluateNavThreshold,
  evaluatePercentMove,
  evaluatePortfolioPnl,
  evaluatePriceThreshold,
  evaluateTrailingStop,
  evaluateValuationPe,
  snapshotFromQuote,
} from './evaluators';
import {
  evaluateIpoAlert,
  evaluateIpoWatch,
} from './ipoAlerts';
import { buildAlertPayload, buildIpoAlertPayload, buildIpoWatchPayload, buildNavPayload } from './payloads';
import { evaluatePortfolioRules, type RuleHolding } from './portfolioRules';
import { computeHoldingMetrics, computePortfolioMetrics, type PriceLookup } from './portfolioMetrics';
import { claimAndDeliver, retryPendingDeliveries, type DeliveryCount } from './delivery';
import { listActiveAlerts, type AlertTransitionPatch } from './store';
import type {
  Alert,
  CumulativeDrawdownParams,
  EvalResult,
  IpoAlertParams,
  IpoWatchParams,
  NavThresholdParams,
  PercentMoveParams,
  PortfolioPnlParams,
  PortfolioRulesParams,
  PriceThresholdParams,
  TrailingStopParams,
  ValuationPeParams,
  Week52BreachParams,
} from './types';

export interface EvaluateSummary {
  activeAlerts: number;
  symbolsQuoted: number;
  iposFetched: number;
  notified: number;
  skippedNoData: number;
  deferred?: number;
  errors: number;
}

export interface EvaluateOptions {
  /** Maximum wall-clock ms before stopping new alert evaluations inside maxDuration = 60 (#659). */
  budgetMs?: number;
  clock?: () => number;
}

const DEFAULT_BUDGET_MS = 45_000;

/** What one alert adds to the cycle's summary. */
interface Outcome {
  readonly notified: number;
  readonly errors: number;
  readonly skippedNoData: number;
  readonly deferred: number;
}

const NOTHING: Outcome = { notified: 0, errors: 0, skippedNoData: 0, deferred: 0 };
const SKIPPED: Outcome = { ...NOTHING, skippedNoData: 1 };

const addOutcomes = (a: Outcome, b: Outcome): Outcome => ({
  notified: a.notified + b.notified,
  errors: a.errors + b.errors,
  skippedNoData: a.skippedNoData + b.skippedNoData,
  deferred: a.deferred + b.deferred,
});

const withSkip = (outcome: Outcome, noData: boolean): Outcome => (noData ? addOutcomes(outcome, SKIPPED) : outcome);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

const CYCLE_CONCURRENCY = 8;

interface CycleEmailCache {
  companyBySymbol: Map<string, Promise<{ name: string } | null>>;
  holdingsByUser: Map<string, Promise<Holding[]>>;
}

function getCachedCompany(cache: CycleEmailCache, symbol: string): Promise<{ name: string } | null> {
  const existing = cache.companyBySymbol.get(symbol);
  if (existing) return existing;
  const promise = getCompany(symbol).catch(() => null);
  cache.companyBySymbol.set(symbol, promise);
  return promise;
}

function getCachedHoldings(cache: CycleEmailCache, userId: string): Promise<Holding[]> {
  const existing = cache.holdingsByUser.get(userId);
  if (existing) return existing;
  const promise = listHoldings(userId).catch((): Holding[] => []);
  cache.holdingsByUser.set(userId, promise);
  return promise;
}

/** Whether the quote's `as_of` falls on `today` (IST). On a holiday or before the first trade it is the last session's.
 * A quote with no time cannot be shown to be today's. */
function isTodayQuote(asOf: string | null, today: string): boolean {
  if (asOf === null) return false;
  const at = new Date(asOf);
  return !Number.isNaN(at.getTime()) && istToday(at) === today;
}

/** Runs `fn` over the items, `limit` at a time; the results are in the items' order. */
async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

const EMPTY: EvaluateSummary = {
  activeAlerts: 0,
  symbolsQuoted: 0,
  iposFetched: 0,
  notified: 0,
  skippedNoData: 0,
  errors: 0,
};

export async function evaluateAlerts(now: Date = new Date(), options: EvaluateOptions = {}): Promise<EvaluateSummary> {
  const clock = options.clock ?? Date.now;
  const deadline = clock() + (options.budgetMs ?? DEFAULT_BUDGET_MS);
  // First, what an earlier cycle claimed but did not get out: a fired one-shot alert is no longer in the active list.
  let retried: DeliveryCount = { sent: 0, failed: 0 };
  let retryErrors = 0;
  try {
    retried = await retryPendingDeliveries(now);
  } catch (error) {
    retryErrors = 1;
    await logEvent({ level: 'error', source: 'alerts.evaluate', message: `retrying unsent alerts failed: ${errorText(error)}` });
  }
  const carried = { notified: retried.sent, errors: retried.failed + retryErrors };

  const alerts = await listActiveAlerts();
  if (alerts.length === 0) return { ...EMPTY, ...carried };

  // Holdings for every user with a portfolio alert (loaded once per user).
  const portfolioUserIds = [
    ...new Set(alerts.filter((a) => a.type === 'portfolio_pnl' || a.type === 'portfolio_rules').map((a) => a.userId)),
  ];
  // A user whose holdings could not be read has no entry: their portfolio alerts are skipped, not judged as empty.
  const holdingsByUser = new Map<string, Holding[]>();
  let prefetchErrors = 0;
  await Promise.all(
    portfolioUserIds.map(async (uid) => {
      try {
        holdingsByUser.set(uid, await listHoldings(uid));
      } catch (error) {
        prefetchErrors += 1;
        await logEvent({ level: 'error', source: 'alerts.evaluate', message: `holdings lookup failed: ${errorText(error)}` });
      }
    })
  );

  // Every symbol we need a live quote for this cycle.
  const symbols = new Set<string>();
  for (const a of alerts) if (a.symbol) symbols.add(a.symbol.toUpperCase());
  for (const holds of holdingsByUser.values()) {
    for (const h of holds) symbols.add(h.symbol.toUpperCase());
  }

  // A failed shared lookup must not abort every alert: the affected alerts are skipped as "no data" and the failure is logged.
  const guarded = async <T>(label: string, fallback: T, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      prefetchErrors += 1;
      await logEvent({ level: 'error', source: 'alerts.evaluate', message: `${label} failed: ${errorText(error)}` });
      return fallback;
    }
  };

  const today = istToday(now);
  const quotes = await guarded('quote lookup', [] as Awaited<ReturnType<typeof getQuotes>>, () => getQuotes([...symbols]));
  const prices: PriceLookup = new Map(
    quotes.map((q) => [q.symbol.toUpperCase(), { price: q.price === null ? null : Number(q.price) }])
  );
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));
  // The price alerts on one symbol say "today" in their message, so they are judged only on a quote that traded today (#1046).
  const todayQuoteBySymbol = new Map([...quoteBySymbol].filter(([, q]) => isTodayQuote(q.as_of, today)));

  // IPO alerts (ADR 0017) — one shared /ipos fetch per cycle.
  const hasIpoAlerts = alerts.some((a) => a.type === 'ipo' || a.type === 'ipo_watch');
  // null = the data service was unreachable; the IPO watch then leaves its dedupe keys untouched (no re-sends).
  const fetchedIpos = hasIpoAlerts ? await getIposOrNull() : [];
  const iposUnavailable = fetchedIpos === null;
  const ipos: Ipo[] = fetchedIpos ?? [];
  const ipoBySlug = new Map(ipos.map((i) => [i.slug, i]));

  // cumulative_drawdown needs EOD history (not just today's quote) to look
  // back N sessions — one /prices fetch per distinct symbol that needs it,
  // shared across every alert on that symbol this cycle. A symbol without a
  // quote cannot be judged, so its history is not asked for (#996).
  const drawdownSymbols = [
    ...new Set(
      alerts
        .filter((a) => a.type === 'cumulative_drawdown' && a.symbol)
        .map((a) => a.symbol!.toUpperCase())
        .filter((sym) => quoteBySymbol.has(sym))
    ),
  ];
  const drawdownHistoryBySymbol = new Map<string, PricePointOut[] | null>();
  await Promise.all(
    drawdownSymbols.map(async (sym) => {
      // An index has no company price history in the data service (#1016).
      const history = () => (isTrackedIndexName(sym) ? fetchIndexHistory(sym, '1mo') : getPrices(sym, '1mo'));
      drawdownHistoryBySymbol.set(sym, await guarded(`price history for ${sym}`, null, history));
    })
  );

  // valuation_pe reads the company ratios (a quote has no P/E), once per distinct symbol.
  const peSymbols = [...new Set(alerts.filter((a) => a.type === 'valuation_pe' && a.symbol).map((a) => a.symbol!.toUpperCase()))];
  const peBySymbol = new Map(
    await Promise.all(peSymbols.map(async (sym) => [sym, peFromRatios(await guarded(`ratios for ${sym}`, null, () => getRatios(sym)))] as const))
  );

  // nav_threshold reads the stored daily NAV, once per distinct scheme.
  const schemes = [...new Set(alerts.filter((a) => a.type === 'nav_threshold').map((a) => (a.params as NavThresholdParams).schemeCode))];
  const fundByScheme = new Map<number, FundDetail | null>(
    await Promise.all(schemes.map(async (code) => [code, await guarded(`fund ${code}`, null, () => getFund(code))] as const))
  );

  const emailCache: CycleEmailCache = {
    companyBySymbol: new Map(),
    holdingsByUser: new Map([...holdingsByUser.entries()].map(([uid, holds]) => [uid, Promise.resolve(holds)])),
  };

  /** Claim the alert's new state, then send. */
  const commit: Commit = async (alert, patch, payloads = []) => {
    const { sent, failed } = await claimAndDeliver(alert, patch, payloads, now);
    return { ...NOTHING, notified: sent, errors: failed };
  };

  const evaluateAlert = async (alert: Alert): Promise<Outcome> => {
    if (clock() >= deadline) return { ...NOTHING, deferred: 1 };
    try {
      if (alert.type === 'ipo_watch') {
        // An empty list is treated like an unreachable service: it would forget every sent key.
        if (iposUnavailable || ipos.length === 0) return NOTHING;
        return await evaluateWatchAlert(alert, ipos, today, now, commit);
      }
      if (alert.type === 'portfolio_rules') {
        const holdings = holdingsByUser.get(alert.userId);
        if (!holdings) return SKIPPED;
        return await evaluateRulesAlert(alert, holdings, quoteBySymbol, now, commit);
      }
      if (alert.type === 'ipo') {
        const p = alert.params as IpoAlertParams;
        const firedDay = alert.triggeredAt ? istToday(alert.triggeredAt) : undefined;
        const result = evaluateIpoAlert(p, ipoBySlug.get(p.ipoSlug), today, settingsDay(alert), firedDay);
        const { notify, patch } = decideAlertTransition(alert, result, now);
        return withSkip(await commit(alert, patch, notify && result ? [buildIpoAlertPayload(p, ipoBySlug.get(p.ipoSlug), today)] : []), result === null);
      }

      if (alert.type === 'trailing_stop') {
        return await evaluateTrailingStopAlert(alert, todayQuoteBySymbol, emailCache, now, commit);
      }
      if (alert.type === 'cumulative_drawdown') {
        return await evaluateCumulativeDrawdownAlert(alert, quoteBySymbol, drawdownHistoryBySymbol, emailCache, now, commit);
      }

      if (alert.type === 'nav_threshold') {
        const p = alert.params as NavThresholdParams;
        const fund = fundByScheme.get(p.schemeCode);
        const usableNav = usableNavForAlert(fund, now);
        const navResult = evaluateNavThreshold(p, usableNav);
        const decision = decideAlertTransition(alert, navResult, now);
        const outcome = await commit(
          alert,
          decision.patch,
          decision.notify && navResult ? [buildNavPayload(alert, p, navResult.observedValue, fund?.nav_date ?? null)] : []
        );
        return withSkip(outcome, navResult === null);
      }

      const result =
        alert.type === 'valuation_pe'
          ? evaluateValuationPe(alert.params as ValuationPeParams, peBySymbol.get(alert.symbol?.toUpperCase() ?? '') ?? null)
          : evaluateOne(alert, todayQuoteBySymbol, prices, holdingsByUser);
      const { notify, patch } = decideAlertTransition(alert, result, now);
      const payloads = notify && result ? [await withEmailData(buildAlertPayload(alert, result), alert, result, quoteBySymbol, emailCache, now)] : [];
      return withSkip(await commit(alert, patch, payloads), result === null);
    } catch (error) {
      await logEvent({
        level: 'error',
        source: 'alerts.evaluate',
        message: `alert evaluation failed: ${errorText(error)}`,
        meta: { alertId: alert.id, type: alert.type },
      });
      return { ...NOTHING, errors: 1 };
    }
  };

  const total = (await mapWithConcurrency(alerts, CYCLE_CONCURRENCY, evaluateAlert)).reduce(addOutcomes, NOTHING);
  return {
    activeAlerts: alerts.length,
    symbolsQuoted: quotes.length,
    iposFetched: ipos.length,
    notified: carried.notified + total.notified,
    skippedNoData: total.skippedNoData,
    errors: prefetchErrors + carried.errors + total.errors,
    ...(total.deferred > 0 ? { deferred: total.deferred } : {}),
  };
}

type Commit = (alert: Alert, patch: AlertTransitionPatch, payloads?: NotificationPayload[]) => Promise<Outcome>;

/** The IST day the alert's settings were last chosen, for catching up a missed IPO date. */
const settingsDay = (alert: Alert): string | undefined => {
  const at = alert.paramsChangedAt ?? alert.createdAt;
  return at ? istToday(at) : undefined;
};

async function evaluateWatchAlert(alert: Alert, ipos: Ipo[], today: string, now: Date, commit: Commit): Promise<Outcome> {
  const { hits, keptKeys } = evaluateIpoWatch(
    alert.params as IpoWatchParams,
    ipos,
    alert.sentKeys ?? [],
    today,
    settingsDay(alert)
  );
  return commit(alert, { sentKeys: keptKeys, lastEvaluatedAt: now, updatedAt: now }, hits.map(buildIpoWatchPayload));
}

/** The user's portfolio rules (#442): one grouped, factual notification per cycle, so a rule that is already true on
 * the first run is one message and not one per holding. */
async function evaluateRulesAlert(
  alert: Alert,
  holdings: Holding[],
  quoteBySymbol: QuoteBySymbol,
  now: Date,
  commit: Commit
): Promise<Outcome> {
  const rows: RuleHolding[] = holdings.map((h) => {
    const quote = quoteBySymbol.get(h.symbol.toUpperCase());
    const snap = quote ? snapshotFromQuote(quote) : null;
    return { symbol: h.symbol, quantity: h.quantity, avgPrice: h.avgPrice, price: snap?.price ?? null, week52High: snap?.week52High ?? null };
  });
  const { hits, keptKeys } = evaluatePortfolioRules(alert.params as PortfolioRulesParams, rows, alert.sentKeys ?? []);
  const single = hits.length === 1 ? hits[0] : null;
  const payload: NotificationPayload = {
    kind: 'alert',
    title: single ? single.line.replace(/\.$/, '') : `${hits.length} of your portfolio rules were crossed`,
    body: hits.map((hit) => hit.line).join('\n'),
    href: single ? `/stock/${single.symbol}` : '/portfolio',
    meta: { alertId: alert.id, alertType: alert.type, symbols: hits.map((hit) => hit.symbol), source: alert.source },
  };
  return commit(alert, { sentKeys: [...keptKeys], lastEvaluatedAt: now, updatedAt: now }, hits.length > 0 ? [payload] : []);
}

type QuoteBySymbol = Map<
  string,
  { price: string | null; prev_close: string | null; change_pct: string | null; week52_high: string | null; week52_low: string | null }
>;

/** Adds what the designed alert email needs. Looked up only when an alert fires; any failure leaves
 * the payload as it was, which sends the plain email. */
async function withEmailData(
  payload: NotificationPayload,
  alert: Alert,
  result: EvalResult,
  quoteBySymbol: QuoteBySymbol,
  emailCache: CycleEmailCache,
  now: Date
): Promise<NotificationPayload> {
  const symbol = alert.symbol?.toUpperCase();
  if (!symbol) return payload;
  try {
    const [company, holdings] = await Promise.all([
      getCachedCompany(emailCache, symbol),
      getCachedHoldings(emailCache, alert.userId),
    ]);
    const held = holdings.find((h) => h.symbol.toUpperCase() === symbol);
    const email = alertEmailData({
      alert,
      quote: quoteBySymbol.get(symbol),
      companyName: company?.name ?? null,
      holding: held ? { quantity: held.quantity } : null,
      observedValue: result.observedValue,
      now,
    });
    return email ? { ...payload, meta: { ...payload.meta, email } } : payload;
  } catch (err) {
    await logEvent({
      level: 'error',
      source: 'alerts.evaluate',
      message: `could not prepare alert email data: ${errorText(err)}`,
      meta: { alertId: alert.id, type: alert.type },
    });
    return payload;
  }
}

/** `trailing_stop` needs its own branch (not `evaluateOne`) because the peak
 * price has to be persisted every cycle regardless of whether the alert
 * fires — `decideAlertTransition`'s generic patch doesn't carry it. */
async function evaluateTrailingStopAlert(
  alert: Alert,
  quoteBySymbol: QuoteBySymbol,
  emailCache: CycleEmailCache,
  now: Date,
  commit: Commit
): Promise<Outcome> {
  const quote = alert.symbol ? quoteBySymbol.get(alert.symbol.toUpperCase()) : undefined;
  const snap = quote ? snapshotFromQuote(quote) : null;
  if (!snap) return withSkip(await commit(alert, { lastEvaluatedAt: now, updatedAt: now }), true);

  const { result, peakPrice } = evaluateTrailingStop(
    alert.params as TrailingStopParams,
    snap.price,
    alert.peakPrice
  );
  const { notify, patch } = decideAlertTransition(alert, result, now);
  // The stored peak is the one the stop was judged against.
  const payloads = notify
    ? [await withEmailData(buildAlertPayload(alert, result), { ...alert, peakPrice }, result, quoteBySymbol, emailCache, now)]
    : [];
  return commit(alert, { ...patch, peakPrice }, payloads);
}

/** `cumulative_drawdown` needs its own branch because it evaluates against
 * EOD price history (`drawdownHistoryBySymbol`, fetched once per symbol
 * before the alert loop), not the live-quote snapshot `evaluateOne` uses. */
async function evaluateCumulativeDrawdownAlert(
  alert: Alert,
  quoteBySymbol: QuoteBySymbol,
  drawdownHistoryBySymbol: Map<string, PricePointOut[] | null>,
  emailCache: CycleEmailCache,
  now: Date,
  commit: Commit
): Promise<Outcome> {
  const sym = alert.symbol?.toUpperCase();
  const quote = sym ? quoteBySymbol.get(sym) : undefined;
  const snap = quote ? snapshotFromQuote(quote) : null;
  const history = sym ? drawdownHistoryBySymbol.get(sym) : null;
  const closeN = history
    ? closeNSessionsAgo(history, (alert.params as CumulativeDrawdownParams).windowSessions)
    : null;
  const result = snap
    ? evaluateCumulativeDrawdown(alert.params as CumulativeDrawdownParams, snap.price, closeN)
    : null;
  const { notify, patch } = decideAlertTransition(alert, result, now);
  const payloads = notify && result ? [await withEmailData(buildAlertPayload(alert, result), alert, result, quoteBySymbol, emailCache, now)] : [];
  return withSkip(await commit(alert, patch, payloads), result === null);
}

function evaluateOne(
  alert: Alert,
  quoteBySymbol: QuoteBySymbol,
  prices: PriceLookup,
  holdingsByUser: Map<string, Holding[]>
): EvalResult | null {
  if (alert.type === 'portfolio_pnl') {
    const params = alert.params as PortfolioPnlParams;
    const holds = holdingsByUser.get(alert.userId) ?? [];
    if (alert.symbol) {
      const held = holds.find((h) => h.symbol.toUpperCase() === alert.symbol!.toUpperCase());
      if (!held) return null;
      const metrics = computeHoldingMetrics(held, prices);
      return metrics ? evaluatePortfolioPnl(params, metrics) : null;
    }
    const metrics = computePortfolioMetrics(holds, prices, { requireAll: params.metric !== 'unrealized_pnl_pct' });
    return metrics ? evaluatePortfolioPnl(params, metrics) : null;
  }

  // The three symbol-scoped types.
  if (!alert.symbol) return null;
  const quote = quoteBySymbol.get(alert.symbol.toUpperCase());
  if (!quote) return null;
  const snap = snapshotFromQuote(quote);
  if (!snap) return null;

  switch (alert.type) {
    case 'price_threshold':
      return evaluatePriceThreshold(alert.params as PriceThresholdParams, snap);
    case 'percent_move':
      return evaluatePercentMove(alert.params as PercentMoveParams, snap);
    case 'week52_breach':
      return evaluate52WeekBreach(alert.params as Week52BreachParams, snap);
    default:
      return null; // ipo / ipo_watch handled before this function
  }
}

export const MAX_NAV_AGE_DAYS = 10;

/**
 * Returns the fund's NAV only if the scheme is not marked inactive and its `nav_date` is present and no older than
 * `MAX_NAV_AGE_DAYS` relative to `now` (#690). Prevents dormant or stale funds from firing `nav_threshold` alerts.
 */
export function usableNavForAlert(
  fund: Pick<FundDetail, 'nav' | 'nav_date' | 'is_active'> | null | undefined,
  now: Date
): number | null {
  if (!fund || fund.is_active === false || fund.nav === null || !fund.nav_date) return null;
  const navTime = Date.parse(fund.nav_date);
  if (Number.isNaN(navTime)) return null;
  const ageDays = (now.getTime() - navTime) / 86_400_000;
  return ageDays <= MAX_NAV_AGE_DAYS ? fund.nav : null;
}
