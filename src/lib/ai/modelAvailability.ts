// Remembers, for a short while, which (key, model) pairs a provider has said it does not serve (#526).
//
// The Auto router tries the most capable model for an intent first. If the provider answers `model_unavailable` for
// that key (the catalog can list a model an account has no access to), retrying it on every turn costs a failed
// request, a "failover" label and a warn event each time. This keeps the answer for 30 minutes, so the next turn goes
// straight to a model that works. Rate limits and bad keys are handled elsewhere (key cooldowns) and are
// deliberately not remembered here.
//
// Two layers: an in-process map (always on) and, when Upstash Redis is configured, a shared copy. The shared copy
// matters on Vercel, where consecutive requests can land on different instances: an in-process map alone did not
// stop the failover on production (#526). Redis is best effort: if it is down the turn simply uses what this
// instance knows.

import { Redis } from '@upstash/redis';

export const MODEL_UNAVAILABLE_TTL_MS = 30 * 60 * 1000;

/** The part of a routed candidate that identifies where a model is served. `keyId` is null for the deployment's env key. */
export interface ModelRef {
  readonly keyId?: string | null;
  readonly provider: string;
  readonly model: string;
}

export interface ModelAvailability {
  markUnavailable(candidate: ModelRef): void;
  /** The candidates without the ones currently marked unavailable, in the same order. Never empty if the input is not. */
  filter<T extends ModelRef>(candidates: readonly T[]): T[];
  size(): number;
}

const refKey = (c: ModelRef): string => `${c.keyId ?? 'env'}:${c.provider}:${c.model}`;

export function createModelAvailability(now: () => number = Date.now): ModelAvailability {
  const until = new Map<string, number>();

  const prune = (at: number): void => {
    for (const [key, expires] of until) if (expires <= at) until.delete(key);
  };

  return {
    markUnavailable(candidate) {
      const at = now();
      prune(at);
      until.set(refKey(candidate), at + MODEL_UNAVAILABLE_TTL_MS);
    },
    filter(candidates) {
      const at = now();
      const usable = candidates.filter((c) => (until.get(refKey(c)) ?? 0) <= at);
      // If every candidate is marked, try them all rather than fail without an attempt.
      return usable.length > 0 ? usable : [...candidates];
    },
    size() {
      prune(now());
      return until.size;
    },
  };
}

/** The slice of an Upstash Redis client this module needs (so tests can pass a fake). */
export interface SharedStore {
  set(key: string, value: string, opts: { ex: number }): Promise<unknown>;
  mget(...keys: string[]): Promise<unknown[]>;
}

export interface SharedModelAvailability {
  markUnavailable(candidate: ModelRef): Promise<void>;
  /** The candidates without the ones marked unavailable (here or on another instance). Never empty if the input is not. */
  filter<T extends ModelRef>(candidates: readonly T[]): Promise<T[]>;
}

const SHARED_KEY_PREFIX = 'mm:model-unavailable:';
const sharedKey = (c: ModelRef): string => `${SHARED_KEY_PREFIX}${refKey(c)}`;

export function createSharedModelAvailability(
  store: SharedStore | null,
  local: ModelAvailability = createModelAvailability()
): SharedModelAvailability {
  return {
    async markUnavailable(candidate) {
      local.markUnavailable(candidate);
      if (!store) return;
      try {
        await store.set(sharedKey(candidate), '1', { ex: MODEL_UNAVAILABLE_TTL_MS / 1000 });
      } catch {
        // Best effort: this instance still remembers it.
      }
    },
    async filter(candidates) {
      // One round trip for the whole turn, and none when there is nothing to choose between.
      if (store && candidates.length > 1) {
        try {
          const hits = await store.mget(...candidates.map(sharedKey));
          candidates.forEach((candidate, i) => {
            if (hits[i] !== null && hits[i] !== undefined) local.markUnavailable(candidate);
          });
        } catch {
          // Store unreachable: fall back to this instance's own memory.
        }
      }
      return local.filter(candidates);
    },
  };
}

function sharedStoreFromEnv(): SharedStore | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new Redis({ url, token }) : null;
}

/** The instance the router uses: shared through Upstash Redis when it is configured, in-process otherwise. */
export const modelAvailability: SharedModelAvailability = createSharedModelAvailability(sharedStoreFromEnv());
