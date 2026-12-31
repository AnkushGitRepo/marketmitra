import { realDeps } from '@/lib/analysts/deps';
import { heartbeat, initiate } from '@/lib/analysts/engine';
import { tryClaimAnalyst } from '@/lib/analysts/inFlight';
import { isHeartbeatDue } from '@/lib/analysts/caps';
import { countDueForHeartbeat, deferAnalyst, ensureAnalystIndexes, getAnalyst, listDueForHeartbeat, listInitializing, listMissingHoldingAnalysts, markAttempt, markFailure, requeueRetryable, spawnAnalyst } from '@/lib/analysts/store';
import { withSweepCache } from '@/lib/analysts/sweepCache';
import { MAX_HEARTBEATS, MAX_INITIATIONS, SWEEP_CHECK_DEADLINE_MS } from '@/lib/analysts/sweepLimits';
import { readPreferences } from '@/lib/preferences/store';
import { logEvent } from '@/lib/system/eventLog';

const SOURCE = 'cron:stock-analysts';
const MAX_SPAWNS = 500;

export interface SweepCounts {
  initiated: number;
  deferred: number;
  needsKey: number;
  errors: number;
  checked: number;
  journaled: number;
  quiet: number;
  skippedOff: number;
  requeued: number;
  /** Checks still due when the sweep ended, including ones it will pass over (automatic analysts off). */
  stillDue: number;
}

export interface SweepOutcome {
  counts: SweepCounts;
  failures: string[];
}

/**
 * One analyst sweep (ADR 0058). `only` limits it to one user; the hosted cron passes undefined and a
 * local run passes `'local'`. Gives holdings an analyst, builds pending dossiers and runs due checks.
 */
export async function runStockAnalystSweep(only?: string): Promise<SweepOutcome> {
  const started = Date.now();
  const deps = withSweepCache(realDeps());
  const now = deps.now();

  try {
    await ensureAnalystIndexes();
  } catch {
    /* non-fatal */
  }

  const autoOn = new Map<string, boolean>();
  const isAuto = async (userId: string): Promise<boolean> => {
    if (!autoOn.has(userId)) autoOn.set(userId, await readPreferences(userId).then((p) => p.agents.auto).catch(() => false));
    return autoOn.get(userId) as boolean;
  };

  const counts: SweepCounts = { initiated: 0, deferred: 0, needsKey: 0, errors: 0, checked: 0, journaled: 0, quiet: 0, skippedOff: 0, requeued: 0, stillDue: 0 };
  const failures: string[] = [];

  let spawns = 0;
  for (const pair of await listMissingHoldingAnalysts(only).catch(() => [])) {
    if (spawns >= MAX_SPAWNS) break;
    if (!(await isAuto(pair.userId))) continue;
    spawns += 1;
    await spawnAnalyst(pair.userId, pair.symbol, 'holding', now).catch(() => null);
  }

  counts.requeued = await requeueRetryable(only).catch(() => 0);

  for (const a of await listInitializing(MAX_INITIATIONS, only)) {
    if (Date.now() - started > SWEEP_CHECK_DEADLINE_MS) break;
    if (!(await isAuto(a.userId))) {
      counts.skippedOff += 1;
      await deferAnalyst(a.userId, a.symbol, now).catch(() => undefined);
      continue;
    }
    const release = await tryClaimAnalyst(a.userId, a.symbol).catch(() => null);
    if (!release) continue;
    try {
      // The list may be minutes old: another run may have built this one, or the user paused or removed it.
      const fresh = await getAnalyst(a.userId, a.symbol);
      if (!fresh || fresh.dossier || fresh.status !== 'initializing') continue;
      const r = await initiate(fresh, deps);
      if (r === 'initiated') counts.initiated += 1;
      else if (r === 'deferred') {
        counts.deferred += 1;
        await deferAnalyst(a.userId, a.symbol, now).catch(() => undefined);
      } else if (r === 'needs_key') counts.needsKey += 1;
      else counts.errors += 1;
    } catch (err) {
      counts.errors += 1;
      failures.push(`${a.symbol}: ${err instanceof Error ? err.message : 'failed'}`);
      await markFailure(a.userId, a.symbol).catch(() => undefined);
    } finally {
      await release();
    }
  }

  for (const a of await listDueForHeartbeat(now, MAX_HEARTBEATS, only)) {
    if (Date.now() - started > SWEEP_CHECK_DEADLINE_MS) break;
    await markAttempt(a.userId, a.symbol, now).catch(() => undefined);
    if (!(await isAuto(a.userId))) {
      counts.skippedOff += 1;
      continue;
    }
    const release = await tryClaimAnalyst(a.userId, a.symbol).catch(() => null);
    if (!release) continue;
    try {
      const fresh = await getAnalyst(a.userId, a.symbol);
      if (!fresh || fresh.status !== 'active' || !isHeartbeatDue(fresh.lastCheckedAt, now)) continue;
      const r = await heartbeat(fresh, deps);
      counts.checked += 1;
      if (r === 'journaled') counts.journaled += 1;
      else if (r === 'quiet') counts.quiet += 1;
    } catch (err) {
      counts.errors += 1;
      failures.push(`${a.symbol}: ${err instanceof Error ? err.message : 'failed'}`);
    } finally {
      await release();
    }
  }

  counts.stillDue = await countDueForHeartbeat(now, only).catch(() => 0);

  void logEvent({
    level: counts.errors > 0 ? 'warn' : 'info',
    source: SOURCE,
    message: `Stock analysts: ${counts.initiated} initiated, ${counts.checked} checked (${counts.journaled} journaled, ${counts.quiet} quiet), ${counts.errors} errored, ${counts.stillDue} still due`,
    durationMs: Date.now() - started,
    meta: { ...counts },
  });
  return { counts, failures };
}
