// Builds and delivers one user's morning dispatch (#129): in-app notification plus email, through the same fan-out the alerts use.
// Only the in-app record and email: no Slack, Telegram, WhatsApp or webhook in this phase.

import { createHash } from 'node:crypto';
import { getQuotes } from '@/lib/dashboard/quotes';
import { listHoldings } from '@/lib/holdings';
import { deliverEmail, deliverNotification, resolveEmailRoute } from '@/lib/notifications/deliver';
import { dispatchToEmailData } from './briefEmail';
import { buildDispatch, DISPATCH_WINDOW_MS, portfolioPositions, portfolioWeights, renderDispatchText, upgradeDispatch, type Dispatch, type PositionsBySymbol } from './dispatch';
import { claimRetry, saveDispatch, setDispatchOutcome, type DispatchEmail, type StoredDispatch } from './dispatchStore';
import { istDay } from './caps';
import { getMemories, listAnalysts, recentEntries } from './store';

export const DISPATCH_HREF = '/agents';
/** Stored when delivery threw, which happens only before the in-app record is written: the retry then does the whole delivery. */
const NOT_DELIVERED = 'not delivered';

/** One key per user and India day, so a send that failed only on our side is not delivered twice. The user id is not sent as is. */
const emailKeyFor = (userId: string, day: string): string => `morning-brief/${day}/${createHash('sha256').update(userId).digest('hex')}`;

interface PortfolioFigures {
  weights: Record<string, number>;
  positions: PositionsBySymbol;
}

/** Each holding's share of the portfolio and its cost and gain. Nicetys: when holdings or live prices cannot be read the brief simply has none. */
async function loadPortfolio(userId: string): Promise<PortfolioFigures> {
  try {
    const holdings = await listHoldings(userId);
    if (holdings.length === 0) return { weights: {}, positions: {} };
    const quotes = await getQuotes([...new Set(holdings.map((h) => h.symbol))]);
    const prices = Object.fromEntries(quotes.map((q) => [q.symbol.toUpperCase(), q.price]));
    return { weights: portfolioWeights(holdings, prices), positions: portfolioPositions(holdings, prices) };
  } catch {
    return { weights: {}, positions: {} };
  }
}

/** Today's dispatch for the user, computed from their analysts and journal. Null when there is nothing worth sending. */
export async function previewDispatch(userId: string, now: Date): Promise<Dispatch | null> {
  const [analysts, entries, figures] = await Promise.all([listAnalysts(userId), recentEntries(userId, new Date(now.getTime() - DISPATCH_WINDOW_MS)), loadPortfolio(userId)]);
  // What each analyst noticed changing (#612). Best effort: without it the brief simply has no was/now lines.
  const memories = await Promise.resolve()
    .then(() => getMemories(userId, [...new Set(entries.map((e) => e.symbol))]))
    .catch(() => ({}));
  const changes = Object.fromEntries(Object.entries(memories).map(([symbol, m]) => [symbol, m.deltas]));
  return buildDispatch(
    analysts.map((a) => ({ symbol: a.symbol, status: a.status, summary: a.dossier?.summary ?? null })),
    entries,
    now,
    figures.weights,
    changes,
    figures.positions
  );
}

export interface DeliveryReport {
  email: DispatchEmail;
  detail: string | null;
}

const payloadFor = (title: string, body: string, brief?: Dispatch) => ({ kind: 'insight' as const, title, body, href: DISPATCH_HREF, meta: { source: 'morning-dispatch', ...(brief ? { morningBrief: dispatchToEmailData(brief) } : {}) } });

async function deliver(userId: string, title: string, body: string, brief?: Dispatch, emailKey?: string): Promise<DeliveryReport> {
  const route = await resolveEmailRoute(userId);
  const { results } = await deliverNotification(userId, payloadFor(title, body, brief), route.kind === 'send' ? { email: route.to, emailKey } : { email: false, emailSkipped: route.reason });
  const email = results.find((r) => r.channel === 'email');
  if (!email) return { email: 'skipped', detail: route.kind === 'skip' ? route.reason : null };
  return { email: email.status === 'sent' ? 'sent' : email.status === 'skipped' ? 'skipped' : 'failed', detail: email.detail ?? null };
}

export type RunResult = { kind: 'sent'; report: DeliveryReport } | { kind: 'nothing' } | { kind: 'already' };

/** The second try of a saved brief: the email alone when the in-app record was written, everything when nothing was. */
async function retry(userId: string, saved: StoredDispatch): Promise<DeliveryReport> {
  const brief = upgradeDispatch(saved.dispatch);
  const key = emailKeyFor(userId, saved.day);
  if (saved.emailDetail === NOT_DELIVERED) return deliver(userId, saved.title, saved.body, brief, key);
  const route = await resolveEmailRoute(userId);
  if (route.kind === 'skip') return { email: 'skipped', detail: route.reason };
  const result = await deliverEmail(userId, payloadFor(saved.title, saved.body, brief), route.to, key);
  return { email: result.status === 'sent' ? 'sent' : result.status === 'skipped' ? 'skipped' : 'failed', detail: result.detail ?? null };
}

/** The scheduled path: saves the brief once per India day, then delivers it. A later run of the same day retries a failed email once. */
export async function runDispatch(userId: string, now: Date): Promise<RunResult> {
  const failed = await claimRetry(userId, istDay(now), now);
  if (failed) {
    const report = await retry(userId, failed);
    await setDispatchOutcome(userId, istDay(now), report.email, report.detail);
    return { kind: 'sent', report };
  }
  const d = await previewDispatch(userId, now);
  if (!d) return { kind: 'nothing' };
  const body = renderDispatchText(d);
  // Claim the day first, so two overlapping runs cannot both send.
  const claimed = await saveDispatch(userId, { day: istDay(now), title: d.title, body, dispatch: d, email: 'skipped', emailDetail: 'pending' }, now);
  if (!claimed) return { kind: 'already' };
  const report = await deliver(userId, d.title, body, d, emailKeyFor(userId, istDay(now))).catch(async (err) => {
    await setDispatchOutcome(userId, istDay(now), 'failed', NOT_DELIVERED).catch(() => undefined);
    throw err;
  });
  await setDispatchOutcome(userId, istDay(now), report.email, report.detail);
  return { kind: 'sent', report };
}

/** "Send test": delivers today's preview (or a short test message when nothing is material) without saving a brief or claiming the day. */
export async function sendTestDispatch(userId: string, now: Date): Promise<DeliveryReport> {
  const d = await previewDispatch(userId, now);
  if (d) return deliver(userId, `[Test] ${d.title}`, renderDispatchText(d), d);
  return deliver(userId, '[Test] Morning brief', 'This is a test of your morning brief. Your analysts logged nothing material in the last 24 hours, so a real brief would not be sent today.\n\nNot investment advice.');
}
