// Turns a notification that carries `meta.email` into the designed alert email. Returns null when it
// cannot, so the caller always has the plain email to fall back on: an alert must never be lost.

import { z } from 'zod';
import { buildAlertEmail, buildMorningBriefEmail, normaliseAppUrl, type RenderedEmail } from '@/emails/emails';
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

/** The morning brief as the designed email, from `meta.morningBrief`. Null (so the plain email is sent) when the data does not parse. */
function renderDesignedBrief(payload: NotificationPayload, appUrl: string, contactLine: string | undefined): RenderedEmail | null {
  const parsed = briefSchema.safeParse(payload.meta?.morningBrief);
  if (!parsed.success) return null;
  try {
    return buildMorningBriefEmail({ ...parsed.data, appUrl: normaliseAppUrl(appUrl), contactLine });
  } catch (err) {
    console.error('[brief-email] could not render the designed email', err);
    return null;
  }
}

export function renderDesignedAlert(payload: NotificationPayload, appUrl: string, contactLine: string | undefined): RenderedEmail | null {
  if (payload.meta?.morningBrief) return renderDesignedBrief(payload, appUrl, contactLine);
  const parsed = emailDataSchema.safeParse(payload.meta?.email);
  if (!parsed.success) return null;
  const base = normaliseAppUrl(appUrl);
  try {
    return buildAlertEmail({
      ...parsed.data,
      appUrl: base,
      contactLine,
      summary: payload.body,
      alertUrl: `${base}${payload.href ?? '/alerts'}`,
      manageAlertUrl: `${base}/alerts`,
    });
  } catch (err) {
    console.error('[alert-email] could not render the designed email', err);
    return null;
  }
}
