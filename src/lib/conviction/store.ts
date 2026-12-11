// Conviction entries (#411): one per (user, symbol). A target price and a P/E level each keep a single alert in step;
// clearing the level or deleting the entry removes that alert.

import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { createAlert, deleteAlert, updateAlert } from '@/lib/alerts/store';
import type { AlertParams, AlertType } from '@/lib/alerts/types';
import type { ConvictionEntry } from './board';
import { MAX_ENTRIES_PER_USER, type ConvictionInput, type ConvictionTag, type TargetDirection } from './schema';
import { targetAlertNote, targetAlertParams, valuationAlertNote } from './targetAlert';

interface EntryDoc {
  _id: ObjectId;
  userId: string;
  symbol: string;
  tag: ConvictionTag;
  waitFor: string | null;
  targetPrice: number | null;
  targetDirection: TargetDirection;
  noteId: string | null;
  alertId: string | null;
  /** Both absent on entries saved before P/E levels existed. */
  maxPe?: number | null;
  valuationAlertId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function toEntry(doc: EntryDoc): ConvictionEntry {
  return {
    id: doc._id.toString(),
    symbol: doc.symbol,
    tag: doc.tag,
    waitFor: doc.waitFor,
    targetPrice: doc.targetPrice,
    targetDirection: doc.targetDirection,
    noteId: doc.noteId,
    maxPe: doc.maxPe ?? null,
  };
}

async function collection() {
  const db = await getDb();
  return db.collection<EntryDoc>('convictionEntries');
}

export async function listEntries(userId: string): Promise<ConvictionEntry[]> {
  const col = await collection();
  return (await col.find({ userId }).sort({ createdAt: 1 }).toArray()).map(toEntry);
}

interface WantedAlert {
  readonly type: AlertType;
  readonly params: Omit<AlertParams, 'type'>;
  readonly note: string;
  /** Whether the level moved since the last save. */
  readonly changed: boolean;
}

/** Keeps one alert in step with a level on the entry. Returns the alert id to store, or null when there is none. */
async function syncAlert(userId: string, symbol: string, alertId: string | null, wanted: WantedAlert | null): Promise<string | null> {
  if (!wanted) {
    if (alertId) await deleteAlert(userId, alertId);
    return null;
  }
  const { type, params, note, changed } = wanted;
  if (alertId) {
    // Writing params re-arms the alert, so send them only for a moved level; a tag or note edit must not make an
    // alert that already fired do so again.
    const updated = await updateAlert(userId, alertId, changed ? { params, note } : { note });
    if (updated) return updated.id;
  }
  const created = await createAlert(userId, { type, symbol, params, note, source: 'user' });
  return created.id;
}

/** Creates the entry, or updates the fields that were sent. Returns null when the per-user cap is hit. */
export async function upsertEntry(userId: string, input: ConvictionInput): Promise<ConvictionEntry | null> {
  const col = await collection();
  const existing = await col.findOne({ userId, symbol: input.symbol });
  if (!existing && (await col.countDocuments({ userId })) >= MAX_ENTRIES_PER_USER) return null;

  const tag = input.tag ?? existing?.tag ?? 'tracking';
  const next = {
    tag,
    waitFor: tag === 'wait' ? (input.waitFor !== undefined ? input.waitFor || null : (existing?.waitFor ?? null)) : null,
    targetPrice: input.targetPrice !== undefined ? input.targetPrice : (existing?.targetPrice ?? null),
    targetDirection: input.targetDirection ?? existing?.targetDirection ?? 'at_or_below',
    noteId: input.noteId !== undefined ? input.noteId : (existing?.noteId ?? null),
    maxPe: input.maxPe !== undefined ? input.maxPe : (existing?.maxPe ?? null),
  };
  const { symbol } = input;
  const alertId = await syncAlert(
    userId,
    symbol,
    existing?.alertId ?? null,
    next.targetPrice === null
      ? null
      : {
          type: 'price_threshold',
          params: targetAlertParams(next.targetPrice, next.targetDirection),
          note: targetAlertNote(symbol, next.targetDirection),
          changed: next.targetPrice !== existing?.targetPrice || next.targetDirection !== existing?.targetDirection,
        }
  );
  const valuationAlertId = await syncAlert(
    userId,
    symbol,
    existing?.valuationAlertId ?? null,
    next.maxPe === null
      ? null
      : { type: 'valuation_pe', params: { maxPe: next.maxPe }, note: valuationAlertNote(symbol), changed: next.maxPe !== existing?.maxPe }
  );

  const now = new Date();
  const doc = await col.findOneAndUpdate(
    { userId, symbol: input.symbol },
    { $set: { ...next, alertId, valuationAlertId, updatedAt: now }, $setOnInsert: { _id: new ObjectId(), createdAt: now } },
    { upsert: true, returnDocument: 'after' }
  );
  return doc ? toEntry(doc) : null;
}

export async function deleteEntry(userId: string, symbol: string): Promise<boolean> {
  const col = await collection();
  const doc = await col.findOneAndDelete({ userId, symbol: symbol.trim().toUpperCase() });
  if (!doc) return false;
  for (const id of [doc.alertId, doc.valuationAlertId]) if (id) await deleteAlert(userId, id);
  return true;
}
