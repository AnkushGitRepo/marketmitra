// System event log (ADR 0029) — a small, best-effort record of operational
// events: cron job runs today, more sources later if they earn it. Backs
// the "Logs" feed on /system. Deliberately not a general-purpose
// app log: writing here must never be able to break the caller (see
// `logEvent`'s catch-and-drop), and the collection self-prunes via a TTL
// index so it can't grow unbounded.

import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';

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
  _id: ObjectId;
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

/** One bounded line: messages can carry provider error text, which must not look like further log entries (#733). */
function cleanMessage(message: string): string {
  return message.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, MAX_MESSAGE_CHARS);
}

function boundMeta(meta: Record<string, unknown>): Record<string, unknown> {
  try {
    if (JSON.stringify(meta).length <= MAX_META_CHARS) return meta;
  } catch {
    // Not serialisable: fall through to the marker.
  }
  return { truncated: true, keys: Object.keys(meta).slice(0, 20) };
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
    const col = await collection();
    await col.insertOne({
      _id: new ObjectId(),
      ts: new Date(),
      ...input,
      message: cleanMessage(input.message),
      ...(input.meta ? { meta: boundMeta(input.meta) } : {}),
    });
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
