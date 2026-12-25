// At-least-once delivery (ADR 0014, amendment of 2026-12-25): a run that dies after sending and before clearing sends
// again. One order everywhere:
//   1. claim the alert's state change (compare-and-set), storing the messages on the alert;
//   2. deliver;
//   3. clear each message that went out. A failed one stays, and a later cycle retries it.
// A cycle that loses the claim sends nothing.

import { randomUUID } from 'node:crypto';
import { deliverNotification, resolveChannels } from '@/lib/notifications/deliver';
import type { NotificationPayload } from '@/lib/notifications/types';
import { logEvent } from '@/lib/system/eventLog';
import {
  claimAlertTransition,
  completeDelivery,
  listPendingDeliveries,
  reclaimDelivery,
  type AlertTransitionPatch,
  type PendingDelivery,
} from './store';
import type { Alert } from './types';

/** How long a claimed message is left to the cycle that claimed it. Well above the route's 60 s limit. */
export const DELIVERY_LEASE_MS = 5 * 60_000;
export const MAX_DELIVERY_ATTEMPTS = 5;

export interface DeliveryCount {
  readonly sent: number;
  readonly failed: number;
}

async function deliverOne(alertId: string, userId: string, delivery: PendingDelivery): Promise<boolean> {
  try {
    const channels = await resolveChannels(userId);
    // Throws only when not even the in-app record was written, so a retry cannot repeat a delivered message.
    await deliverNotification(userId, delivery.payload, channels);
  } catch (error) {
    const gaveUp = delivery.attempts >= MAX_DELIVERY_ATTEMPTS;
    const reason = error instanceof Error ? error.message : 'unknown error';
    await logEvent({
      level: 'error',
      source: 'alerts.evaluate',
      message: gaveUp
        ? `alert delivery gave up after ${delivery.attempts} attempts: ${reason}`
        : `alert delivery failed, will retry: ${reason}`,
      meta: { alertId, type: delivery.payload.meta?.alertType ?? delivery.payload.kind },
    });
    if (gaveUp) await completeDelivery(alertId, delivery.id);
    return false;
  }
  await completeDelivery(alertId, delivery.id);
  return true;
}

/** Writes the alert's new state and, only if this cycle won that write, sends the messages that go with it. */
export async function claimAndDeliver(
  alert: Alert,
  patch: AlertTransitionPatch,
  payloads: readonly NotificationPayload[],
  now: Date
): Promise<DeliveryCount> {
  const deliveries: PendingDelivery[] = payloads.map((payload) => ({ id: randomUUID(), payload, claimedAt: now, attempts: 1 }));
  if (!(await claimAlertTransition(alert, patch, deliveries))) return { sent: 0, failed: 0 };

  let sent = 0;
  // One at a time: one failing message neither loses nor repeats the others.
  for (const delivery of deliveries) {
    if (await deliverOne(alert.id, alert.userId, delivery)) sent += 1;
  }
  return { sent, failed: deliveries.length - sent };
}

/** Sends what an earlier cycle claimed but did not get out (a failure, or a run killed part-way). */
export async function retryPendingDeliveries(now: Date): Promise<DeliveryCount> {
  const due = await listPendingDeliveries(new Date(now.getTime() - DELIVERY_LEASE_MS));
  let sent = 0;
  let failed = 0;
  for (const { alertId, userId, delivery } of due) {
    if (!(await reclaimDelivery(alertId, delivery, now))) continue;
    // Checked here too: a send that kills the run never reaches the catch in deliverOne.
    if (delivery.attempts >= MAX_DELIVERY_ATTEMPTS) {
      await logEvent({
        level: 'error',
        source: 'alerts.evaluate',
        message: `alert delivery gave up after ${delivery.attempts} attempts that did not finish`,
        meta: { alertId, type: delivery.payload.meta?.alertType ?? delivery.payload.kind },
      });
      await completeDelivery(alertId, delivery.id);
      failed += 1;
      continue;
    }
    const attempt = { ...delivery, claimedAt: now, attempts: delivery.attempts + 1 };
    if (await deliverOne(alertId, userId, attempt)) sent += 1;
    else failed += 1;
  }
  return { sent, failed };
}
