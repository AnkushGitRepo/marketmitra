// Price history for the pages a person reads (dashboard, portfolio). Whatever calculates, alerts, reasons from prices or
// hands them on uses `getPrices` in fundamentalsApi.ts, which waits for the data service to refresh them (#1069).

import { after } from 'next/server';
import { BULK_JOB_TIMEOUT_MS, DATA_SERVICE_TIMEOUT_MS } from '@/lib/net/timeouts';
import type { PricePeriod, PricePointOut } from './fundamentalsApi';

const BASE_URL = process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420';

/** `updating`: a refresh is due. `not-updated`: the last one brought nothing newer. */
export type HistoryState = 'current' | 'updating' | 'not-updated';

export interface ReaderPrices {
  rows: PricePointOut[] | null;
  state: HistoryState;
}

const CURRENT_HOLD_MS = 5 * 60_000;
const OUTDATED_HOLD_MS = 60_000;
/** Per app instance. The data service allows 120 requests a minute for one address, and page reads need most of them. */
const MAX_REFRESHES_PER_MINUTE = 20;

/**
 * Answers, per app instance. Not Next's data cache: that serves the old entry once more after it expires, and cannot be
 * given the refreshed rows.
 */
let recent: ReadonlyMap<string, { until: number; answer: Promise<ReaderPrices> }> = new Map();
let refreshStarts: readonly number[] = [];

function keep(path: string, answer: Promise<ReaderPrices>, holdMs: number): void {
  const now = Date.now();
  recent = new Map([...recent].filter(([, held]) => held.until > now)).set(path, { until: now + holdMs, answer });
}

function keepAnswer(path: string, answer: ReaderPrices): void {
  keep(path, Promise.resolve(answer), answer.state === 'current' ? CURRENT_HOLD_MS : OUTDATED_HOLD_MS);
}

function forget(path: string): void {
  recent = new Map([...recent].filter(([key]) => key !== path));
}

/** Throws when the service does not answer with rows. */
async function readService(path: string, timeoutMs: number): Promise<ReaderPrices> {
  const response = await fetch(`${BASE_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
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
  if (!takeRefreshSlot()) return; // still marked as updating: the next visit asks again
  const run = () =>
    readService(path, BULK_JOB_TIMEOUT_MS).then(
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

/** Stored rows at once, refreshed after the response when due. `rows` is null when the service could not be read. */
export function getPricesForReader(symbol: string, period: PricePeriod): Promise<ReaderPrices> {
  const path = `/companies/${encodeURIComponent(symbol)}/prices?period=${period}`;
  const held = recent.get(path);
  if (held && held.until > Date.now()) return held.answer;

  const answer = readService(`${path}&defer_refresh=true`, DATA_SERVICE_TIMEOUT_MS).then(
    (read) => {
      keepAnswer(path, read);
      if (read.state === 'updating') refreshLater(path, read);
      return read;
    },
    (): ReaderPrices => {
      forget(path);
      return { rows: null, state: 'current' };
    }
  );
  keep(path, answer, OUTDATED_HOLD_MS);
  return answer;
}
