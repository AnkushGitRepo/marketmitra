/** A tiny per-process cache with a TTL that shares one in-flight load between concurrent callers. Failed loads are not cached. */
export interface TtlCache<T> {
  get(key: string, load: () => Promise<T>): Promise<T>;
}

/** Keys come from request URLs, so the number kept is bounded. */
export const MAX_ENTRIES = 500;

export function createTtlCache<T>(ttlMs: number, now: () => number = Date.now, maxEntries: number = MAX_ENTRIES): TtlCache<T> {
  const done = new Map<string, { readonly value: T; readonly at: number }>();
  const inFlight = new Map<string, Promise<T>>();

  const store = (key: string, value: T): void => {
    const at = now();
    // Re-inserted so the map's order is the age order; expired entries and then the oldest go from the front.
    done.delete(key);
    done.set(key, { value, at });
    for (const [oldKey, entry] of done) {
      if (at - entry.at < ttlMs && done.size <= maxEntries) break;
      done.delete(oldKey);
    }
  };

  return {
    async get(key, load) {
      const hit = done.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;

      const pending = inFlight.get(key);
      if (pending) return pending;

      const started = load()
        .then((value) => {
          store(key, value);
          return value;
        })
        .finally(() => inFlight.delete(key));
      inFlight.set(key, started);
      return started;
    },
  };
}
