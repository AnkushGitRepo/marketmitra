// Turns a notification that carries `meta.email` into the designed alert email. Returns null when it
// cannot, so the caller always has the plain email to fall back on: an alert must never be lost.

import { z } from 'zod';
import { buildAlertEmail, normaliseAppUrl, type RenderedEmail } from '@/emails/emails';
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

export function renderDesignedAlert(payload: NotificationPayload, appUrl: string, contactLine: string | undefined): RenderedEmail | null {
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
