// Conviction entries (#411): one per (user, symbol). A target price and a P/E level each keep a single alert in step;
// clearing the level or deleting the entry removes that alert.

import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { createAlert, deleteAlert, updateAlert } from '@/lib/alerts/store';
import type { AlertParams, AlertType } from '@/lib/alerts/types';
import type { ConvictionEntry } from './board';
import { MAX_ENTRIES_PER_USER, type ConvictionInput, type ConvictionTag, type EntryKind, type TargetDirection } from './schema';
import { ipoAlertNote } from './ipoEntry';
import type { IpoTrigger } from '@/lib/alerts/types';
import { targetAlertNote, targetAlertParams, valuationAlertNote, navAlertNote } from './targetAlert';

interface EntryDoc {
  _id: ObjectId;
  userId: string;
  /** Both absent on stock entries saved before funds could be added. */
  kind?: EntryKind | null;
  name?: string | null;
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
    kind: doc.kind ?? 'stock',
    name: doc.name ?? null,
    symbol: doc.symbol,
    tag: doc.tag,
    waitFor: doc.waitFor,
    targetPrice: doc.targetPrice,
    targetDirection: doc.targetDirection,
    noteId: doc.noteId,
    maxPe: doc.maxPe ?? null,
  };
}

let indexPromise: Promise<unknown> | undefined;

async function collection() {
  const db = await getDb();
  const col = db.collection<EntryDoc>('convictionEntries');
  indexPromise ??= col.createIndexes([{ key: { userId: 1, createdAt: 1 }, name: 'user_created' }]).catch(() => {
    indexPromise = undefined;
  });
  await indexPromise;
  return col;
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
async function syncAlert(userId: string, symbol: string | null, alertId: string | null, wanted: WantedAlert | null): Promise<string | null> {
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

/** Matches one entry. A stock also matches entries saved before `kind` existed. */
function entryFilter(userId: string, symbol: string, kind: EntryKind) {
  const stockKinds: (EntryKind | null)[] = [null, 'stock'];
  return { userId, symbol, kind: kind === 'stock' ? { $in: stockKinds } : kind };
}

/** Creates the entry, or updates the fields that were sent. Returns null when the per-user cap is hit. */
/** `name` is the fund's or IPO's name, looked up by the caller; `ipoTrigger` is the IPO alert to keep (null: none). */
export async function upsertEntry(
  userId: string,
  input: ConvictionInput & { name?: string; ipoTrigger?: IpoTrigger | null }
): Promise<ConvictionEntry | null> {
  const col = await collection();
  const kind = input.kind ?? 'stock';
  const filter = entryFilter(userId, input.symbol, kind);
  const existing = await col.findOne(filter);
  if (!existing && (await col.countDocuments({ userId })) >= MAX_ENTRIES_PER_USER) return null;

  const tag = input.tag ?? existing?.tag ?? 'tracking';
  const name = input.name ?? existing?.name ?? null;
  const next = {
    kind,
    name,
    tag,
    waitFor: tag === 'wait' ? (input.waitFor !== undefined ? input.waitFor || null : (existing?.waitFor ?? null)) : null,
    targetPrice: input.targetPrice !== undefined ? input.targetPrice : (existing?.targetPrice ?? null),
    targetDirection: input.targetDirection ?? existing?.targetDirection ?? 'at_or_below',
    noteId: input.noteId !== undefined ? input.noteId : (existing?.noteId ?? null),
    maxPe: input.maxPe !== undefined ? input.maxPe : (existing?.maxPe ?? null),
  };
  const { symbol } = input;
  const changed = next.targetPrice !== existing?.targetPrice || next.targetDirection !== existing?.targetDirection;
  const level = next.targetPrice === null ? null : targetAlertParams(next.targetPrice, next.targetDirection);
  const target: WantedAlert | null =
    level === null
      ? null
      : kind === 'fund'
        ? {
            type: 'nav_threshold',
            params: { schemeCode: Number(symbol), fundName: name ?? symbol, ...level },
            note: navAlertNote(name ?? symbol, next.targetDirection),
            changed,
          }
        : { type: 'price_threshold', params: level, note: targetAlertNote(symbol, next.targetDirection), changed };
  // An IPO's alert is made once and kept: a later save never re-arms it, so a fired one stays fired.
  const ipoWanted: WantedAlert | null =
    kind === 'ipo' && input.ipoTrigger
      ? {
          type: 'ipo',
          params: { ipoSlug: symbol, trigger: input.ipoTrigger },
          note: ipoAlertNote(name ?? symbol, input.ipoTrigger),
          changed: false,
        }
      : null;
  const alertSymbol = kind === 'stock' ? symbol : null;
  // `ipoTrigger` left out means the IPO could not be looked up: keep whatever alert there is.
  const alertId =
    kind === 'ipo' && input.ipoTrigger === undefined
      ? (existing?.alertId ?? null)
      : await syncAlert(userId, alertSymbol, existing?.alertId ?? null, kind === 'ipo' ? ipoWanted : target);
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
    filter,
    { $set: { ...next, alertId, valuationAlertId, updatedAt: now }, $setOnInsert: { _id: new ObjectId(), createdAt: now } },
    { upsert: true, returnDocument: 'after' }
  );
  return doc ? toEntry(doc) : null;
}

export async function deleteEntry(userId: string, symbol: string, kind: EntryKind = 'stock'): Promise<boolean> {
  const col = await collection();
  const clean = kind === 'ipo' ? symbol.trim().toLowerCase() : symbol.trim().toUpperCase();
  const doc = await col.findOneAndDelete(entryFilter(userId, clean, kind));
  if (!doc) return false;
  for (const id of [doc.alertId, doc.valuationAlertId]) if (id) await deleteAlert(userId, id);
  return true;
}
