// Builds the ChainOptions for the live deps: the right store (shared on the hosted site, in this process otherwise), the caps and the clocks.
// The store choice is the safety rule from the local-environment note: a local run shares the production database, so it never writes counters there.

import { isHosted } from '@/lib/deployment-mode';
import type { Attempt, ChainOptions } from './chain';
import { DAILY_RESET_PROVIDERS, PAGE_CALL_MS, PAGE_DEADLINE_MS, SEARCH_CALL_MS, SEARCH_DEADLINE_MS, SOFT_CAPS, userDailyCap, type Env } from './config';
import { processStore, type HealthStore } from './health';

let hostedStore: HealthStore | null = null;

/** The Mongo store, loaded on first use: `mongodb.ts` throws at import when MONGODB_URI is unset, which must never break a self-host or a test. */
function lazyMongoStore(): HealthStore {
  let loaded: Promise<HealthStore> | null = null;
  const store = (): Promise<HealthStore> => (loaded ??= import('./mongoHealthStore').then((m) => m.createMongoStore()));
  return {
    state: async (id) => (await store()).state(id),
    rest: async (id, until, reason) => (await store()).rest(id, until, reason),
    addCredits: async (id, credits, now) => (await store()).addCredits(id, credits, now),
    addUserCall: async (userId, now) => (await store()).addUserCall(userId, now),
  };
}

export function defaultStore(): HealthStore {
  if (!isHosted()) return processStore;
  hostedStore ??= lazyMongoStore();
  return hostedStore;
}

interface Input {
  readonly env: Env;
  readonly userId: string | null;
  readonly store?: HealthStore;
  readonly now?: () => number;
  readonly kind: 'search' | 'page';
  readonly onEvent?: (attempt: Attempt) => void;
  readonly signal?: AbortSignal;
}

export function chainOptions({ env, userId, store, now, kind, onEvent, signal }: Input): ChainOptions {
  return {
    store: store ?? defaultStore(),
    now: now ?? Date.now,
    userId,
    userDailyCap: userDailyCap(env),
    softCaps: SOFT_CAPS,
    dailyReset: DAILY_RESET_PROVIDERS,
    deadlineMs: kind === 'search' ? SEARCH_DEADLINE_MS : PAGE_DEADLINE_MS,
    perCallMs: kind === 'search' ? SEARCH_CALL_MS : PAGE_CALL_MS,
    onEvent,
    signal,
  };
}
