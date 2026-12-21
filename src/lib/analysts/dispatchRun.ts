// Builds and delivers one user's morning dispatch (#129): in-app notification plus email, through the same fan-out the alerts use.
// Only the in-app record and email: no Slack, Telegram, WhatsApp or webhook in this phase.

import { getQuotes } from '@/lib/dashboard/quotes';
import { listHoldings } from '@/lib/holdings';
import { deliverNotification, resolveEmailRoute } from '@/lib/notifications/deliver';
import { buildDispatch, DISPATCH_WINDOW_MS, portfolioWeights, renderDispatchText, type Dispatch } from './dispatch';
import { saveDispatch, setDispatchOutcome, type DispatchEmail } from './dispatchStore';
import { istDay } from './caps';
import { getMemories, listAnalysts, recentEntries } from './store';

export const DISPATCH_HREF = '/agents';

/** Each holding's share of the portfolio. Weights are a nicety: when holdings or live prices cannot be read the brief simply has none. */
async function loadWeights(userId: string): Promise<Record<string, number>> {
  try {
    const holdings = await listHoldings(userId);
    if (holdings.length === 0) return {};
    const quotes = await getQuotes([...new Set(holdings.map((h) => h.symbol))]);
    return portfolioWeights(holdings, Object.fromEntries(quotes.map((q) => [q.symbol.toUpperCase(), q.price])));
  } catch {
    return {};
  }
}

/** Today's dispatch for the user, computed from their analysts and journal. Null when there is nothing worth sending. */
export async function previewDispatch(userId: string, now: Date): Promise<Dispatch | null> {
  const [analysts, entries, weights] = await Promise.all([listAnalysts(userId), recentEntries(userId, new Date(now.getTime() - DISPATCH_WINDOW_MS)), loadWeights(userId)]);
  // What each analyst noticed changing (#612). Best effort: without it the brief simply has no was/now lines.
  const memories = await Promise.resolve()
    .then(() => getMemories(userId, [...new Set(entries.map((e) => e.symbol))]))
    .catch(() => ({}));
  const changes = Object.fromEntries(Object.entries(memories).map(([symbol, m]) => [symbol, m.deltas]));
  return buildDispatch(
    analysts.map((a) => ({ symbol: a.symbol, status: a.status, summary: a.dossier?.summary ?? null })),
    entries,
    now,
    weights,
    changes
  );
}

export interface DeliveryReport {
  email: DispatchEmail;
  detail: string | null;
}

async function deliver(userId: string, title: string, body: string): Promise<DeliveryReport> {
  const route = await resolveEmailRoute(userId);
  const { results } = await deliverNotification(userId, { kind: 'insight', title, body, href: DISPATCH_HREF, meta: { source: 'morning-dispatch' } }, route.kind === 'send' ? { email: route.to } : { email: false, emailSkipped: route.reason });
  const email = results.find((r) => r.channel === 'email');
  if (!email) return { email: 'skipped', detail: route.kind === 'skip' ? route.reason : null };
  return { email: email.status === 'sent' ? 'sent' : email.status === 'skipped' ? 'skipped' : 'failed', detail: email.detail ?? null };
}

export type RunResult = { kind: 'sent'; report: DeliveryReport } | { kind: 'nothing' } | { kind: 'already' };

/** The scheduled path: saves the brief once per India day, then delivers it. */
export async function runDispatch(userId: string, now: Date): Promise<RunResult> {
  const d = await previewDispatch(userId, now);
  if (!d) return { kind: 'nothing' };
  const body = renderDispatchText(d);
  // Claim the day first, so two overlapping runs cannot both send.
  const claimed = await saveDispatch(userId, { day: istDay(now), title: d.title, body, dispatch: d, email: 'skipped', emailDetail: 'pending' }, now);
  if (!claimed) return { kind: 'already' };
  const report = await deliver(userId, d.title, body);
  await setDispatchOutcome(userId, istDay(now), report.email, report.detail);
  return { kind: 'sent', report };
}

/** "Send test": delivers today's preview (or a short test message when nothing is material) without saving a brief or claiming the day. */
export async function sendTestDispatch(userId: string, now: Date): Promise<DeliveryReport> {
  const d = await previewDispatch(userId, now);
  if (d) return deliver(userId, `[Test] ${d.title}`, renderDispatchText(d));
  return deliver(userId, '[Test] Morning brief', 'This is a test of your morning brief. Your analysts logged nothing material in the last 24 hours, so a real brief would not be sent today.\n\nNot investment advice.');
}
