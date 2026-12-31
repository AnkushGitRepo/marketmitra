/** How many data-service calls one per-holding loop keeps open at once. */
export const DATA_SERVICE_CONCURRENCY = 10;

/** `Promise.all` over `items` with at most `limit` calls in flight; results keep the input's order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return results;
}

/** For calls that arrive one at a time rather than as a list: at most `limit` run at once, the rest wait their turn. */
export function createLimiter(limit: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0;
  let waiting: readonly (() => void)[] = [];
  return async (work) => {
    while (running >= limit) await new Promise<void>((resolve) => (waiting = [...waiting, resolve]));
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
      const [next, ...rest] = waiting;
      waiting = rest;
      next?.();
    }
  };
}
