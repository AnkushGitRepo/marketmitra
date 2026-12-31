// System event log (ADR 0029) — a small, best-effort record of operational
// events: cron job runs today, more sources later if they earn it. Backs
// the "Logs" feed on /system. Deliberately not a general-purpose
// app log: writing here must never be able to break the caller (see
// `logEvent`'s catch-and-drop), and the collection self-prunes via a TTL
// index so it can't grow unbounded.

import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { withTimeout } from './timeout';

export type EventLevel = 'info' | 'warn' | 'error';

export interface SystemEvent {
  id: string;
  ts: Date;
  level: EventLevel;
  /** e.g. 'cron:evaluate-alerts' */
  source: string;
  message: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

interface SystemEventDoc {
  /** A string for an entry that counts its own repeats (`logRepeatedEvent`). */
  _id: ObjectId | string;
  ts: Date;
  level: EventLevel;
  source: string;
  message: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export const RETENTION_DAYS = 30;
const MAX_MESSAGE_CHARS = 1000;
const MAX_META_CHARS = 4000;
const MAX_META_ITEMS = 5;
const MAX_META_STRING_CHARS = 200;
const MAX_META_DEPTH = 4;
/** An awaited run record must not hold a cron past its function limit. */
const WRITE_TIMEOUT_MS = 5000;

/** One bounded line: messages can carry provider error text, which must not look like further log entries (#733). */
function cleanMessage(message: string): string {
  return message.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, MAX_MESSAGE_CHARS);
}

function fits(value: unknown): boolean {
  try {
    return JSON.stringify(value).length <= MAX_META_CHARS;
  } catch {
    return false;
  }
}

/** A copy with long strings and lists cut short; a cut list leaves `<key>Count` beside it. The depth limit also ends cycles. */
function trimValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return value.slice(0, MAX_META_STRING_CHARS);
  const isList = Array.isArray(value);
  if (!isList && (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)) return value;
  if (depth >= MAX_META_DEPTH) return '[trimmed]';
  if (isList) return value.slice(0, MAX_META_ITEMS).map((item) => trimValue(item, depth + 1));
  return trimRecord(value as Record<string, unknown>, depth + 1);
}

function trimRecord(record: Record<string, unknown>, depth: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).flatMap(([key, value]) => {
      const entry: [string, unknown] = [key, trimValue(value, depth)];
      return Array.isArray(value) && value.length > MAX_META_ITEMS ? [entry, [`${key}Count`, value.length]] : [entry];
    })
  );
}

/** Keeps as much of an oversized meta as fits, the counts first: a run record must not lose its figures to a long error list. */
function boundMeta(meta: Record<string, unknown>): Record<string, unknown> {
  if (fits(meta)) return meta;
  const trimmed = { ...trimRecord(meta, 0), truncated: true };
  if (fits(trimmed)) return trimmed;
  const scalars = {
    ...Object.fromEntries(Object.entries(trimmed).filter(([, v]) => typeof v === 'number' || typeof v === 'boolean')),
    truncated: true,
  };
  return fits(scalars) ? scalars : { truncated: true };
}

function toEvent(doc: SystemEventDoc): SystemEvent {
  return {
    id: doc._id.toString(),
    ts: doc.ts,
    level: doc.level,
    source: doc.source,
    message: doc.message,
    durationMs: doc.durationMs,
    meta: doc.meta,
  };
}

let indexesReady: Promise<void> | null = null;

/** Creates the indexes once per process; a failed attempt is retried on the next call. */
function ensureIndexesOnce(): Promise<void> {
  if (!indexesReady) {
    indexesReady = ensureEventLogIndexes().catch((err: unknown) => {
      indexesReady = null;
      console.error('[eventLog] could not create the indexes', err instanceof Error ? err.message : 'unknown error');
    });
  }
  return indexesReady;
}

async function collection() {
  const db = await getDb();
  await ensureIndexesOnce();
  return db.collection<SystemEventDoc>('systemEvents');
}

export async function ensureEventLogIndexes(): Promise<void> {
  const col = (await getDb()).collection<SystemEventDoc>('systemEvents');
  await col.createIndexes([
    { key: { ts: -1 }, name: 'ts_desc' },
    { key: { source: 1, ts: -1 }, name: 'source_ts' },
    { key: { ts: 1 }, name: 'ttl', expireAfterSeconds: RETENTION_DAYS * 86400 },
  ]);
}

export interface LogEventInput {
  level: EventLevel;
  source: string;
  message: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

/** Best-effort: a logging failure must never break the caller (a cron run,
 * an API route). Swallows and drops rather than throwing. */
export async function logEvent(input: LogEventInput): Promise<void> {
  try {
    const doc = {
      _id: new ObjectId(),
      ts: new Date(),
      ...input,
      message: cleanMessage(input.message),
      ...(input.meta ? { meta: boundMeta(input.meta) } : {}),
    };
    await withTimeout(
      collection().then((col) => col.insertOne(doc)),
      WRITE_TIMEOUT_MS
    );
  } catch (err) {
    console.error(`[eventLog] lost an event from ${input.source}`, err instanceof Error ? err.message : 'unknown error');
  }
}

export interface RepeatedEventInput extends LogEventInput {
  /** What makes two events the same one. */
  key: string;
  /** New entries allowed for this source in one clock hour, so varied input cannot fill the collection. */
  maxPerHour: number;
}

const HOUR_MS = 3_600_000;

async function upsertRepeated({ key, maxPerHour, level, source, message, meta = {} }: RepeatedEventInput): Promise<void> {
  const col = await collection();
  const now = new Date();
  const hourStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
  // The id is shared by every instance, which is what makes this hold on serverless.
  const _id = `${source}:${key}:${hourStart.getTime()}`;
  const repeat = { $inc: { 'meta.count': 1 }, $set: { 'meta.lastSeenAt': now } };
  if ((await col.updateOne({ _id }, repeat)).matchedCount > 0) return;
  if ((await col.countDocuments({ source, ts: { $gte: hourStart } }, { limit: maxPerHour })) >= maxPerHour) return;
  const fields = Object.fromEntries(Object.entries(boundMeta(meta)).map(([k, v]) => [`meta.${k}`, v]));
  await col.updateOne(
    { _id },
    { ...repeat, $setOnInsert: { ts: now, level, source, message: cleanMessage(message), ...fields } },
    { upsert: true }
  );
}

/** Like `logEvent`, but one entry per key and hour, counting repeats in `meta.count`. Never throws. */
export async function logRepeatedEvent(input: RepeatedEventInput): Promise<void> {
  try {
    await withTimeout(upsertRepeated(input), WRITE_TIMEOUT_MS);
  } catch (err) {
    console.error(`[eventLog] lost an event from ${input.source}`, err instanceof Error ? err.message : 'unknown error');
  }
}

export interface ListEventsOptions {
  level?: EventLevel;
  source?: string;
  limit?: number;
  /** cursor pagination: events strictly before this timestamp */
  before?: Date;
}

export async function listEvents(opts: ListEventsOptions = {}): Promise<SystemEvent[]> {
  const col = await collection();
  const filter: Record<string, unknown> = {};
  if (opts.level) filter.level = opts.level;
  if (opts.source) filter.source = opts.source;
  if (opts.before) filter.ts = { $lt: opts.before };
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const docs = await col.find(filter).sort({ ts: -1 }).limit(limit).toArray();
  return docs.map(toEvent);
}

/** The most recent event for each of `sources`, in the order given. `null`
 * where a source has never logged anything yet. One query per source —
 * fine at this scale (a handful of cron sources), and keeps the result
 * trivially in the caller's requested order. */
export async function latestEventPerSource(sources: string[]): Promise<Record<string, SystemEvent | null>> {
  const col = await collection();
  const out: Record<string, SystemEvent | null> = {};
  for (const source of sources) {
    const doc = await col.find({ source }).sort({ ts: -1 }).limit(1).toArray();
    out[source] = doc[0] ? toEvent(doc[0]) : null;
  }
  return out;
}

/** Recent events across `sources` since `since`, used for public 30-day job health summaries. */
export async function listEventsForSourcesSince(
  sources: string[],
  since: Date
): Promise<SystemEvent[]> {
  if (sources.length === 0) return [];
  const col = await collection();
  // Query each source individually with a projection excluding `message`/`meta` so
  // high-frequency crons cannot crowd out daily crons or ship raw error strings (#312).
  const perSource = await Promise.all(
    sources.map((source) =>
      col
        .find({ source, ts: { $gte: since } }, { projection: { message: 0, meta: 0 } })
        .sort({ ts: -1 })
        .limit(2000)
        .toArray()
    )
  );
  return perSource
    .flat()
    .map((doc) => toEvent({ ...doc, message: doc.message ?? '' }));
}
