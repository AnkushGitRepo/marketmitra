// MongoDB store for the stock analysts (#128, ADR 0058): `stockAnalysts` (one per user and symbol), `analystJournal` and `analystUsage`.

import { pausedUsersExcluded } from '@/lib/account/lifecycleStore';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { heartbeatDueBefore, istDay, type Usage } from './caps';
import type { CriterionAction } from './criteria';
import { afterFailure, isAutoRetryable, MAX_AUTO_RETRIES } from './retry';
import type { AnalystRecord } from './engine';
import { emptyMemory } from './memory';
import { EMPTY_WATCH, type ActivityAction, type ActivityEntry, type AnalystMemory, type AnalystSource, type AnalystStatus, type Dossier, type CriterionMetric, type JournalEntry, type ThesisCriterion, type WatchState } from './types';

interface AnalystDoc {
  _id: ObjectId;
  userId: string;
  symbol: string;
  source: AnalystSource;
  status: AnalystStatus;
  statusNote: string | null;
  dossier: Dossier | null;
  watch: WatchState;
  lastCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** Absent on analysts written before thesis criteria existed. */
  criteria?: ThesisCriterion[] | null;
  /** Automatic retries after unexpected failures (#148). Absent on older records. */
  retryCount?: number;
  /** When the sweep last tried a check, whether or not it finished, so one that keeps failing cannot hold the front of the queue (#747). */
  attemptedAt?: Date | null;
  /** While in the future, one run holds this analyst (#748). */
  leaseUntil?: Date | null;
}

interface JournalDoc extends Omit<JournalEntry, 'id' | 'ts'> {
  _id: ObjectId;
  userId: string;
  ts: Date;
  /** The events this entry reports (#748). Absent on the initiation and thesis entries, and on older ones. */
  eventKeys?: string[];
}

interface UsageDoc {
  _id: ObjectId;
  userId: string;
  day: string;
  count: number;
}

interface MemoryDoc extends AnalystMemory {
  _id: ObjectId;
  userId: string;
  symbol: string;
  /** Counts writes, to detect a concurrent one. Absent on memory written before it (#748). */
  rev?: number | null;
}

interface ActivityDoc {
  _id: ObjectId;
  userId: string;
  symbol: string;
  ts: Date;
  action: ActivityAction;
  summary: string;
  callsUsed: number;
}

/** Activity rows expire by themselves: it is a recent-work log, not a record. */
export const ACTIVITY_TTL_SECONDS = 30 * 24 * 60 * 60;
export const MAX_ANALYSTS_PER_USER = 40;
const MAX_JOURNAL_RETURNED = 100;

const analysts = async () => (await getDb()).collection<AnalystDoc>('stockAnalysts');
const journal = async () => (await getDb()).collection<JournalDoc>('analystJournal');
const memoryCol = async () => (await getDb()).collection<MemoryDoc>('analystMemory');
const activityCol = async () => (await getDb()).collection<ActivityDoc>('analystActivity');
const usageCol = async () => (await getDb()).collection<UsageDoc>('analystUsage');
/** Stocks whose analyst the user removed, so the holdings backfill does not bring it back. */
const removalCol = async () => (await getDb()).collection<{ userId: string; symbol: string; removedAt: Date }>('analystRemovals');

export async function ensureAnalystIndexes(): Promise<void> {
  await (await analysts()).createIndexes([
    { key: { userId: 1, symbol: 1 }, name: 'user_symbol_unique', unique: true },
    { key: { status: 1, lastCheckedAt: 1 }, name: 'status_checked' },
    { key: { status: 1, attemptedAt: 1, lastCheckedAt: 1 }, name: 'status_attempted' },
  ]);
  await (await journal()).createIndexes([{ key: { userId: 1, symbol: 1, ts: -1 }, name: 'user_symbol_ts' }]);
  await (await memoryCol()).createIndexes([{ key: { userId: 1, symbol: 1 }, name: 'user_symbol_unique', unique: true }]);
  await (await activityCol()).createIndexes([
    { key: { userId: 1, ts: -1 }, name: 'user_ts' },
    { key: { userId: 1, symbol: 1, ts: -1 }, name: 'user_symbol_ts' },
    { key: { ts: 1 }, name: 'ts_ttl', expireAfterSeconds: ACTIVITY_TTL_SECONDS },
  ]);
  await (await usageCol()).createIndexes([{ key: { userId: 1, day: 1 }, name: 'user_day_unique', unique: true }]);
  await (await removalCol()).createIndexes([{ key: { userId: 1, symbol: 1 }, name: 'user_symbol_unique', unique: true }]);
}

const toRecord = (d: AnalystDoc): AnalystRecord => ({
  userId: d.userId,
  symbol: d.symbol,
  source: d.source,
  status: d.status,
  statusNote: d.statusNote,
  dossier: d.dossier,
  watch: d.watch,
  lastCheckedAt: d.lastCheckedAt,
  createdAt: d.createdAt,
  criteria: d.criteria ?? null,
  retryCount: d.retryCount ?? 0,
});

const toEntry = (d: JournalDoc): JournalEntry => ({
  id: d._id.toString(),
  symbol: d.symbol,
  ts: d.ts.toISOString(),
  kind: d.kind,
  title: d.title,
  body: d.body,
  impact: d.impact,
  alert: d.alert,
  sourceUrl: d.sourceUrl ?? null,
});

/** Lets a removed stock have an analyst again: the user deployed one, or added the holding anew. */
export async function forgetRemoval(userId: string, symbol: string): Promise<void> {
  await (await removalCol()).deleteOne({ userId, symbol: symbol.trim().toUpperCase() });
}

/**
 * Creates the analyst if there is none (a second call is a no-op). Null when the user is at the analyst limit, or when an automatic
 * ('holding') spawn meets a stock whose analyst the user removed.
 */
export async function spawnAnalyst(userId: string, symbolRaw: string, source: AnalystSource, now: Date = new Date()): Promise<AnalystRecord | null> {
  const symbol = symbolRaw.trim().toUpperCase();
  const col = await analysts();
  const existing = await col.findOne({ userId, symbol });
  if (existing) return toRecord(existing);
  if (source === 'watcher') await forgetRemoval(userId, symbol);
  else if (await (await removalCol()).findOne({ userId, symbol })) return null;
  if ((await col.countDocuments({ userId })) >= MAX_ANALYSTS_PER_USER) return null;
  const doc: AnalystDoc = {
    _id: new ObjectId(),
    userId,
    symbol,
    source,
    status: 'initializing',
    statusNote: null,
    dossier: null,
    watch: EMPTY_WATCH,
    lastCheckedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await col.insertOne(doc);
  } catch (err) {
    // Two requests at once: the unique index lets one in, and the other gets that one.
    const winner = (err as { code?: number }).code === 11000 ? await col.findOne({ userId, symbol }) : null;
    if (winner) return toRecord(winner);
    throw err;
  }
  return toRecord(doc);
}

export async function getAnalyst(userId: string, symbol: string): Promise<AnalystRecord | null> {
  const d = await (await analysts()).findOne({ userId, symbol: symbol.toUpperCase() });
  return d ? toRecord(d) : null;
}

export async function listAnalysts(userId: string): Promise<AnalystRecord[]> {
  const docs = await (await analysts()).find({ userId }).sort({ createdAt: 1 }).toArray();
  return docs.map(toRecord);
}

export async function setStatus(userId: string, symbol: string, status: AnalystStatus, note: string | null = null, now: Date = new Date()): Promise<boolean> {
  const res = await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase() }, { $set: { status, statusNote: note, updatedAt: now } });
  return res.modifiedCount > 0;
}

/** Records one unexpected failure: back in the queue while attempts remain, stalled once they are used up. Returns the new status. */
export async function markFailure(userId: string, symbol: string, now: Date = new Date()): Promise<AnalystStatus | null> {
  const record = await getAnalyst(userId, symbol);
  if (!record) return null;
  // One that already has a dossier is in service: a late error (say, writing the journal) must not take it out.
  if (record.dossier) return record.status;
  const next = afterFailure(record.retryCount);
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase() }, { $set: { status: next.status, statusNote: next.note, retryCount: next.retryCount, updatedAt: now } });
  return next.status;
}

/** Puts analysts stalled by an unexpected exception (including those the old sweep left behind) back in the queue. Returns how many. */
export async function requeueRetryable(onlyUserId?: string, now: Date = new Date()): Promise<number> {
  const col = await analysts();
  const stalled = await col.find({ status: 'error', dossier: null, ...(onlyUserId ? { userId: onlyUserId } : await pausedUsersExcluded()) }).toArray();
  let n = 0;
  for (const d of stalled) {
    const r = toRecord(d);
    if (!isAutoRetryable({ status: r.status, hasDossier: false, statusNote: r.statusNote, retryCount: r.retryCount })) continue;
    await col.updateOne({ _id: d._id }, { $set: { status: 'initializing', statusNote: `Retrying after a temporary error (attempt ${r.retryCount + 2} of ${MAX_AUTO_RETRIES}).`, retryCount: r.retryCount + 1, updatedAt: now } });
    n += 1;
  }
  return n;
}

/** "Retry all stalled": puts every one of the user's stalled analysts (no dossier, status error) back in the queue, so the sweep rebuilds them one at a time. Returns how many. */
export async function requeueStalled(userId: string, now: Date = new Date()): Promise<number> {
  const col = await analysts();
  const stalled = await col.find({ userId, status: 'error', dossier: null }).toArray();
  for (const d of stalled) await col.updateOne({ _id: d._id }, { $set: { status: 'initializing', statusNote: 'Re-queued to retry.', retryCount: 0, updatedAt: now } });
  return stalled.length;
}

export async function saveDossier(userId: string, symbol: string, dossier: Dossier, watch: WatchState, now: Date = new Date()): Promise<void> {
  const col = await analysts();
  const sym = symbol.toUpperCase();
  // A build the user started on a paused analyst, or paused while it ran, leaves it paused.
  const current = await col.findOne({ userId, symbol: sym });
  const status = current?.status === 'paused' ? 'paused' : 'active';
  await col.updateOne({ userId, symbol: sym }, { $set: { dossier, watch, status, statusNote: current?.status === 'paused' ? current.statusNote : null, retryCount: 0, lastCheckedAt: now, updatedAt: now } });
}

/** Puts a waiting analyst at the back of the dossier queue, so one that cannot be built yet (no key, cap reached, switched off) does not block the ones behind it. */
export async function deferAnalyst(userId: string, symbol: string, now: Date = new Date()): Promise<void> {
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase() }, { $set: { updatedAt: now } });
}

/** Longer than any route that runs an analyst may live (300 s), so a live run never loses its claim. */
export const LEASE_MS = 6 * 60_000;

/** Claims the analyst in one atomic update. The lease's end, to release it with, or null when another run holds it. */
export async function claimAnalyst(userId: string, symbol: string, now: Date): Promise<Date | null> {
  const until = new Date(now.getTime() + LEASE_MS);
  const res = await (await analysts()).updateOne(
    { userId, symbol: symbol.toUpperCase(), $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },
    { $set: { leaseUntil: until } }
  );
  return res.modifiedCount === 1 ? until : null;
}

export async function releaseAnalyst(userId: string, symbol: string, until: Date): Promise<void> {
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase(), leaseUntil: until }, { $set: { leaseUntil: null } });
}

/** Records that a check was tried, so one that never completes (no data, an error, switched off) moves behind the others. */
export async function markAttempt(userId: string, symbol: string, now: Date = new Date()): Promise<void> {
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase() }, { $set: { attemptedAt: now } });
}

export async function saveCheck(userId: string, symbol: string, watch: WatchState, lastCheckedAt: Date): Promise<void> {
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase() }, { $set: { watch, lastCheckedAt, updatedAt: lastCheckedAt } });
}

export async function saveCriteria(userId: string, symbol: string, criteria: ThesisCriterion[]): Promise<void> {
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase() }, { $set: { criteria, updatedAt: new Date() } });
}

/** Writes the first set of criteria, unless the analyst has one by now. */
export async function seedCriteria(userId: string, symbol: string, criteria: ThesisCriterion[]): Promise<void> {
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase(), criteria: null }, { $set: { criteria, updatedAt: new Date() } });
}

/** Sets only the breach flag of each named criterion, so a switch or removal the user made meanwhile stands. */
export async function saveBreaches(userId: string, symbol: string, flags: ReadonlyArray<Pick<ThesisCriterion, 'id' | 'breached'>>): Promise<void> {
  const set = Object.fromEntries(flags.map((f, i) => [`criteria.$[c${i}].breached`, f.breached]));
  const arrayFilters = flags.map((f, i) => ({ [`c${i}.id`]: f.id }));
  await (await analysts()).updateOne({ userId, symbol: symbol.toUpperCase() }, { $set: { ...set, updatedAt: new Date() } }, { arrayFilters });
}

/**
 * Switches one of the analyst's criteria on or off, or removes it, in one atomic update. Returns the new list, or null when the
 * analyst or criterion does not exist.
 */
export async function updateCriterion(userId: string, symbol: string, id: CriterionMetric, action: CriterionAction): Promise<ThesisCriterion[] | null> {
  const filter = { userId, symbol: symbol.toUpperCase(), 'criteria.id': id };
  const update = action === 'remove' ? { $pull: { criteria: { id } }, $set: { updatedAt: new Date() } } : { $set: { 'criteria.$.enabled': action === 'enable', updatedAt: new Date() } };
  const doc = await (await analysts()).findOneAndUpdate(filter, update, { returnDocument: 'after' });
  return doc ? (doc.criteria ?? []) : null;
}

export async function appendJournal(entry: Omit<JournalEntry, 'id'> & { userId: string; eventKeys?: string[] }): Promise<void> {
  const { ts, ...rest } = entry;
  await (await journal()).insertOne({ _id: new ObjectId(), ...rest, symbol: entry.symbol.toUpperCase(), ts: new Date(ts) });
}

/** Which of `keys` the analyst has already journaled. The lease on the analyst keeps two runs from asking at once. */
export async function journaledKeys(userId: string, symbol: string, keys: string[]): Promise<string[]> {
  const docs = await (await journal()).find({ userId, symbol: symbol.toUpperCase(), eventKeys: { $in: keys } }, { projection: { eventKeys: 1 } }).toArray();
  const found = new Set(docs.flatMap((d) => d.eventKeys ?? []));
  return keys.filter((k) => found.has(k));
}

export async function listJournal(userId: string, symbol: string, limit = MAX_JOURNAL_RETURNED): Promise<JournalEntry[]> {
  const docs = await (await journal()).find({ userId, symbol: symbol.toUpperCase() }).sort({ ts: -1 }).limit(Math.min(limit, MAX_JOURNAL_RETURNED)).toArray();
  return docs.map(toEntry);
}

/** The newest journal entry for each of the user's analysts, for the roster. One query, served by `user_symbol_ts`. */
export async function latestEntries(userId: string, symbols: readonly string[]): Promise<Record<string, JournalEntry>> {
  if (symbols.length === 0) return {};
  const rows = await (await journal())
    .aggregate<{ _id: string; doc: JournalDoc }>([{ $match: { userId, symbol: { $in: symbols.map((s) => s.toUpperCase()) } } }, { $sort: { symbol: 1, ts: -1 } }, { $group: { _id: '$symbol', doc: { $first: '$$ROOT' } } }])
    .toArray();
  return Object.fromEntries(rows.map((r) => [r._id, toEntry(r.doc)]));
}

/** How many events each analyst has logged (the initiation entry is not an event), for the roster. */
export async function countEvents(userId: string, symbols: readonly string[]): Promise<Record<string, number>> {
  if (symbols.length === 0) return {};
  const rows = await (await journal())
    .aggregate<{ _id: string; n: number }>([{ $match: { userId, symbol: { $in: symbols.map((s) => s.toUpperCase()) }, kind: { $ne: 'initiation' } } }, { $group: { _id: '$symbol', n: { $sum: 1 } } }])
    .toArray();
  return Object.fromEntries(rows.map((r) => [r._id, r.n]));
}

/** Every journal entry the user's analysts logged since `since`, newest first, for the morning dispatch. */
export async function recentEntries(userId: string, since: Date, limit = 400): Promise<JournalEntry[]> {
  const docs = await (await journal()).find({ userId, ts: { $gte: since } }).sort({ ts: -1 }).limit(limit).toArray();
  return docs.map(toEntry);
}

/** Users with at least one vigilant analyst. */
export async function listUsersWithActiveAnalysts(onlyUserId?: string): Promise<string[]> {
  return (await analysts()).distinct('userId', { status: 'active', ...(onlyUserId ? { userId: onlyUserId } : await pausedUsersExcluded()) });
}

export async function getUsage(userId: string, now: Date = new Date()): Promise<Usage> {
  const day = istDay(now);
  const d = await (await usageCol()).findOne({ userId, day });
  return { day, count: d?.count ?? 0 };
}

/**
 * Counts one AI call BEFORE it is made, so a call that throws is still counted and parallel runs cannot pass the cap together.
 * False, with nothing counted, when the day's cap is used up.
 */
export async function reserveCall(userId: string, cap: number, now: Date = new Date()): Promise<boolean> {
  const day = istDay(now);
  // One atomic increment: parallel calls cannot lose a count, and two first calls of the day cannot collide on the unique index.
  const d = await (await usageCol()).findOneAndUpdate({ userId, day }, { $inc: { count: 1 }, $setOnInsert: { _id: new ObjectId() } }, { upsert: true, returnDocument: 'after' });
  if ((d?.count ?? 1) <= cap) return true;
  await releaseCall(userId, now);
  return false;
}

/** Gives back a reserved call that was never made. */
export async function releaseCall(userId: string, now: Date = new Date()): Promise<void> {
  await (await usageCol()).updateOne({ userId, day: istDay(now) }, { $inc: { count: -1 } });
}

/** Analysts waiting for their first memo, longest-waiting first; one that was passed over goes to the back (deferAnalyst). */
export async function listInitializing(limit: number, onlyUserId?: string): Promise<AnalystRecord[]> {
  const docs = await (await analysts()).find({ status: 'initializing', ...(onlyUserId ? { userId: onlyUserId } : await pausedUsersExcluded()) }).sort({ updatedAt: 1 }).limit(limit).toArray();
  return docs.map(toRecord);
}

/** The filter for active analysts whose end-of-day check is due, or null before the day's checks open. */
async function dueFilter(now: Date, onlyUserId?: string) {
  const before = heartbeatDueBefore(now);
  if (!before) return null;
  return { status: 'active' as const, ...(onlyUserId ? { userId: onlyUserId } : await pausedUsersExcluded()), $or: [{ lastCheckedAt: null }, { lastCheckedAt: { $lt: before } }] };
}

/** Active analysts whose end-of-day check is due, least recently tried first. */
export async function listDueForHeartbeat(now: Date, limit: number, onlyUserId?: string): Promise<AnalystRecord[]> {
  const filter = await dueFilter(now, onlyUserId);
  if (!filter) return [];
  const docs = await (await analysts()).find(filter).sort({ attemptedAt: 1, lastCheckedAt: 1 }).limit(limit).toArray();
  return docs.map(toRecord);
}

/** How many checks are still due, so a sweep can report what it left. */
export async function countDueForHeartbeat(now: Date, onlyUserId?: string): Promise<number> {
  const filter = await dueFilter(now, onlyUserId);
  return filter ? (await analysts()).countDocuments(filter) : 0;
}

export async function deleteAnalyst(userId: string, symbol: string): Promise<boolean> {
  const s = symbol.toUpperCase();
  const res = await (await analysts()).deleteOne({ userId, symbol: s });
  if (res.deletedCount) await (await removalCol()).updateOne({ userId, symbol: s }, { $set: { removedAt: new Date() } }, { upsert: true });
  await (await journal()).deleteMany({ userId, symbol: s });
  await (await memoryCol()).deleteMany({ userId, symbol: s });
  await (await activityCol()).deleteMany({ userId, symbol: s });
  return (res.deletedCount ?? 0) > 0;
}

type Pair = { userId: string; symbol: string };
const pairKey = (p: Pair): string => `${p.userId} ${p.symbol}`;

/**
 * Held stocks that should get an analyst and have none (#750): not one the user removed, not a paused account, and only as many per user
 * as fit under the limit. Read once per sweep, so holdings that already have one cost nothing more.
 */
export async function listMissingHoldingAnalysts(onlyUserId?: string): Promise<Pair[]> {
  const projection = { projection: { userId: 1, symbol: 1 } };
  const scope = onlyUserId ? { userId: onlyUserId } : await pausedUsersExcluded();
  const held = await (await getDb()).collection<Pair>('holdings').find(scope, projection).toArray();
  if (held.length === 0) return [];
  const users = { userId: { $in: [...new Set(held.map((h) => h.userId))] } };
  const [existing, removed] = await Promise.all([(await analysts()).find(users, projection).toArray(), (await removalCol()).find(users, projection).toArray()]);
  const taken = new Set([...existing, ...removed].map(pairKey));
  const count = new Map<string, number>();
  for (const a of existing) count.set(a.userId, (count.get(a.userId) ?? 0) + 1);
  const missing: Pair[] = [];
  for (const h of held) {
    const pair = { userId: h.userId, symbol: String(h.symbol).toUpperCase() };
    const used = count.get(pair.userId) ?? 0;
    if (taken.has(pairKey(pair)) || used >= MAX_ANALYSTS_PER_USER) continue;
    taken.add(pairKey(pair));
    count.set(pair.userId, used + 1);
    missing.push(pair);
  }
  return missing;
}

const toMemory = (d: MemoryDoc): AnalystMemory => ({ facts: d.facts ?? [], openQuestions: d.openQuestions ?? [], deltas: d.deltas ?? [], updatedAt: d.updatedAt ?? null });

/** What the analyst remembers about the stock; an empty memory when it has none yet. */
export async function getMemory(userId: string, symbol: string): Promise<AnalystMemory> {
  const d = await (await memoryCol()).findOne({ userId, symbol: symbol.toUpperCase() });
  return d ? toMemory(d) : emptyMemory();
}

const MEMORY_WRITE_ATTEMPTS = 3;

/**
 * Applies `change` to the memory and writes the result only if nobody else wrote in between, trying again on a fresh read when they did,
 * so a user's edit and a running check keep each other's work. `change` must be pure and return its input when there is nothing to do.
 */
export async function updateMemory(userId: string, symbol: string, change: (memory: AnalystMemory) => AnalystMemory): Promise<{ before: AnalystMemory; after: AnalystMemory }> {
  const col = await memoryCol();
  const sym = symbol.toUpperCase();
  for (let attempt = 0; attempt < MEMORY_WRITE_ATTEMPTS; attempt++) {
    const doc = await col.findOne({ userId, symbol: sym });
    const before = doc ? toMemory(doc) : emptyMemory();
    const after = change(before);
    if (after === before) return { before, after };
    if (!doc) {
      const res = await col.updateOne({ userId, symbol: sym }, { $setOnInsert: { _id: new ObjectId(), userId, symbol: sym, ...after, rev: 1 } }, { upsert: true });
      if (res.upsertedCount > 0) return { before, after };
    } else {
      // `updatedAt` is not bumped by removals, so writes are told apart by a counter. A null filter matches memory written before it.
      const res = await col.updateOne({ userId, symbol: sym, rev: doc.rev ?? null }, { $set: { ...after, rev: (doc.rev ?? 0) + 1 } });
      if (res.matchedCount > 0) return { before, after };
    }
  }
  throw new Error(`Analyst memory for ${sym} kept changing; the change was not saved.`);
}

/** Memory for several analysts at once, for the desk's morning memo. */
export async function getMemories(userId: string, symbols: readonly string[]): Promise<Record<string, AnalystMemory>> {
  if (symbols.length === 0) return {};
  const docs = await (await memoryCol()).find({ userId, symbol: { $in: symbols.map((s) => s.toUpperCase()) } }).toArray();
  return Object.fromEntries(docs.map((d) => [d.symbol, toMemory(d)]));
}

export async function appendActivity(entry: Omit<ActivityEntry, 'id'> & { userId: string }): Promise<void> {
  const { ts, ...rest } = entry;
  await (await activityCol()).insertOne({ _id: new ObjectId(), ...rest, symbol: entry.symbol.toUpperCase(), ts: new Date(ts) });
}

const toActivity = (d: ActivityDoc): ActivityEntry => ({ id: d._id.toString(), symbol: d.symbol, ts: d.ts.toISOString(), action: d.action, summary: d.summary, callsUsed: d.callsUsed });

/** What the user's analysts did since `since`, newest first. */
export async function recentActivity(userId: string, since: Date, limit = 100): Promise<ActivityEntry[]> {
  const docs = await (await activityCol()).find({ userId, ts: { $gte: since } }).sort({ ts: -1 }).limit(limit).toArray();
  return docs.map(toActivity);
}
