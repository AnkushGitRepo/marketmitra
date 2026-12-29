// Trying providers one after another until one gives something useful (#607). Pure apart from the store and the clock it is handed.
//
//   - One at a time, never in parallel: a call spends credits at every provider it reaches.
//   - A resting provider is skipped without a call. A spent, rate-limited or refused provider is rested for the right time, so the next
//     call does not ask it again. A timeout, a 5xx, a blocked site or an empty answer only moves this call on.
//   - A good answer with nothing in it counts as a failure (`isUseful`): a 402-character page from a news site is not a read.
//   - One deadline for the whole chain, so three slow providers cannot outlast the reply.
//   - A user who has used their share of provider calls today gets no provider at all (the keyless path still works).
//   - The soft counter rests a provider just before its known monthly limit; the provider's own answer stays the real signal.

import type { HealthStore, RestReason } from './health';
import { nextDayStart, nextMonthStart } from './health';
import type { FailureKind, ProviderId, ProviderResult } from './types';

const HOUR_MS = 3_600_000;
export const EXHAUSTED_REST_MS = 24 * HOUR_MS;
export const RATE_LIMITED_REST_MS = 60_000;
export const BAD_KEY_REST_MS = 6 * HOUR_MS;

export interface Candidate<T> {
  readonly id: ProviderId;
  readonly call: (signal: AbortSignal) => Promise<ProviderResult<T>>;
}

export type AttemptOutcome = 'ok' | FailureKind | 'resting' | 'user_cap' | 'deadline' | 'soft_cap';
export interface Attempt {
  readonly provider: ProviderId | null;
  readonly outcome: AttemptOutcome;
}

export interface ChainOptions {
  readonly store: HealthStore;
  readonly now: () => number;
  /** The signed-in user, or null for a caller with no user (the research agent); a null user has no personal cap. */
  readonly userId: string | null;
  /** Provider calls one user may make per day; 0 turns the cap off. */
  readonly userDailyCap: number;
  /** Providers whose free allowance resets at 00:00 UTC every day: when one is spent it rests until then, not for a flat 24 hours. */
  readonly dailyReset?: ReadonlySet<ProviderId>;
  /** Credits after which a provider is rested until the next month (a little under its real limit); absent means no soft cap. */
  readonly softCaps: Readonly<Partial<Record<ProviderId, number>>>;
  readonly deadlineMs: number;
  readonly perCallMs: number;
  /** Aborted when the reader has gone: no further provider is asked. */
  readonly signal?: AbortSignal;
  /** Told about every outcome that is not a plain success: provider and outcome only, never the query or an address. */
  readonly onEvent?: (attempt: Attempt) => void;
}

export interface ChainResult<T> {
  readonly value: T | null;
  readonly provider: ProviderId | null;
  readonly attempts: readonly Attempt[];
}

/** Until when a failed provider is left alone, and why; null when nothing should be remembered. */
function restFor(kind: FailureKind, retryAfterMs: number | undefined, id: ProviderId, options: ChainOptions): { until: number; reason: RestReason } | null {
  const now = options.now();
  if (kind === 'exhausted') {
    if (retryAfterMs === undefined && options.dailyReset?.has(id)) return { until: nextDayStart(now), reason: 'exhausted' };
    return { until: now + (retryAfterMs ?? EXHAUSTED_REST_MS), reason: 'exhausted' };
  }
  if (kind === 'rate_limited') return { until: now + (retryAfterMs ?? RATE_LIMITED_REST_MS), reason: 'rate_limited' };
  if (kind === 'bad_key') return { until: now + BAD_KEY_REST_MS, reason: 'bad_key' };
  return null;
}

export async function runChain<T>(candidates: readonly Candidate<T>[], isUseful: (value: T) => boolean, options: ChainOptions): Promise<ChainResult<T>> {
  const attempts: Attempt[] = [];
  const note = (attempt: Attempt): void => {
    attempts.push(attempt);
    if (attempt.outcome !== 'ok') options.onEvent?.(attempt);
  };

  const ready: Candidate<T>[] = [];
  for (const candidate of candidates) {
    const state = await options.store.state(candidate.id);
    if (state.restingUntil > options.now()) note({ provider: candidate.id, outcome: 'resting' });
    else ready.push(candidate);
  }
  if (ready.length === 0 || options.signal?.aborted) return { value: null, provider: null, attempts };

  if (options.userId && options.userDailyCap > 0) {
    const used = await options.store.addUserCall(options.userId, options.now());
    if (used > options.userDailyCap) {
      note({ provider: null, outcome: 'user_cap' });
      return { value: null, provider: null, attempts };
    }
  }

  const timeout = AbortSignal.timeout(options.deadlineMs);
  const deadline = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  for (const candidate of ready) {
    if (options.signal?.aborted) break;
    if (deadline.aborted) {
      note({ provider: null, outcome: 'deadline' });
      break;
    }
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(options.perCallMs)]);
    let result: ProviderResult<T>;
    try {
      result = await candidate.call(signal);
    } catch {
      result = { ok: false, failure: { kind: 'transient' } };
    }

    if (!result.ok) {
      note({ provider: candidate.id, outcome: result.failure.kind });
      const rest = restFor(result.failure.kind, result.failure.retryAfterMs, candidate.id, options);
      if (rest) await options.store.rest(candidate.id, rest.until, rest.reason);
      continue;
    }

    // The call was answered and spent credits whether or not the answer was any use.
    const total = await options.store.addCredits(candidate.id, result.credits, options.now());
    const cap = options.softCaps[candidate.id];
    if (cap !== undefined && total >= cap) {
      await options.store.rest(candidate.id, nextMonthStart(options.now()), 'soft_cap');
      options.onEvent?.({ provider: candidate.id, outcome: 'soft_cap' }); // told, but not an attempt: this call was answered
    }

    if (!isUseful(result.value)) {
      note({ provider: candidate.id, outcome: 'empty' });
      continue;
    }
    note({ provider: candidate.id, outcome: 'ok' });
    return { value: result.value, provider: candidate.id, attempts };
  }
  return { value: null, provider: null, attempts };
}
