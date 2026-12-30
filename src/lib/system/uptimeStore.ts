// Bounded 30-day daily component health snapshot store (`systemUptimeDays`).
// Recording is best-effort; a failed read throws so the caller can say the history is unavailable. Neither breaks /status or /api/status.
// Never stores raw driver or network error details (#312).

import { getDb } from '@/lib/mongodb';
import { RETENTION_DAYS } from './eventLog';
import {
  dayStatusFromComponent,
  safePublicComponentNote,
  utcDayKey,
  utcHalfHourSlot,
  utcTimeLabel,
  type DailyComponentSnapshot,
  type DayStatus,
  type IncidentUpdate,
  type MinimalComponentHealth,
} from './uptime';
import type { StatusHistoryWriter } from './sharedData';

interface SystemUptimeDayDoc {
  readonly day: string;
  readonly componentId: string;
  readonly worstRank: 1 | 2 | 3;
  readonly checksCount: number;
  readonly okCount?: number;
  readonly degradedCount?: number;
  readonly downCount?: number;
  readonly issueCount: number;
  readonly slotRanks?: Readonly<Record<string, 1 | 2 | 3>>;
  readonly updates?: readonly IncidentUpdate[];
  readonly updatedAt: Date;
  /** Set on days the public site wrote, so a local install on the same database stays out (#895). */
  readonly writtenBy?: 'hosted';
}

const COLLECTION = 'systemUptimeDays';
let indexesReady: Promise<void> | null = null;

async function collection() {
  const db = await getDb();
  return db.collection<SystemUptimeDayDoc>(COLLECTION);
}

function ensureUptimeIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      const col = await collection();
      await col.createIndexes([
        { key: { day: 1, componentId: 1 }, name: 'day_component', unique: true },
        { key: { updatedAt: 1 }, name: 'ttl', expireAfterSeconds: RETENTION_DAYS * 86400 },
      ]);
    })().catch((err) => {
      indexesReady = null;
      throw err;
    });
  }
  return indexesReady;
}

function rankToStatus(rank: number): DailyComponentSnapshot['worstStatus'] {
  if (rank >= 3) return 'down';
  if (rank === 2) return 'degraded';
  return 'up';
}

function rankForDayStatus(status: 'up' | 'degraded' | 'down'): 1 | 2 | 3 {
  if (status === 'down') return 3;
  if (status === 'degraded') return 2;
  return 1;
}

/** An `own` writer records nothing in a database the hosted site records in (#895). Throws when that cannot be read. */
export async function mayRecordStatus(writer: StatusHistoryWriter): Promise<boolean> {
  if (writer !== 'own') return writer === 'hosted';
  const col = await collection();
  return !(await col.findOne({ writtenBy: 'hosted' }, { projection: { _id: 1 } }));
}

/**
 * Atomically records sanitized daily check counts and worst status per configured component.
 * Skips `not_configured` components and swallows DB errors so health checks never fail.
 * An `own` writer records nothing into a history the hosted site writes to (#895).
 * Returns `true` when today's snapshot was persisted, `false` otherwise.
 */
export async function recordComponentSnapshots(
  components: readonly MinimalComponentHealth[],
  now: Date = new Date(),
  writer: Exclude<StatusHistoryWriter, 'none'> = 'own'
): Promise<boolean> {
  try {
    await ensureUptimeIndexes();
    const col = await collection();
    if (!(await mayRecordStatus(writer))) return false;
    const day = utcDayKey(now);
    const slot = utcHalfHourSlot(now);
    const time = utcTimeLabel(now);

    const ops = components.flatMap((c) => {
      const status = dayStatusFromComponent(c.status);
      if (status === 'none') return [];
      const rank = rankForDayStatus(status);
      const note = safePublicComponentNote(c);
      const updateEntry: IncidentUpdate | null =
        status === 'up'
          ? null
          : {
              time,
              label: status === 'down' ? 'Outage' : 'Degraded',
              ...(note ? { note } : {}),
            };

      const updateDoc: Record<string, unknown> = {
        $max: { worstRank: rank, [`slotRanks.${slot}`]: rank },
        $inc: {
          checksCount: 1,
          okCount: rank === 1 ? 1 : 0,
          degradedCount: rank === 2 ? 1 : 0,
          downCount: rank === 3 ? 1 : 0,
          issueCount: rank > 1 ? 1 : 0,
        },
        $set: { updatedAt: now, ...(writer === 'hosted' ? { writtenBy: writer } : {}) },
      };
      if (updateEntry) {
        updateDoc.$push = { updates: { $each: [updateEntry], $slice: -6 } };
      }

      return [col.updateOne({ day, componentId: c.id }, updateDoc, { upsert: true })];
    });

    if (ops.length === 0) return false;
    await Promise.all(ops);
    return true;
  } catch (err) {
    console.error('[uptimeStore] could not record the snapshot', err instanceof Error ? err.message : 'unknown error');
    return false;
  }
}

/** Reads persisted daily component snapshots from `sinceDay` (`YYYY-MM-DD`) onward. Throws when they cannot be read: that is not the same as none (#733). */
export async function listComponentSnapshotsSince(
  sinceDay: string
): Promise<DailyComponentSnapshot[]> {
  const col = await collection();
  const docs = await col
    .find({ day: { $gte: sinceDay } })
    .sort({ day: 1 })
    .limit(300)
    .toArray();

  return docs.map((d) => {
    const slotStatuses: Record<number, Exclude<DayStatus, 'none'>> = {};
    if (d.slotRanks) {
      for (const [key, rank] of Object.entries(d.slotRanks)) {
        const idx = Number(key);
        if (Number.isInteger(idx) && idx >= 0 && idx < 48) {
          slotStatuses[idx] = rankToStatus(rank);
        }
      }
    }
    return {
      day: d.day,
      componentId: d.componentId,
      worstStatus: rankToStatus(d.worstRank),
      checksCount: d.checksCount,
      ...(typeof d.okCount === 'number' ? { okCount: d.okCount } : {}),
      ...(typeof d.degradedCount === 'number' ? { degradedCount: d.degradedCount } : {}),
      ...(typeof d.downCount === 'number' ? { downCount: d.downCount } : {}),
      issueCount: d.issueCount,
      ...(Object.keys(slotStatuses).length > 0 ? { slotStatuses } : {}),
      updates: d.updates ?? [],
    };
  });
}
