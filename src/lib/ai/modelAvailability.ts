// Remembers, for a short while, which (key, model) pairs a provider has said it does not serve (#526).
//
// The Auto router tries the most capable model for an intent first. If the provider answers `model_unavailable` for
// that key (the catalog can list a model an account has no access to), retrying it on every turn costs a failed
// request, a "failover" label and a warn event each time. This keeps the answer in process memory for 30 minutes,
// so the next turn goes straight to a model that works. Rate limits and bad keys are handled elsewhere (key
// cooldowns) and are deliberately not remembered here.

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

/** The process-wide instance the router uses. */
export const modelAvailability: ModelAvailability = createModelAvailability();
