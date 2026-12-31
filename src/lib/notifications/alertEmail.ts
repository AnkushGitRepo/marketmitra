// Turns any notification into a designed email (ADR 0040, amended by #646): the stock alert, the morning brief or the generic
// notice. Null only if rendering throws, so the caller still has the plain email to fall back on: an alert must never be lost.

import { z } from 'zod';
import { buildAlertEmail, buildMorningBriefEmail, buildNoticeEmail, normaliseAppUrl, type RenderedEmail } from '@/emails/emails';
import { logEvent } from '@/lib/system/eventLog';
import type { NotificationPayload } from './types';

const emailDataSchema = z.object({
  type: z.enum(['STOP-LOSS', 'DRAWDOWN', 'PRICE TARGET', 'BIG MOVE', '52-WEEK', 'PORTFOLIO']),
  direction: z.enum(['up', 'down']),
  stockName: z.string().min(1),
  ticker: z.string().min(1),
  exchange: z.enum(['NSE', 'BSE']),
  triggeredAt: z.string().min(1),
  currentPrice: z.string().min(1),
  priceLabel: z.string(),
  changePct: z.string().min(1),
  changePeriod: z.string(),
  triggerLabel: z.string().min(1),
  triggerLevel: z.string().min(1),
  holdingImpact: z.string(),
  holdingDetail: z.string(),
});

const briefItemSchema = z.object({
  symbol: z.string().min(1),
  kind: z.string(),
  headline: z.string().min(1),
  narrative: z.string().nullish(),
  weight: z.string().nullish(),
  position: z.string().nullish(),
  question: z.string().nullish(),
  sourceUrl: z.string().nullish(),
});

const briefSchema = z.object({ dateLabel: z.string().min(1), summary: z.string(), attention: z.array(briefItemSchema), catalysts: z.array(briefItemSchema), quiet: z.array(z.string()) });

/** Not awaited: rendering is synchronous and `logEvent` never throws. */
function logRenderFailure(what: string, error: unknown): void {
  void logEvent({ level: 'error', source: 'alerts:email', message: `could not render the ${what} email: ${error instanceof Error ? error.message : 'unknown error'}` });
}

/** The morning brief as the designed email, from `meta.morningBrief`. Null (so the plain email is sent) when the data does not parse. */
function renderDesignedBrief(payload: NotificationPayload, appUrl: string, contactLine: string | undefined): RenderedEmail | null {
  const parsed = briefSchema.safeParse(payload.meta?.morningBrief);
  if (!parsed.success) return null;
  try {
    return buildMorningBriefEmail({ ...parsed.data, appUrl: normaliseAppUrl(appUrl), contactLine });
  } catch (err) {
    logRenderFailure('morning brief', err);
    return null;
  }
}

const istTime = (now: Date): string =>
  `${new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(now).replace(/\s/g, ' ')} IST`;

/** Any notification as the designed notice: the title, the body line by line, and a button to where it points. */
function renderNotice(payload: NotificationPayload, appUrl: string, contactLine: string | undefined, now: Date): RenderedEmail {
  const base = normaliseAppUrl(appUrl);
  const manage = payload.kind === 'alert' || payload.kind === 'ipo' ? '/alerts' : '/settings#notifications';
  return buildNoticeEmail({
    appUrl: base,
    contactLine,
    kind: payload.kind,
    title: payload.title,
    body: payload.body,
    url: `${base}${payload.href ?? ''}`,
    manageUrl: `${base}${manage}`,
    sentAt: istTime(now),
  });
}

/**
 * Every notification email is designed: the stock alert when `meta.email` is usable, the morning brief when `meta.morningBrief` is,
 * otherwise the generic notice. Null only if a template throws while rendering, so the caller can still send the plain email then.
 */
export function renderDesignedAlert(payload: NotificationPayload, appUrl: string, contactLine: string | undefined, now: Date = new Date()): RenderedEmail | null {
  try {
    if (payload.meta?.morningBrief) {
      const brief = renderDesignedBrief(payload, appUrl, contactLine);
      if (brief) return brief;
    }
    return renderStockAlert(payload, appUrl, contactLine) ?? renderNotice(payload, appUrl, contactLine, now);
  } catch (err) {
    logRenderFailure('notification', err);
    return null;
  }
}

function renderStockAlert(payload: NotificationPayload, appUrl: string, contactLine: string | undefined): RenderedEmail | null {
  const parsed = emailDataSchema.safeParse(payload.meta?.email);
  if (!parsed.success) return null;
  const base = normaliseAppUrl(appUrl);
  return buildAlertEmail({
    ...parsed.data,
    appUrl: base,
    contactLine,
    summary: payload.body,
    alertUrl: `${base}${payload.href ?? '/alerts'}`,
    manageAlertUrl: `${base}/alerts`,
  });
}
