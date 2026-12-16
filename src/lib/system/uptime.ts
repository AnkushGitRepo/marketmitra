// Pure 30-day uptime aggregation, magnification physics, and sanitization helpers for /status.
// Zero DB or Node imports so both Server Components, API routes, and Client Components share it cleanly.

export type DayStatus = 'up' | 'degraded' | 'down' | 'none';

export interface IncidentUpdate {
  /** HH:MM UTC timestamp for the recorded check or job run. */
  readonly time: string;
  readonly label: string;
  readonly note?: string;
}

export interface DayCheckSummary {
  readonly checksCount: number;
  readonly okCount: number;
  readonly degradedCount: number;
  readonly downCount: number;
  /** Optional 48 half-hour UTC slot statuses (0..47) recorded for this UTC day. */
  readonly slots?: Readonly<Record<number, Exclude<DayStatus, 'none'>>>;
}

export interface DayIncident {
  readonly title: string;
  readonly status: Exclude<DayStatus, 'up' | 'none'>;
  readonly minutes?: number;
  readonly updates: readonly IncidentUpdate[];
}

export interface UptimeService {
  readonly id: string;
  readonly name: string;
  /** Recorded statuses keyed by 0-based index (0 = oldest, count - 1 = latest). */
  readonly days?: Readonly<Record<number, DayStatus>>;
  /** Per-day or per-slot execution counts and half-hourly slot statuses. */
  readonly dayStats?: Readonly<Record<number, DayCheckSummary>>;
  /** Incidents keyed by 0-based index. */
  readonly incidents?: Readonly<Record<number, DayIncident>>;
  /** Optional fallback offset of unmonitored leading days when `days` map is omitted. */
  readonly missing?: number;
}

export interface UptimeWindow {
  readonly slots: number;
  readonly endSlotMs: number;
  readonly components: readonly UptimeService[];
  readonly crons: readonly UptimeService[];
}

export interface UptimeHistory {
  readonly days: number;
  readonly endDate: string;
  readonly components: readonly UptimeService[];
  readonly crons: readonly UptimeService[];
  /** Trailing 24h (48 x 30-minute real probe slots). */
  readonly recent24h?: UptimeWindow;
}

export interface DailyComponentSnapshot {
  readonly day: string;
  readonly componentId: string;
  readonly worstStatus: Exclude<DayStatus, 'none'>;
  readonly checksCount: number;
  readonly okCount?: number;
  readonly degradedCount?: number;
  readonly downCount?: number;
  readonly issueCount: number;
  /** Worst status per UTC half-hour slot index (0..47). */
  readonly slotStatuses?: Readonly<Record<number, Exclude<DayStatus, 'none'>>>;
  readonly updates: readonly IncidentUpdate[];
}

export interface MinimalSystemEvent {
  readonly id: string;
  readonly ts: Date | string;
  readonly level: 'info' | 'warn' | 'error';
  readonly source: string;
  readonly message?: string;
  readonly durationMs?: number;
}

export interface MinimalComponentHealth {
  readonly id: string;
  readonly label: string;
  readonly status: 'operational' | 'degraded' | 'down' | 'not_configured';
  readonly detail?: string;
  readonly latencyMs?: number;
}

export const UPTIME_HISTORY_DAYS = 30;
export const DAY_MS = 86_400_000;
export const HALF_HOUR_MS = 1_800_000;
export const HALF_HOUR_SLOTS_PER_DAY = 48;
export const MAGNIFY = 5;
export const SPREAD = 2.4;
export const EASE = 18;

const RANK: Record<DayStatus, number> = {
  none: 0,
  up: 1,
  degraded: 2,
  down: 3,
};

export function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Returns YYYY-MM-DD in UTC for a Date. */
export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Returns 0..47 for the UTC 30-minute window containing `date`. */
export function utcHalfHourSlot(date: Date): number {
  return date.getUTCHours() * 2 + (date.getUTCMinutes() >= 30 ? 1 : 0);
}

/** Formats a UTC millisecond epoch as e.g. "Tue, Dec 8 · 17:00–17:30 UTC". */
export function formatUtcSlotWindow(slotStartMs: number): string {
  const start = new Date(slotStartMs);
  const end = new Date(slotStartMs + HALF_HOUR_MS);
  const startHm = start.toISOString().slice(11, 16);
  const endHm = end.toISOString().slice(11, 16);
  return `${formatUtcDay(slotStartMs)} · ${startHm}–${endHm} UTC`;
}

/** Formats HH:MM UTC for incident update rows. */
export function utcTimeLabel(date: Date): string {
  return `${date.toISOString().slice(11, 16)} UTC`;
}

/** Formats a UTC millisecond epoch as e.g. "Tue, Dec 8". */
export function formatUtcDay(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Maps a YYYY-MM-DD day key into [0, days - 1] relative to `endDate`, or null if out of window. */
export function dayIndexForDate(day: string, endDate: string, days: number): number | null {
  const targetMs = Date.parse(`${day}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(targetMs) || !Number.isFinite(endMs)) return null;
  const diffDays = Math.round((endMs - targetMs) / DAY_MS);
  const index = days - 1 - diffDays;
  return index >= 0 && index < days ? index : null;
}

/** Resolves a service's status on day index `day`. */
export function statusOf(service: UptimeService, day: number): DayStatus {
  const incident = service.incidents?.[day];
  if (service.days !== undefined) {
    return incident?.status ?? service.days[day] ?? 'none';
  }
  if (day < (service.missing ?? 0)) return 'none';
  return incident?.status ?? 'up';
}

/**
 * Honest uptime percentage over actually monitored buckets (`status !== 'none'`).
 * When `dayStats` records probe/job counts inside a day, weights each monitored day
 * by `(okCount + 0.5 * degradedCount) / checksCount` so a single 30-minute hiccup out
 * of 48 checks reduces that day proportionally (`97.92%`) instead of counting the full 24h at 0%.
 * Returns `null` when zero buckets are tracked.
 */
export function uptimeOf(service: UptimeService, days: number): number | null {
  let tracked = 0;
  let score = 0;
  for (let day = 0; day < days; day++) {
    const st = statusOf(service, day);
    if (st === 'none') continue;
    tracked += 1;
    const stats = service.dayStats?.[day];
    if (stats && stats.checksCount > 0) {
      score += (stats.okCount + stats.degradedCount * 0.5) / stats.checksCount;
    } else if (st === 'up') {
      score += 1;
    } else if (st === 'degraded') {
      score += 0.5;
    }
  }
  if (tracked === 0) return null;
  return (score / tracked) * 100;
}

/** Target bar weights: Gaussian swell around `focus`, flat 1s when `focus === null`. */
export function swell(count: number, focus: number | null, out: Float64Array): Float64Array {
  for (let i = 0; i < count; i++) {
    out[i] = focus === null ? 1 : 1 + MAGNIFY * Math.exp(-(((i - focus) / SPREAD) ** 2));
  }
  return out;
}

/** Resolves which bar index lies under normalized pointer coordinate `x` in [0, 1]. */
export function barAt(weights: Float64Array, x: number): number {
  let total = 0;
  for (const w of weights) total += w;
  if (total <= 0) return 0;
  let remaining = clamp(x, 0, 1) * total;
  for (let i = 0; i < weights.length; i++) {
    remaining -= weights[i];
    if (remaining <= 0) return i;
  }
  return Math.max(0, weights.length - 1);
}

/** Maps a live component status to a daily history status (`not_configured` stays `none`). */
export function dayStatusFromComponent(
  status: MinimalComponentHealth['status']
): DayStatus {
  if (status === 'operational') return 'up';
  if (status === 'degraded') return 'degraded';
  if (status === 'down') return 'down';
  return 'none';
}

/** Sanitizes a component check detail for public display (#312 — never leaks raw driver/host text). */
export function safePublicComponentNote(component: MinimalComponentHealth): string | undefined {
  if (component.status === 'down') return 'Not responding';
  if (component.status === 'degraded') {
    return component.detail && /^HTTP \d{3}$/.test(component.detail)
      ? component.detail
      : 'Degraded response';
  }
  return undefined;
}

function worstStatus(a: DayStatus, b: DayStatus): DayStatus {
  return RANK[a] >= RANK[b] ? a : b;
}

/** Aggregates up to `days` days of real `systemEvents` cron activity without exposing raw error text. */
export function aggregateCronHistory(opts: {
  readonly sources: readonly { readonly id: string; readonly label: string }[];
  readonly events: readonly MinimalSystemEvent[];
  readonly days: number;
  readonly endDate: string;
}): UptimeService[] {
  const { sources, events, days, endDate } = opts;

  return sources.map((src) => {
    const byDay = new Map<number, { ts: Date; level: 'info' | 'warn' | 'error'; durationMs?: number }[]>();

    for (const ev of events) {
      if (ev.source !== src.id) continue;
      const date = typeof ev.ts === 'string' ? new Date(ev.ts) : ev.ts;
      if (Number.isNaN(date.getTime())) continue;
      const idx = dayIndexForDate(utcDayKey(date), endDate, days);
      if (idx === null) continue;
      const list = byDay.get(idx) ?? [];
      list.push({ ts: date, level: ev.level, durationMs: ev.durationMs });
      byDay.set(idx, list);
    }

    const daysMap: Record<number, DayStatus> = {};
    const dayStats: Record<number, DayCheckSummary> = {};
    const incidents: Record<number, DayIncident> = {};

    for (const [idx, list] of byDay.entries()) {
      list.sort((a, b) => a.ts.getTime() - b.ts.getTime());
      const errors = list.filter((e) => e.level === 'error').length;
      const warns = list.filter((e) => e.level === 'warn').length;
      const ok = list.length - errors - warns;
      const status: DayStatus = errors > 0 ? 'down' : warns > 0 ? 'degraded' : 'up';
      daysMap[idx] = status;
      dayStats[idx] = {
        checksCount: list.length,
        okCount: ok,
        degradedCount: warns,
        downCount: errors,
      };

      if (status === 'down' || status === 'degraded') {
        const updates: IncidentUpdate[] = list
          .filter((e) => e.level !== 'info')
          .slice(-6)
          .map((e) => {
            const dur = typeof e.durationMs === 'number' ? ` (${e.durationMs} ms)` : '';
            return {
              time: utcTimeLabel(e.ts),
              label: e.level === 'error' ? 'Failed' : 'Warning',
              note:
                e.level === 'error'
                  ? `Job run failed${dur}`
                  : `Completed with warnings${dur}`,
            };
          });
        incidents[idx] = {
          status,
          title:
            errors > 0
              ? `${errors} failed run${errors === 1 ? '' : 's'} (${list.length} total)`
              : `${warns} warning${warns === 1 ? '' : 's'} (${list.length} total)`,
          updates,
        };
      }
    }

    return {
      id: src.id,
      name: src.label,
      days: daysMap,
      dayStats,
      incidents,
    };
  });
}

function countsFromSnapshot(snap: DailyComponentSnapshot): {
  okCount: number;
  degradedCount: number;
  downCount: number;
} {
  const explicitOk = typeof snap.okCount === 'number' ? snap.okCount : 0;
  const explicitDegraded = typeof snap.degradedCount === 'number' ? snap.degradedCount : 0;
  const explicitDown = typeof snap.downCount === 'number' ? snap.downCount : 0;
  const accounted = explicitOk + explicitDegraded + explicitDown;
  if (accounted === snap.checksCount) {
    return { okCount: explicitOk, degradedCount: explicitDegraded, downCount: explicitDown };
  }
  // Backfill legacy checks recorded before per-status counters existed using issueCount + worstStatus.
  const legacyChecks = Math.max(0, snap.checksCount - accounted);
  const legacyIssues = Math.max(0, snap.issueCount - (explicitDegraded + explicitDown));
  const legacyOk = Math.max(0, legacyChecks - legacyIssues);
  return {
    okCount: explicitOk + legacyOk,
    degradedCount: explicitDegraded + (snap.worstStatus === 'degraded' ? legacyIssues : 0),
    downCount: explicitDown + (snap.worstStatus === 'down' ? legacyIssues : 0),
  };
}

/** Combines persisted daily component snapshots with today's live checks into a 30-day series. */
export function aggregateComponentHistory(opts: {
  readonly componentDefs: readonly { readonly id: string; readonly label: string }[];
  readonly snapshots: readonly DailyComponentSnapshot[];
  readonly liveComponents: readonly MinimalComponentHealth[];
  readonly days: number;
  readonly endDate: string;
  readonly now?: Date;
  readonly todayAlreadyPersisted?: boolean;
}): UptimeService[] {
  const {
    componentDefs,
    snapshots,
    liveComponents,
    days,
    endDate,
    now = new Date(),
    todayAlreadyPersisted = false,
  } = opts;
  if (days <= 0) {
    return componentDefs.map((def) => ({
      id: def.id,
      name: def.label,
      days: {},
      dayStats: {},
      incidents: {},
    }));
  }

  const liveById = new Map(liveComponents.map((c) => [c.id, c]));
  const todayIdx = days - 1;
  const liveSlot = utcHalfHourSlot(now);

  return componentDefs.map((def) => {
    const daysMap: Record<number, DayStatus> = {};
    const dayStats: Record<number, DayCheckSummary> = {};
    const incidents: Record<number, DayIncident> = {};
    let hasTodaySnapshot = false;

    for (const snap of snapshots) {
      if (snap.componentId !== def.id) continue;
      const idx = dayIndexForDate(snap.day, endDate, days);
      if (idx === null) continue;
      if (idx === todayIdx) hasTodaySnapshot = true;
      const next = worstStatus(daysMap[idx] ?? 'none', snap.worstStatus);
      daysMap[idx] = next;
      const prevCounts = dayStats[idx];
      const counts = countsFromSnapshot(snap);
      dayStats[idx] = {
        checksCount: (prevCounts?.checksCount ?? 0) + snap.checksCount,
        okCount: (prevCounts?.okCount ?? 0) + counts.okCount,
        degradedCount: (prevCounts?.degradedCount ?? 0) + counts.degradedCount,
        downCount: (prevCounts?.downCount ?? 0) + counts.downCount,
        ...(snap.slotStatuses || prevCounts?.slots
          ? { slots: { ...prevCounts?.slots, ...snap.slotStatuses } }
          : {}),
      };
      if (next === 'degraded' || next === 'down') {
        incidents[idx] = {
          status: next,
          title:
            next === 'down'
              ? `${snap.issueCount} failed check${snap.issueCount === 1 ? '' : 's'} (${snap.checksCount} total)`
              : `${snap.issueCount} degraded check${snap.issueCount === 1 ? '' : 's'} (${snap.checksCount} total)`,
          updates: snap.updates.slice(-6),
        };
      }
    }

    const live = liveById.get(def.id);
    if (live) {
      const liveDayStatus = dayStatusFromComponent(live.status);
      if (liveDayStatus !== 'none') {
        const merged = worstStatus(daysMap[todayIdx] ?? 'none', liveDayStatus);
        daysMap[todayIdx] = merged;
        const alreadyIncluded = todayAlreadyPersisted && hasTodaySnapshot;
        if (!alreadyIncluded) {
          const prevToday = dayStats[todayIdx] ?? {
            checksCount: 0,
            okCount: 0,
            degradedCount: 0,
            downCount: 0,
          };
          const prevSlotStatus = prevToday.slots?.[liveSlot];
          const nextSlotStatus =
            prevSlotStatus && RANK[prevSlotStatus] > RANK[liveDayStatus]
              ? prevSlotStatus
              : liveDayStatus;
          dayStats[todayIdx] = {
            checksCount: prevToday.checksCount + 1,
            okCount: prevToday.okCount + (liveDayStatus === 'up' ? 1 : 0),
            degradedCount: prevToday.degradedCount + (liveDayStatus === 'degraded' ? 1 : 0),
            downCount: prevToday.downCount + (liveDayStatus === 'down' ? 1 : 0),
            slots: { ...prevToday.slots, [liveSlot]: nextSlotStatus },
          };
        }
        // Only record an incident update for today when the live check itself failed/degraded
        // and wasn't already appended to today's snapshot read back in the same request.
        if ((liveDayStatus === 'degraded' || liveDayStatus === 'down') && !alreadyIncluded) {
          const existing = incidents[todayIdx];
          const note = safePublicComponentNote(live);
          const time = utcTimeLabel(now);
          const update: IncidentUpdate = {
            time,
            label: liveDayStatus === 'down' ? 'Outage' : 'Degraded',
            ...(note ? { note } : {}),
          };
          const updates = existing ? [...existing.updates, update].slice(-6) : [update];
          incidents[todayIdx] = {
            status: merged as Exclude<DayStatus, 'up' | 'none'>,
            title: existing?.title ?? (merged === 'down' ? 'Service not responding' : 'Degraded response'),
            updates,
          };
        }
      }
    }

    return {
      id: def.id,
      name: def.label,
      days: daysMap,
      dayStats,
      incidents,
    };
  });
}

/**
 * Builds the trailing 24-hour (48 x 30-minute UTC slot) timeline for infrastructure
 * and scheduled jobs using real slot snapshots and `systemEvents` — zero synthetic fills.
 */
export function aggregateRecent24hHistory(opts: {
  readonly componentDefs: readonly { readonly id: string; readonly label: string }[];
  readonly snapshots: readonly DailyComponentSnapshot[];
  readonly liveComponents: readonly MinimalComponentHealth[];
  readonly cronSources: readonly { readonly id: string; readonly label: string }[];
  readonly cronEvents: readonly MinimalSystemEvent[];
  readonly now?: Date;
  readonly todayAlreadyPersisted?: boolean;
}): UptimeWindow {
  const {
    componentDefs,
    snapshots,
    liveComponents,
    cronSources,
    cronEvents,
    now = new Date(),
    todayAlreadyPersisted = false,
  } = opts;

  const slots = HALF_HOUR_SLOTS_PER_DAY;
  const endSlotMs = Math.floor(now.getTime() / HALF_HOUR_MS) * HALF_HOUR_MS;
  const startSlotMs = endSlotMs - (slots - 1) * HALF_HOUR_MS;
  const liveById = new Map(liveComponents.map((c) => [c.id, c]));

  const snapByCompDay = new Map<string, DailyComponentSnapshot>();
  for (const snap of snapshots) {
    snapByCompDay.set(`${snap.componentId}:${snap.day}`, snap);
  }

  const components: UptimeService[] = componentDefs.map((def) => {
    const daysMap: Record<number, DayStatus> = {};
    const incidents: Record<number, DayIncident> = {};

    for (let i = 0; i < slots; i++) {
      const slotMs = startSlotMs + i * HALF_HOUR_MS;
      const d = new Date(slotMs);
      const snap = snapByCompDay.get(`${def.id}:${utcDayKey(d)}`);
      const slotStatus = snap?.slotStatuses?.[utcHalfHourSlot(d)];
      if (slotStatus) {
        daysMap[i] = slotStatus;
        if (slotStatus === 'down' || slotStatus === 'degraded') {
          incidents[i] = {
            status: slotStatus,
            title: slotStatus === 'down' ? 'Outage detected in probe window' : 'Degraded response in probe window',
            updates: [],
          };
        }
      }
    }

    const live = liveById.get(def.id);
    if (live) {
      const liveSt = dayStatusFromComponent(live.status);
      const todayKey = utcDayKey(now);
      const hasSnap = snapByCompDay.has(`${def.id}:${todayKey}`);
      const skip = todayAlreadyPersisted && hasSnap;
      if (liveSt !== 'none' && !skip) {
        const lastIdx = slots - 1;
        const merged = worstStatus(daysMap[lastIdx] ?? 'none', liveSt);
        daysMap[lastIdx] = merged;
        if (liveSt === 'down' || liveSt === 'degraded') {
          const note = safePublicComponentNote(live);
          incidents[lastIdx] = {
            status: merged as Exclude<DayStatus, 'up' | 'none'>,
            title: merged === 'down' ? 'Service not responding' : 'Degraded response',
            updates: [
              {
                time: utcTimeLabel(now),
                label: liveSt === 'down' ? 'Outage' : 'Degraded',
                ...(note ? { note } : {}),
              },
            ],
          };
        }
      }
    }

    return { id: def.id, name: def.label, days: daysMap, incidents };
  });

  const crons: UptimeService[] = cronSources.map((src) => {
    const bySlot = new Map<
      number,
      { ts: Date; level: 'info' | 'warn' | 'error'; durationMs?: number }[]
    >();
    for (const ev of cronEvents) {
      if (ev.source !== src.id) continue;
      const date = typeof ev.ts === 'string' ? new Date(ev.ts) : ev.ts;
      const ms = date.getTime();
      if (Number.isNaN(ms) || ms < startSlotMs || ms >= endSlotMs + HALF_HOUR_MS) continue;
      const idx = Math.floor((ms - startSlotMs) / HALF_HOUR_MS);
      if (idx < 0 || idx >= slots) continue;
      const list = bySlot.get(idx) ?? [];
      list.push({ ts: date, level: ev.level, durationMs: ev.durationMs });
      bySlot.set(idx, list);
    }

    const daysMap: Record<number, DayStatus> = {};
    const dayStats: Record<number, DayCheckSummary> = {};
    const incidents: Record<number, DayIncident> = {};

    for (const [idx, list] of bySlot.entries()) {
      list.sort((a, b) => a.ts.getTime() - b.ts.getTime());
      const errors = list.filter((e) => e.level === 'error').length;
      const warns = list.filter((e) => e.level === 'warn').length;
      const ok = list.length - errors - warns;
      const status: DayStatus = errors > 0 ? 'down' : warns > 0 ? 'degraded' : 'up';
      daysMap[idx] = status;
      dayStats[idx] = {
        checksCount: list.length,
        okCount: ok,
        degradedCount: warns,
        downCount: errors,
      };
      if (status === 'down' || status === 'degraded') {
        incidents[idx] = {
          status,
          title:
            errors > 0
              ? `${errors} failed run${errors === 1 ? '' : 's'} (${list.length} total)`
              : `${warns} warning${warns === 1 ? '' : 's'} (${list.length} total)`,
          updates: list
            .filter((e) => e.level !== 'info')
            .slice(-6)
            .map((e) => ({
              time: utcTimeLabel(e.ts),
              label: e.level === 'error' ? 'Failed' : 'Warning',
              note:
                (e.level === 'error' ? 'Job run failed' : 'Completed with warnings') +
                (typeof e.durationMs === 'number' ? ` (${e.durationMs} ms)` : ''),
            })),
        };
      }
    }

    return { id: src.id, name: src.label, days: daysMap, dayStats, incidents };
  });

  return { slots, endSlotMs, components, crons };
}
