// Price history for the pages a person reads (dashboard, portfolio). Whatever calculates, alerts, reasons from prices or
// hands them on uses `getPrices` in fundamentalsApi.ts, which waits for the data service to refresh them (#1069).

import { after } from 'next/server';
import { createLimiter, DATA_SERVICE_CONCURRENCY } from '@/lib/net/mapWithConcurrency';
import { BULK_JOB_TIMEOUT_MS, DATA_SERVICE_TIMEOUT_MS } from '@/lib/net/timeouts';
import type { PricePeriod, PricePointOut } from './fundamentalsApi';

const BASE_URL = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';

/**
 * `updating`: a refresh is on its way. `waiting`: one is due but has not been started. `not-updated`: the last one
 * brought nothing newer. `not-loaded`: the service could not be read.
 */
export type HistoryState = 'current' | 'updating' | 'waiting' | 'not-updated' | 'not-loaded';

export interface ReaderPrices {
  rows: PricePointOut[] | null;
  state: HistoryState;
}

const CURRENT_HOLD_MS = 5 * 60_000;
const OUTDATED_HOLD_MS = 60_000;
/** Long enough that one render does not ask twice, short enough that a reload soon after tries again. */
const FAILED_HOLD_MS = 30_000;
/** Per app instance. The data service allows 120 requests a minute for one address, and page reads need most of them. */
const MAX_REFRESHES_PER_MINUTE = 20;

/**
 * Answers, per app instance. Not Next's data cache: that serves the old entry once more after it expires, and cannot be
 * given the refreshed rows.
 */
let recent: ReadonlyMap<string, { until: number; answer: Promise<ReaderPrices> }> = new Map();
let refreshStarts: readonly number[] = [];
const inTurn = createLimiter(DATA_SERVICE_CONCURRENCY);

function keep(path: string, answer: Promise<ReaderPrices>, holdMs: number): void {
  const now = Date.now();
  recent = new Map([...recent].filter(([, held]) => held.until > now)).set(path, { until: now + holdMs, answer });
}

function keepAnswer(path: string, answer: ReaderPrices): void {
  keep(path, Promise.resolve(answer), answer.state === 'current' ? CURRENT_HOLD_MS : OUTDATED_HOLD_MS);
}

/** Throws when the service could not be read; an unknown symbol is an answer, with no rows. */
async function readService(path: string, timeoutMs: number): Promise<ReaderPrices> {
  const response = await fetch(`${BASE_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (response.status === 404) return { rows: null, state: 'current' };
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const header = response.headers.get('x-history-state');
  const state: HistoryState = header === 'refresh-due' ? 'updating' : header === 'not-updated' ? 'not-updated' : 'current';
  return { rows: (await response.json()) as PricePointOut[], state };
}

function takeRefreshSlot(): boolean {
  const now = Date.now();
  refreshStarts = refreshStarts.filter((at) => now - at < 60_000);
  if (refreshStarts.length >= MAX_REFRESHES_PER_MINUTE) return false;
  refreshStarts = [...refreshStarts, now];
  return true;
}

/**
 * Runs the refresh the data service put off. It must be a request: the service has no CPU between requests. Nobody
 * waits for it, so it gets longer than a read does. The log leaves the path out: the symbol can be someone's holding.
 */
function refreshLater(path: string, stored: ReaderPrices): void {
  const run = () =>
    inTurn(() => readService(path, BULK_JOB_TIMEOUT_MS)).then(
      (answer) => keepAnswer(path, answer),
      (error: unknown) => {
        console.warn(`[prices] follow-up refresh failed: ${error instanceof Error ? error.message : String(error)}`);
        keepAnswer(path, { ...stored, state: 'not-updated' });
      }
    );
  try {
    after(run);
  } catch {
    void run(); // no request scope to outlive
  }
}

/** Stored rows at once, refreshed after the response when due. */
export function getPricesForReader(symbol: string, period: PricePeriod): Promise<ReaderPrices> {
  const path = `/companies/${encodeURIComponent(symbol)}/prices?period=${period}`;
  const held = recent.get(path);
  if (held && held.until > Date.now()) return held.answer;

  const answer = readService(`${path}&defer_refresh=true`, DATA_SERVICE_TIMEOUT_MS).then(
    (read) => {
      const start = read.state === 'updating' && takeRefreshSlot();
      const shown: ReaderPrices = read.state === 'updating' && !start ? { ...read, state: 'waiting' } : read;
      keepAnswer(path, shown);
      if (start) refreshLater(path, shown);
      return shown;
    },
    (): ReaderPrices => {
      const failed: ReaderPrices = { rows: null, state: 'not-loaded' };
      keep(path, Promise.resolve(failed), FAILED_HOLD_MS);
      return failed;
    }
  );
  keep(path, answer, OUTDATED_HOLD_MS);
  return answer;
}
