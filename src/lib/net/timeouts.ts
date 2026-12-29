// How long the app waits for another service before giving up, so one slow source costs one card and not the whole page (#680, #716).

/**
 * A data-service read, live quotes and search included. Generous, because the service may have to scrape a company the
 * first time it is asked for, and starting from zero on Cloud Run typically takes about 9.5 s (#894).
 */
export const DATA_SERVICE_TIMEOUT_MS = 15_000;
/** Background jobs that move the whole universe, where no one is waiting on the answer. */
export const BULK_JOB_TIMEOUT_MS = 60_000;
/** One HTTP request to Yahoo, counted from when it is sent. */
export const YAHOO_TIMEOUT_MS = 10_000;
/** Every Yahoo lookup of one batch of live quotes together, including the time spent queued. */
export const YAHOO_BATCH_DEADLINE_MS = 15_000;

/** `fetch` that gives up after `timeoutMs`, or earlier when `deadline` or the caller's own signal aborts. */
export function timedFetch(timeoutMs: number, deadline?: AbortSignal): typeof fetch {
  return (input, init) => {
    const signals = [AbortSignal.timeout(timeoutMs), deadline, init?.signal].filter((s): s is AbortSignal => Boolean(s));
    return fetch(input, { ...init, signal: AbortSignal.any(signals) });
  };
}

/** Third argument of a yahoo-finance2 call. The library queues requests, so the limit starts when each one is sent. */
export function yahooCallOptions(deadline?: AbortSignal): { fetch: typeof fetch } {
  return { fetch: timedFetch(YAHOO_TIMEOUT_MS, deadline) };
}
