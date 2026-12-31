// Which held symbols to refresh, how fast, and where to carry on next time (#1073). Pure: the clock, the waiting and the
// data service are passed in.

export type RefreshOutcome = 'refreshed' | 'not-updated' | 'unknown' | 'rate-limited';

export interface RefreshRun {
  symbols: readonly string[];
  /** The last symbol the previous run dealt with. */
  cursor: string | null;
  /** No request starts later than this after the run began. */
  budgetMs: number;
  /** The least time between two request starts. */
  startGapMs: number;
  concurrency: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  refresh: (symbol: string) => Promise<RefreshOutcome>;
}

export interface RefreshCounts {
  /** Distinct symbols held. */
  held: number;
  refreshed: number;
  notUpdated: number;
  unknown: number;
  failed: number;
  /** Left for a later run. */
  remaining: number;
}

export interface RefreshResult {
  counts: RefreshCounts;
  rateLimited: boolean;
  /** Where the next run carries on from. */
  cursor: string | null;
}

/** Each symbol once, in a fixed order, beginning after `cursor` and wrapping round. */
export function queueAfter(symbols: readonly string[], cursor: string | null): string[] {
  const sorted = [...new Set(symbols)].sort();
  if (cursor === null) return sorted;
  const start = sorted.findIndex((symbol) => symbol > cursor);
  return start === -1 ? sorted : [...sorted.slice(start), ...sorted.slice(0, start)];
}

export async function refreshPriceHistory(run: RefreshRun): Promise<RefreshResult> {
  const queue = queueAfter(run.symbols, run.cursor);
  const deadline = run.now() + run.budgetMs;
  let nextStart = run.now();
  let taken = 0;
  let limitedAt = queue.length;
  let done = { refreshed: 0, notUpdated: 0, unknown: 0, failed: 0 };

  const worker = async (): Promise<void> => {
    while (taken < queue.length && limitedAt === queue.length) {
      const startAt = Math.max(run.now(), nextStart);
      if (startAt >= deadline) return;
      const index = taken++;
      nextStart = startAt + run.startGapMs;
      if (startAt > run.now()) await run.sleep(startAt - run.now());
      // Another worker may have been rate limited while this one waited.
      if (index > limitedAt) return;
      try {
        const outcome = await run.refresh(queue[index]);
        if (outcome === 'rate-limited') limitedAt = Math.min(limitedAt, index);
        else if (outcome === 'refreshed') done = { ...done, refreshed: done.refreshed + 1 };
        else if (outcome === 'not-updated') done = { ...done, notUpdated: done.notUpdated + 1 };
        else done = { ...done, unknown: done.unknown + 1 };
      } catch (error) {
        // No symbol in the log: it is someone's holding.
        console.warn(`[price-refresh] a refresh failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        done = { ...done, failed: done.failed + 1 };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, run.concurrency) }, worker));

  const dealtWith = Math.min(taken, limitedAt);
  const answered = done.refreshed + done.notUpdated + done.unknown + done.failed;
  return {
    counts: { held: queue.length, ...done, remaining: queue.length - answered },
    rateLimited: limitedAt < queue.length,
    cursor: dealtWith > 0 ? queue[dealtWith - 1] : run.cursor,
  };
}
