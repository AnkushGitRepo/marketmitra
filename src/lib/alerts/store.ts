import { pausedUsersExcluded } from '@/lib/account/lifecycleStore';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import type { NotificationPayload } from '@/lib/notifications/types';
import { isHosted } from '@/lib/deployment-mode';
import { servesUser } from '@/lib/system/sharedData';
import { paramsEdit, statusAfterEdit } from './editRules';
import type { Alert, AlertParams, AlertSource, AlertStatus } from './types';

interface AlertDocument {
  _id: ObjectId;
  userId: string;
  type: Alert['type'];
  symbol: string | null;
  params: Omit<AlertParams, 'type'>;
  note: string | null;
  status: AlertStatus;
  rearm: boolean;
  cooldownMinutes: number;
  armed: boolean;
  cooldownUntil: Date | null;
  lastEvaluatedAt: Date | null;
  triggeredAt: Date | null;
  lastObservedValue: number | null;
  sentKeys: string[] | null;
  peakPrice: number | null;
  source: AlertSource;
  createdAt: Date;
  updatedAt: Date;
  /** Additive and optional: set when an edit changes `params`. */
  paramsChangedAt?: Date;
  /** Messages claimed by a cycle and not yet confirmed as sent (delivery.ts). */
  pendingDelivery?: PendingDelivery[];
}

export interface PendingDelivery {
  id: string;
  payload: NotificationPayload;
  /** When the cycle now responsible for sending it took it. */
  claimedAt: Date;
  attempts: number;
}

function toAlert(doc: AlertDocument): Alert {
  return {
    id: doc._id.toString(),
    userId: doc.userId,
    type: doc.type,
    symbol: doc.symbol,
    params: doc.params,
    note: doc.note,
    status: doc.status,
    rearm: doc.rearm,
    cooldownMinutes: doc.cooldownMinutes,
    armed: doc.armed,
    cooldownUntil: doc.cooldownUntil,
    lastEvaluatedAt: doc.lastEvaluatedAt,
    triggeredAt: doc.triggeredAt,
    lastObservedValue: doc.lastObservedValue,
    sentKeys: doc.sentKeys ?? null,
    peakPrice: doc.peakPrice ?? null,
    // Docs written before this field existed have no `source` — treat them
    // as user-created rather than crashing on a missing field.
    source: doc.source ?? 'user',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    ...(doc.paramsChangedAt ? { paramsChangedAt: doc.paramsChangedAt } : {}),
  };
}

/** The most alerts one user may hold. The evaluation cycle reads every active alert, so an unbounded count is unbounded cron cost. */
export const MAX_ALERTS_PER_USER = 100;

let indexPromise: Promise<unknown> | undefined;

/** Non-unique indexes only, so building them never fails on existing data. Created once per process; a failed build is retried. */
async function collection() {
  const db = await getDb();
  const col = db.collection<AlertDocument>('alerts');
  indexPromise ??= col
    .createIndexes([
      { key: { userId: 1, createdAt: -1 }, name: 'user_created' },
      { key: { status: 1 }, name: 'status' },
      { key: { 'pendingDelivery.claimedAt': 1 }, name: 'pending_delivery', sparse: true },
    ])
    .catch(() => {
      indexPromise = undefined;
    });
  await indexPromise;
  return col;
}

export async function countAlerts(userId: string): Promise<number> {
  const col = await collection();
  return col.countDocuments({ userId });
}

export interface CreateAlertInput {
  type: Alert['type'];
  symbol: string | null;
  params: Omit<AlertParams, 'type'>;
  note?: string | null;
  rearm?: boolean;
  cooldownMinutes?: number;
  /** Defaults to 'user'. Pass 'auto_guardrail' from the holding-add hook,
   * or 'mitra' from Mitra's own chat tools — both get logged to the
   * mitraActions audit trail by their respective callers. */
  source?: AlertSource;
}

export async function listAlerts(userId: string): Promise<Alert[]> {
  const col = await collection();
  const docs = await col.find({ userId }).sort({ createdAt: -1 }).toArray();
  return docs.map(toAlert);
}

export async function getAlertById(userId: string, id: string): Promise<Alert | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await collection();
  const doc = await col.findOne({ _id: new ObjectId(id), userId });
  return doc ? toAlert(doc) : null;
}

/** MongoDB filter for active alerts evaluated by this deployment (#572, #659), or null when nothing can match. */
export function activeAlertsFilter(
  hosted: boolean,
  paused: { userId?: { $nin: string[] } }
): { status: 'active'; userId: string | { $ne: string } | { $nin: string[] } } | null {
  const pausedIds = paused.userId?.$nin ?? [];
  if (!hosted) {
    return pausedIds.includes('local') ? null : { status: 'active', userId: 'local' };
  }
  if (pausedIds.length === 0) return { status: 'active', userId: { $ne: 'local' } };
  return { status: 'active', userId: { $nin: [...new Set(['local', ...pausedIds])] } };
}

/** Every alert the evaluation cron should look at this cycle — active,
 * across all users served by this deployment. */
export async function listActiveAlerts(): Promise<Alert[]> {
  // Deactivated and pending-deletion accounts are paused (#535): their alerts are kept but not evaluated.
  // The database can be shared by the live site and a local instance; each evaluates only its own users (#572).
  const filter = activeAlertsFilter(isHosted(), await pausedUsersExcluded());
  if (!filter) return [];
  const col = await collection();
  const docs = await col.find(filter, { projection: { pendingDelivery: 0 } }).toArray();
  return docs.map(toAlert);
}

export async function createAlert(userId: string, input: CreateAlertInput): Promise<Alert> {
  const col = await collection();
  const now = new Date();
  const doc: AlertDocument = {
    _id: new ObjectId(),
    userId,
    type: input.type,
    symbol: input.symbol ? input.symbol.toUpperCase() : null,
    params: input.params,
    note: input.note?.trim() || null,
    status: 'active',
    rearm: input.rearm ?? false,
    cooldownMinutes: input.cooldownMinutes ?? 60,
    armed: true,
    cooldownUntil: null,
    lastEvaluatedAt: null,
    triggeredAt: null,
    lastObservedValue: null,
    sentKeys: input.type === 'ipo_watch' || input.type === 'portfolio_rules' ? [] : null,
    peakPrice: null,
    source: input.source ?? 'user',
    createdAt: now,
    updatedAt: now,
  };
  await col.insertOne(doc);
  return toAlert(doc);
}

/** The user's single IPO-watch subscription, or null. */
export async function getIpoWatch(userId: string): Promise<Alert | null> {
  const col = await collection();
  const doc = await col.findOne({ userId, type: 'ipo_watch' });
  return doc ? toAlert(doc) : null;
}

/** The `$pull` that lets a moved grey-market level be announced again. */
const DROP_GMP_KEYS = { sentKeys: /:gmp$/ };

/** Create-or-replace the user's IPO-watch subscription (there is only ever
 * one). `sentKeys` survive an edit, so events already announced are not sent
 * again; only the grey-market keys are dropped when its level changes. */
export async function upsertIpoWatch(
  userId: string,
  params: Omit<AlertParams & { type: 'ipo_watch' }, 'type'>
): Promise<Alert> {
  const col = await collection();
  const now = new Date();
  const existing = await col.findOne({ userId, type: 'ipo_watch' });
  const edit = existing ? paramsEdit('ipo_watch', existing.params, params) : null;
  const result = await col.findOneAndUpdate(
    { userId, type: 'ipo_watch' },
    {
      $set: { params, status: 'active', updatedAt: now, ...(edit?.changed === false ? {} : { paramsChangedAt: now }) },
      ...(edit?.dropGmpKeys ? { $pull: DROP_GMP_KEYS } : {}),
      $setOnInsert: {
        ...(existing ? {} : { sentKeys: [] }),
        _id: new ObjectId(),
        userId,
        type: 'ipo_watch',
        symbol: null,
        note: null,
        rearm: false,
        cooldownMinutes: 60,
        armed: true,
        cooldownUntil: null,
        lastEvaluatedAt: null,
        triggeredAt: null,
        lastObservedValue: null,
        peakPrice: null,
        source: 'user',
        createdAt: now,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
  return toAlert(result!);
}

/** The user's single portfolio-rules alert, or null. */
export async function getPortfolioRules(userId: string): Promise<Alert | null> {
  const col = await collection();
  const doc = await col.findOne({ userId, type: 'portfolio_rules' });
  return doc ? toAlert(doc) : null;
}

/** Create-or-replace the user's portfolio rules (there is only ever one). Saving resets `sentKeys`, so a rule
 * that is already true announces once on the next cycle instead of staying silent about a state the user just set. */
export async function upsertPortfolioRules(
  userId: string,
  params: Omit<AlertParams & { type: 'portfolio_rules' }, 'type'>
): Promise<Alert> {
  const col = await collection();
  const now = new Date();
  const result = await col.findOneAndUpdate(
    { userId, type: 'portfolio_rules' },
    {
      $set: { params, status: 'active', sentKeys: [], updatedAt: now },
      $setOnInsert: {
        _id: new ObjectId(),
        userId,
        type: 'portfolio_rules',
        symbol: null,
        note: null,
        rearm: false,
        cooldownMinutes: 60,
        armed: true,
        cooldownUntil: null,
        lastEvaluatedAt: null,
        triggeredAt: null,
        lastObservedValue: null,
        peakPrice: null,
        source: 'user',
        createdAt: now,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
  return toAlert(result!);
}

export interface UpdateAlertInput {
  params?: Omit<AlertParams, 'type'>;
  note?: string | null;
  status?: Extract<AlertStatus, 'active' | 'paused'>;
  rearm?: boolean;
  cooldownMinutes?: number;
}

/** User-facing edit. Re-activating (or editing params of) an alert resets
 * the re-arm gate so a previously-triggered alert starts clean. */
export async function updateAlert(
  userId: string,
  id: string,
  input: UpdateAlertInput
): Promise<Alert | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await collection();
  const set: Partial<AlertDocument> = { updatedAt: new Date() };
  if (input.params !== undefined) {
    set.params = input.params;
    set.peakPrice = null; // a trailing stop edited to new parameters must not be judged against the old peak
  }
  if (input.note !== undefined) set.note = input.note?.trim() || null;
  if (input.rearm !== undefined) set.rearm = input.rearm;
  if (input.cooldownMinutes !== undefined) set.cooldownMinutes = input.cooldownMinutes;
  const current = await col.findOne({ _id: new ObjectId(id), userId }, { projection: { status: 1, type: 1, params: 1 } });
  if (!current) return null;
  const edit = input.params !== undefined ? paramsEdit(current.type, current.params, input.params) : null;
  if (edit?.changed) set.paramsChangedAt = set.updatedAt;
  const nextStatus = statusAfterEdit({
    current: current.status,
    requested: input.status,
    paramsChanged: input.params !== undefined,
  });
  if (nextStatus !== null) {
    set.status = nextStatus;
    set.armed = true;
    set.cooldownUntil = null;
  }
  const result = await col.findOneAndUpdate(
    { _id: new ObjectId(id), userId },
    { $set: set, ...(edit?.dropGmpKeys ? { $pull: DROP_GMP_KEYS } : {}) },
    { returnDocument: 'after' }
  );
  return result ? toAlert(result) : null;
}

export type AlertTransitionPatch = Partial<
  Pick<
    Alert,
    | 'status'
    | 'armed'
    | 'cooldownUntil'
    | 'triggeredAt'
    | 'lastEvaluatedAt'
    | 'lastObservedValue'
    | 'sentKeys'
    | 'peakPrice'
    | 'updatedAt'
  >
>;

/**
 * The evaluation cycle's only state write (see `decideAlertTransition`): a compare-and-set against the alert as the
 * cycle read it. False means another cycle or a user edit got there first, so the caller must send nothing.
 */
export async function claimAlertTransition(
  alert: Pick<Alert, 'id' | 'armed' | 'updatedAt'>,
  patch: AlertTransitionPatch,
  deliveries: readonly PendingDelivery[] = []
): Promise<boolean> {
  if (!ObjectId.isValid(alert.id)) return false;
  const col = await collection();
  const result = await col.updateOne(
    { _id: new ObjectId(alert.id), status: 'active', armed: alert.armed, updatedAt: alert.updatedAt },
    { $set: patch, ...(deliveries.length > 0 ? { $push: { pendingDelivery: { $each: [...deliveries] } } } : {}) }
  );
  return result.modifiedCount === 1;
}

/** Messages claimed before `claimedBefore` and still not sent, for the users this deployment serves. */
export async function listPendingDeliveries(
  claimedBefore: Date
): Promise<{ alertId: string; userId: string; delivery: PendingDelivery }[]> {
  const col = await collection();
  const docs = await col
    .find({ 'pendingDelivery.claimedAt': { $lte: claimedBefore }, ...(await pausedUsersExcluded()) })
    .toArray();
  const hosted = isHosted();
  return docs
    .filter((d) => servesUser(d.userId, hosted))
    .flatMap((d) =>
      (d.pendingDelivery ?? [])
        .filter((delivery) => delivery.claimedAt <= claimedBefore)
        .map((delivery) => ({ alertId: d._id.toString(), userId: d.userId, delivery }))
    );
}

/** Takes over one unsent message. False when another cycle took it first. */
export async function reclaimDelivery(alertId: string, delivery: PendingDelivery, now: Date): Promise<boolean> {
  const col = await collection();
  const result = await col.updateOne(
    { _id: new ObjectId(alertId), pendingDelivery: { $elemMatch: { id: delivery.id, claimedAt: delivery.claimedAt } } },
    { $set: { 'pendingDelivery.$.claimedAt': now }, $inc: { 'pendingDelivery.$.attempts': 1 } }
  );
  return result.modifiedCount === 1;
}

export async function completeDelivery(alertId: string, deliveryId: string): Promise<void> {
  const col = await collection();
  await col.updateOne({ _id: new ObjectId(alertId) }, { $pull: { pendingDelivery: { id: deliveryId } } });
}

export async function deleteAlert(userId: string, id: string): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const col = await collection();
  const result = await col.deleteOne({ _id: new ObjectId(id), userId });
  return result.deletedCount > 0;
}
