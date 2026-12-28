// The alert-evaluation cycle (ADR 0014 §3). Pulled out of the cron route
// handler so it can be invoked directly (tests, a manual admin trigger).

import { getCompany, getPrices, getQuotes, getRatios, type PricePointOut } from '@/lib/dashboard/fundamentalsApi';
import { getIposOrNull, type Ipo } from '@/lib/dashboard/iposApi';
import { listHoldings, type Holding } from '@/lib/holdings';
import { formatInr } from '@/lib/dashboard/format';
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
  IPO_TRIGGER_LABELS,
  evaluateIpoAlert,
  evaluateIpoWatch,
  istToday,
  type IpoWatchHit,
} from './ipoAlerts';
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

async function runWithConcurrency<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      await fn(items[idx]);
    }
  });
  await Promise.all(workers);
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

  const quotes = await guarded('quote lookup', [] as Awaited<ReturnType<typeof getQuotes>>, () => getQuotes([...symbols]));
  const prices: PriceLookup = new Map(
    quotes.map((q) => [q.symbol.toUpperCase(), { price: q.price === null ? null : Number(q.price) }])
  );
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));

  // IPO alerts (ADR 0017) — one shared /ipos fetch per cycle.
  const hasIpoAlerts = alerts.some((a) => a.type === 'ipo' || a.type === 'ipo_watch');
  // null = the data service was unreachable; the IPO watch then leaves its dedupe keys untouched (no re-sends).
  const fetchedIpos = hasIpoAlerts ? await getIposOrNull() : [];
  const iposUnavailable = fetchedIpos === null;
  const ipos: Ipo[] = fetchedIpos ?? [];
  const ipoBySlug = new Map(ipos.map((i) => [i.slug, i]));
  const today = istToday(now);

  // cumulative_drawdown needs EOD history (not just today's quote) to look
  // back N sessions — one /prices fetch per distinct symbol that needs it,
  // shared across every alert on that symbol this cycle.
  const drawdownSymbols = [
    ...new Set(
      alerts
        .filter((a) => a.type === 'cumulative_drawdown' && a.symbol)
        .map((a) => a.symbol!.toUpperCase())
    ),
  ];
  const drawdownHistoryBySymbol = new Map<string, PricePointOut[] | null>();
  await Promise.all(
    drawdownSymbols.map(async (sym) => {
      drawdownHistoryBySymbol.set(sym, await guarded(`price history for ${sym}`, null, () => getPrices(sym, '1mo')));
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

  const summary: EvaluateSummary = {
    ...EMPTY,
    activeAlerts: alerts.length,
    symbolsQuoted: quotes.length,
    iposFetched: ipos.length,
    notified: carried.notified,
    errors: prefetchErrors + carried.errors,
  };

  const emailCache: CycleEmailCache = {
    companyBySymbol: new Map(),
    holdingsByUser: new Map([...holdingsByUser.entries()].map(([uid, holds]) => [uid, Promise.resolve(holds)])),
  };

  /** Claim the alert's new state, then send. Returns how many messages went out. */
  const commit = async (alert: Alert, patch: AlertTransitionPatch, payloads: NotificationPayload[] = []): Promise<number> => {
    const { sent, failed } = await claimAndDeliver(alert, patch, payloads, now);
    summary.errors += failed;
    return sent;
  };

  await runWithConcurrency(alerts, CYCLE_CONCURRENCY, async (alert) => {
    if (clock() >= deadline) {
      summary.deferred = (summary.deferred ?? 0) + 1;
      return;
    }
    try {
      if (alert.type === 'ipo_watch') {
        // An empty list is treated like an unreachable service: it would forget every sent key.
        if (iposUnavailable || ipos.length === 0) return;
        const sent = await evaluateWatchAlert(alert, ipos, today, now, commit);
        summary.notified += sent;
        return;
      }
      if (alert.type === 'portfolio_rules') {
        const holdings = holdingsByUser.get(alert.userId);
        if (!holdings) {
          summary.skippedNoData += 1;
          return;
        }
        const sent = await evaluateRulesAlert(alert, holdings, quoteBySymbol, now, commit);
        summary.notified += sent;
        return;
      }
      if (alert.type === 'ipo') {
        const p = alert.params as IpoAlertParams;
        const result = evaluateIpoAlert(p, ipoBySlug.get(p.ipoSlug), today);
        if (result === null) summary.skippedNoData += 1;
        const { notify, patch } = decideAlertTransition(alert, result, now);
        const sent = await commit(alert, patch, notify && result ? [buildIpoAlertPayload(p, ipoBySlug.get(p.ipoSlug))] : []);
        summary.notified += sent;
        return;
      }

      if (alert.type === 'trailing_stop') {
        const sent = await evaluateTrailingStopAlert(alert, quoteBySymbol, emailCache, now, summary, commit);
        summary.notified += sent;
        return;
      }
      if (alert.type === 'cumulative_drawdown') {
        const sent = await evaluateCumulativeDrawdownAlert(
          alert,
          quoteBySymbol,
          drawdownHistoryBySymbol,
          emailCache,
          now,
          summary,
          commit
        );
        summary.notified += sent;
        return;
      }

      if (alert.type === 'nav_threshold') {
        const p = alert.params as NavThresholdParams;
        const fund = fundByScheme.get(p.schemeCode);
        const navResult = evaluateNavThreshold(p, fund?.nav ?? null);
        if (navResult === null) summary.skippedNoData += 1;
        const decision = decideAlertTransition(alert, navResult, now);
        const sent = await commit(
          alert,
          decision.patch,
          decision.notify && navResult ? [buildNavPayload(alert, p, navResult.observedValue, fund?.nav_date ?? null)] : []
        );
        summary.notified += sent;
        return;
      }

      const result =
        alert.type === 'valuation_pe'
          ? evaluateValuationPe(alert.params as ValuationPeParams, peBySymbol.get(alert.symbol?.toUpperCase() ?? '') ?? null)
          : evaluateOne(alert, quoteBySymbol, prices, holdingsByUser);
      if (result === null) summary.skippedNoData += 1;

      const { notify, patch } = decideAlertTransition(alert, result, now);
      const payloads = notify && result ? [await withEmailData(buildPayload(alert, result), alert, result, quoteBySymbol, emailCache, now)] : [];
      const sent = await commit(alert, patch, payloads);
      summary.notified += sent;
    } catch (error) {
      summary.errors += 1;
      await logEvent({
        level: 'error',
        source: 'alerts.evaluate',
        message: `alert evaluation failed: ${errorText(error)}`,
        meta: { alertId: alert.id, type: alert.type },
      });
    }
  });

  return summary;
}

type Commit = (alert: Alert, patch: AlertTransitionPatch, payloads?: NotificationPayload[]) => Promise<number>;

async function evaluateWatchAlert(alert: Alert, ipos: Ipo[], today: string, now: Date, commit: Commit): Promise<number> {
  const { hits, keptKeys } = evaluateIpoWatch(
    alert.params as IpoWatchParams,
    ipos,
    alert.sentKeys ?? [],
    today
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
): Promise<number> {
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

function buildIpoWatchPayload(hit: IpoWatchHit): NotificationPayload {
  const { ipo, kind } = hit;
  const gmpNote =
    ipo.gmp_pct !== null ? ` GMP ${ipo.gmp_pct >= 0 ? '+' : ''}${ipo.gmp_pct}% (unofficial)` : '';
  const line: Record<IpoWatchHit['kind'], string> = {
    opens: `${ipo.name} IPO opens for subscription today.`,
    last_day: `${ipo.name} IPO closes today — last day to apply.`,
    allotment: `${ipo.name} IPO allotment is today.`,
    listing: `${ipo.name} IPO lists today.`,
    gmp: `${ipo.name} IPO grey-market premium crossed your threshold.`,
  };
  return {
    kind: 'ipo',
    title: line[kind].replace(/\.$/, ''),
    body: `${line[kind]}${gmpNote}`,
    href: '/ipos',
    meta: { ipoSlug: ipo.slug, watchKind: kind },
  };
}

function buildIpoAlertPayload(params: IpoAlertParams, ipo: Ipo | undefined): NotificationPayload {
  const name = ipo?.name ?? params.ipoSlug;
  const what = IPO_TRIGGER_LABELS[params.trigger];
  const gmpNote =
    params.trigger === 'gmp_threshold' && ipo?.gmp_pct != null
      ? ` — now ${ipo.gmp_pct >= 0 ? '+' : ''}${ipo.gmp_pct}% (unofficial grey-market estimate)`
      : '';
  return {
    kind: 'ipo',
    title: `${name} — ${what}`,
    body: `Your IPO alert for ${name}: ${what}${gmpNote}.`,
    href: '/ipos',
    meta: { ipoSlug: params.ipoSlug, trigger: params.trigger },
  };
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
  summary: EvaluateSummary,
  commit: Commit
): Promise<number> {
  const quote = alert.symbol ? quoteBySymbol.get(alert.symbol.toUpperCase()) : undefined;
  const snap = quote ? snapshotFromQuote(quote) : null;
  if (!snap) {
    summary.skippedNoData += 1;
    return commit(alert, { lastEvaluatedAt: now, updatedAt: now });
  }

  const { result, peakPrice } = evaluateTrailingStop(
    alert.params as TrailingStopParams,
    snap.price,
    alert.peakPrice
  );
  const { notify, patch } = decideAlertTransition(alert, result, now);
  // The stored peak is the one the stop was judged against.
  const payloads = notify
    ? [await withEmailData(buildPayload(alert, result), { ...alert, peakPrice }, result, quoteBySymbol, emailCache, now)]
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
  summary: EvaluateSummary,
  commit: Commit
): Promise<number> {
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
  if (result === null) summary.skippedNoData += 1;

  const { notify, patch } = decideAlertTransition(alert, result, now);
  const payloads = notify && result ? [await withEmailData(buildPayload(alert, result), alert, result, quoteBySymbol, emailCache, now)] : [];
  return commit(alert, patch, payloads);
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

function buildNavPayload(alert: Alert, p: NavThresholdParams, nav: number, navDate: string | null): NotificationPayload {
  const shown = `₹${nav.toLocaleString('en-IN', { maximumFractionDigits: 4 })}`;
  return {
    kind: 'alert',
    title: `${p.fundName}: NAV ${shown}`,
    body: `The NAV of ${p.fundName}${navDate ? ` dated ${navDate}` : ''} is ${shown}, ${p.direction === 'above' ? 'at or above' : 'at or below'} the ₹${p.threshold.toLocaleString('en-IN')} you set.`,
    href: `/funds/${p.schemeCode}`,
    meta: { alertId: alert.id, alertType: alert.type, observedValue: nav, source: alert.source },
  };
}

function buildPayload(alert: Alert, result: EvalResult): NotificationPayload {
  const meta = { alertId: alert.id, alertType: alert.type, observedValue: result.observedValue, source: alert.source };
  const href = alert.symbol ? `/stock/${alert.symbol}` : '/portfolio';
  const sym = alert.symbol ?? '';

  switch (alert.type) {
    case 'price_threshold': {
      const p = alert.params as PriceThresholdParams;
      const verb = p.direction === 'above' ? 'rose to' : 'fell to';
      return {
        kind: 'alert',
        title: `${sym} ${verb} ${formatInr(result.observedValue)}`,
        body: `Your ${p.direction === 'above' ? 'target' : 'stop-loss'} of ${formatInr(p.threshold)} on ${sym} was reached — last price ${formatInr(result.observedValue)}.`,
        href,
        meta,
      };
    }
    case 'percent_move': {
      const p = alert.params as PercentMoveParams;
      const move = result.observedValue;
      return {
        kind: 'alert',
        title: `${sym} moved ${move >= 0 ? '+' : ''}${move.toFixed(2)}% today`,
        body: `${sym} is ${move >= 0 ? 'up' : 'down'} ${Math.abs(move).toFixed(2)}% from its previous close, past your ${p.pct}% ${p.direction} threshold.`,
        href,
        meta,
      };
    }
    case 'week52_breach': {
      const p = alert.params as Week52BreachParams;
      const near = p.withinPct && p.withinPct > 0 ? ` (within ${p.withinPct}%)` : '';
      return {
        kind: 'alert',
        title: `${sym} near its 52-week ${p.edge}${near}`,
        body: `${sym} at ${formatInr(result.observedValue)} has reached its 52-week ${p.edge}${near}.`,
        href,
        meta,
      };
    }
    case 'trailing_stop': {
      const p = alert.params as TrailingStopParams;
      const peak = alert.peakPrice ?? result.observedValue;
      return {
        kind: 'alert',
        title: `${sym} hit its trailing stop`,
        body: `${sym} fell to ${formatInr(result.observedValue)}, ${p.trailPct}% below its peak of ${formatInr(peak)} since this alert armed.`,
        href,
        meta,
      };
    }
    case 'cumulative_drawdown': {
      const p = alert.params as CumulativeDrawdownParams;
      const move = result.observedValue;
      return {
        kind: 'alert',
        title: `${sym} down ${Math.abs(move).toFixed(1)}% over ${p.windowSessions} sessions`,
        body: `${sym} has fallen ${Math.abs(move).toFixed(2)}% over the last ${p.windowSessions} trading sessions — past your ${p.pct}% drawdown threshold. A single day's move can look tame while a slide like this adds up.`,
        href,
        meta,
      };
    }
    case 'valuation_pe': {
      const p = alert.params as ValuationPeParams;
      const pe = result.observedValue.toFixed(1);
      return {
        kind: 'alert',
        title: `${sym} P/E is ${pe}`,
        body: `${sym} trades at a P/E of ${pe}, at or below ${p.maxPe} as you asked to be told. The P/E is on the last reported earnings.`,
        href,
        meta,
      };
    }
    case 'portfolio_pnl': {
      const p = alert.params as PortfolioPnlParams;
      const scope = alert.symbol ? `${alert.symbol} position` : 'Your portfolio';
      const label =
        p.metric === 'total_value'
          ? 'value'
          : p.metric === 'unrealized_pnl'
            ? 'unrealised P&L'
            : 'unrealised P&L %';
      const shown =
        p.metric === 'unrealized_pnl_pct'
          ? `${result.observedValue.toFixed(2)}%`
          : formatInr(result.observedValue);
      return {
        kind: 'alert',
        title: `${scope} ${label} crossed ${p.direction} ${p.metric === 'unrealized_pnl_pct' ? `${p.threshold}%` : formatInr(p.threshold)}`,
        body: `${scope} ${label} is now ${shown}.`,
        href,
        meta,
      };
    }
    default:
      // ipo / ipo_watch build their own payloads (buildIpo*Payload)
      return { kind: 'alert', title: 'Alert triggered', body: '', href, meta };
  }
}
