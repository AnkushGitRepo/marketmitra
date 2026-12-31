// Live component health checks backing /api/status (public) and
// /system (ADR 0029). Every check is best-effort and time-boxed —
// a slow/unreachable dependency reports 'down', it never hangs the page.

import { getDb } from '@/lib/mongodb';
import { rateLimitEnabled, pingRedis } from '@/lib/rateLimit';
import { isHosted } from '@/lib/deployment-mode';
import { getVersionInfo, type VersionInfo } from '@/lib/version';
import { tools } from '@/lib/mcp/tools';
import { latestEventPerSource, listEventsForSourcesSince, type SystemEvent } from './eventLog';
import type { PublicRunSource } from './runHistory';
import {
  aggregateComponentHistory,
  aggregateCronHistory,
  aggregateRecent24hHistory,
  DAY_MS,
  UPTIME_HISTORY_DAYS,
  utcDayKey,
  type UptimeHistory,
} from './uptime';
import { statusHistoryWriter } from './sharedData';
import { withTimeout } from './timeout';
import { listComponentSnapshotsSince, recordComponentSnapshots } from './uptimeStore';

export type ComponentStatus = 'operational' | 'degraded' | 'down' | 'not_configured';

export interface ComponentHealth {
  id: string;
  label: string;
  status: ComponentStatus;
  detail?: string;
  latencyMs?: number;
}

/** Safe public projection of a cron's latest `SystemEvent` — never exposes raw `message` or `meta` (#312). */
export interface PublicCronRun {
  id: string;
  ts: Date;
  level: SystemEvent['level'];
  source: string;
  durationMs?: number;
}

export interface CronStatus {
  id: string;
  label: string;
  lastRun: PublicCronRun | null;
}

export interface StatusAvailability {
  history: boolean;
  jobs: boolean;
}

export interface SystemStatus {
  checkedAt: string;
  overall: ComponentStatus;
  components: ComponentHealth[];
  crons: CronStatus[];
  /** Real 30-day history aggregated from daily check snapshots and `systemEvents`. */
  history: UptimeHistory;
  /** False when the stored data could not be read, so an empty chart or job list means "unknown", not "nothing happened" (#733). */
  availability: StatusAvailability;
  /** The running product version and build commit. */
  version: VersionInfo;
}

const CHECK_TIMEOUT_MS = 5000;
/** Cloud Run can take ~9 s to cold-start the data service; keep it below the probe route's `maxDuration = 30` (#790). */
const FUNDAMENTALS_CHECK_TIMEOUT_MS = 15000;
/** Second attempt, scheduled probe only: the first one has already started the instance (#884). */
const FUNDAMENTALS_RETRY_TIMEOUT_MS = 6000;
/** The probe's history write and read shrink to fit this, leaving 5 s for the route's event log plus a margin under its `maxDuration`. */
const PROBE_BUDGET_MS = 23000;
const MIN_HISTORY_TIMEOUT_MS = 1000;

/** What a visitor sees for a failed check. The real error stays in the server log: driver errors can carry hostnames and addresses (#312). */
const PUBLIC_FAILURE_DETAIL = 'Not responding';

function failureDetail(componentId: string, err: unknown): string {
  console.error(`[status] ${componentId}: ${err instanceof Error ? err.message : 'unknown error'}`);
  return PUBLIC_FAILURE_DETAIL;
}

async function timed<T>(fn: () => Promise<T>, timeoutMs = CHECK_TIMEOUT_MS): Promise<{ ms: number; value: T }> {
  const started = Date.now();
  const value = await withTimeout(fn(), timeoutMs);
  return { ms: Date.now() - started, value };
}

async function checkMongo(): Promise<ComponentHealth> {
  const id = 'mongodb';
  const label = 'MongoDB Atlas';
  try {
    const { ms } = await timed(async () => {
      const db = await getDb();
      await db.command({ ping: 1 });
    });
    return { id, label, status: 'operational', latencyMs: ms };
  } catch (err) {
    return { id, label, status: 'down', detail: failureDetail(id, err) };
  }
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && err.name === 'TimeoutError';
}

function pingFundamentals(base: string, timeoutMs: number): Promise<Response> {
  return withTimeout(fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' }), timeoutMs);
}

/** A cold start can outlast the first limit (19.9 s seen), so the probe asks once more after a timeout (#884). */
async function checkFundamentalsApi(retryOnTimeout: boolean): Promise<ComponentHealth> {
  const id = 'fundamentals-api';
  const label = 'Fundamentals API';
  const base = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';
  const started = Date.now();
  let retried = false;
  try {
    const res = await pingFundamentals(base, FUNDAMENTALS_CHECK_TIMEOUT_MS).catch((err: unknown) => {
      if (!retryOnTimeout || !isTimeout(err)) throw err;
      retried = true;
      return pingFundamentals(base, FUNDAMENTALS_RETRY_TIMEOUT_MS);
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) return { id, label, status: 'degraded', detail: `HTTP ${res.status}`, latencyMs };
    if (retried) return { id, label, status: 'degraded', detail: 'Slow to respond', latencyMs };
    return { id, label, status: 'operational', latencyMs };
  } catch (err) {
    return { id, label, status: 'down', detail: failureDetail(id, err) };
  }
}

/** Co-located in this same Next.js deployment (not a separate service), so
 * "health" here means "the tool registry loaded" — real dependencies it
 * calls into (Mongo, fundamentals-api) are checked separately above. */
function checkMcp(): ComponentHealth {
  const id = 'mcp';
  const label = 'MCP server';
  if (tools.length > 0) {
    return { id, label, status: 'operational' };
  }
  return { id, label, status: 'down', detail: 'No tools registered' };
}

async function checkRateLimiter(): Promise<ComponentHealth> {
  const id = 'rate-limit';
  const label = 'Rate limiting (Upstash)';
  if (!rateLimitEnabled) {
    if (isHosted()) {
      return { id, label, status: 'degraded', detail: 'Rate limiting is off' };
    }
    return { id, label, status: 'not_configured', detail: 'Self-host mode — requests are not rate limited' };
  }
  try {
    const { ms } = await timed(pingRedis);
    return { id, label, status: 'operational', latencyMs: ms };
  } catch (err) {
    return { id, label, status: 'down', detail: failureDetail(id, err) };
  }
}

/** Config-presence, not a live network ping — Clerk has no documented
 * per-project health endpoint to call safely, so this reports whether
 * hosted mode has its keys set rather than fabricating a connectivity
 * check. */
function checkAuth(): ComponentHealth {
  const id = 'auth';
  const label = 'Authentication (Clerk)';
  if (!isHosted()) {
    return { id, label, status: 'not_configured', detail: 'Self-host mode — no login required' };
  }
  const configured = Boolean(process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
  return configured
    ? { id, label, status: 'operational', detail: 'Configured' }
    : { id, label, status: 'down', detail: 'Not configured' };
}

// A job listed here is public: its run events go through `logPublicRunEvent` (#998).
const CRON_SOURCES: Array<{ id: PublicRunSource; label: string }> = [
  { id: 'cron:status-check', label: 'Infrastructure probe' },
  { id: 'cron:evaluate-alerts', label: 'Alert evaluation' },
  { id: 'cron:index-corpus', label: 'Corpus indexing' },
];

function worstOf(statuses: ComponentStatus[]): ComponentStatus {
  if (statuses.includes('down')) return 'down';
  if (statuses.includes('degraded')) return 'degraded';
  return 'operational';
}

function toPublicCronRun(ev: SystemEvent | null | undefined): PublicCronRun | null {
  if (!ev) return null;
  return {
    id: ev.id,
    ts: ev.ts,
    level: ev.level,
    source: ev.source,
    ...(typeof ev.durationMs === 'number' ? { durationMs: ev.durationMs } : {}),
  };
}

export interface GetSystemStatusOptions {
  /** Write this run into the uptime history. Only the scheduled probe sets it, so page views cannot change the figures (#730); it also lets the probe retry a slow data service (#884). */
  persist?: boolean;
}

export async function getSystemStatus(options: GetSystemStatusOptions = {}): Promise<SystemStatus> {
  const now = new Date();
  const historyTimeoutMs = (): number =>
    options.persist
      ? Math.max(MIN_HISTORY_TIMEOUT_MS, Math.min(CHECK_TIMEOUT_MS, PROBE_BUDGET_MS - (Date.now() - now.getTime())))
      : CHECK_TIMEOUT_MS;
  const [mongo, fundamentalsApi, rateLimiter, auth] = await Promise.all([
    checkMongo(),
    checkFundamentalsApi(options.persist === true),
    checkRateLimiter(),
    Promise.resolve(checkAuth()),
  ]);
  const mcp = checkMcp();

  const components = [mongo, fundamentalsApi, mcp, rateLimiter, auth];
  const endDate = utcDayKey(now);
  const windowStart = new Date(Date.parse(`${endDate}T00:00:00Z`) - (UPTIME_HISTORY_DAYS - 1) * DAY_MS);
  const sinceDay = utcDayKey(windowStart);
  const cronIds = CRON_SOURCES.map((c) => c.id);

  let cronEvents: Record<string, SystemEvent | null> = {};
  let recentCronEvents: SystemEvent[] = [];
  let snapshots: Awaited<ReturnType<typeof listComponentSnapshotsSince>> = [];
  let todayAlreadyPersisted = false;
  let availability: StatusAvailability = { history: false, jobs: false };

  if (mongo.status === 'operational') {
    // Time-boxed like the checks: a hung write or read must not hold the page or run the probe past its limit.
    const writer = options.persist ? statusHistoryWriter(isHosted()) : 'none';
    const persisted =
      writer !== 'none'
        ? await withTimeout(recordComponentSnapshots(components, now, writer), historyTimeoutMs()).catch((err: unknown) => {
            failureDetail('history-write', err);
            return false;
          })
        : false;
    const readTimeoutMs = historyTimeoutMs();
    const [latestRes, recentRes, snapsRes] = await Promise.allSettled([
      withTimeout(latestEventPerSource(cronIds), readTimeoutMs),
      withTimeout(listEventsForSourcesSince(cronIds, windowStart), readTimeoutMs),
      withTimeout(listComponentSnapshotsSince(sinceDay), readTimeoutMs),
    ]);
    for (const result of [latestRes, recentRes, snapsRes]) {
      if (result.status === 'rejected') failureDetail('history-read', result.reason);
    }
    availability = {
      history: snapsRes.status === 'fulfilled',
      jobs: latestRes.status === 'fulfilled' && recentRes.status === 'fulfilled',
    };
    if (latestRes.status === 'fulfilled') cronEvents = latestRes.value;
    if (recentRes.status === 'fulfilled') recentCronEvents = recentRes.value;
    if (snapsRes.status === 'fulfilled') {
      snapshots = snapsRes.value;
      todayAlreadyPersisted = persisted;
    }
  }

  const crons: CronStatus[] = CRON_SOURCES.map((c) => ({
    id: c.id,
    label: c.label,
    lastRun: toPublicCronRun(cronEvents[c.id]),
  }));

  const history: UptimeHistory = {
    days: UPTIME_HISTORY_DAYS,
    endDate,
    components: aggregateComponentHistory({
      componentDefs: components.map((c) => ({ id: c.id, label: c.label })),
      snapshots,
      liveComponents: components,
      days: UPTIME_HISTORY_DAYS,
      endDate,
      now,
      todayAlreadyPersisted,
    }),
    crons: aggregateCronHistory({
      sources: CRON_SOURCES,
      events: recentCronEvents,
      days: UPTIME_HISTORY_DAYS,
      endDate,
    }),
    recent24h: aggregateRecent24hHistory({
      componentDefs: components.map((c) => ({ id: c.id, label: c.label })),
      snapshots,
      liveComponents: components,
      cronSources: CRON_SOURCES,
      cronEvents: recentCronEvents,
      now,
      todayAlreadyPersisted,
    }),
  };

  // Overall status only weighs the things a visitor actually depends on —
  // rate limiting and auth being "not_configured" (self-host, or hosted
  // pre-provisioning) is expected, not an incident.
  const overall = worstOf([mongo.status, fundamentalsApi.status, mcp.status]);

  return {
    checkedAt: now.toISOString(),
    overall,
    components,
    crons,
    history,
    availability,
    version: getVersionInfo(),
  };
}
