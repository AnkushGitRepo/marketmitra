// The price and previous close the stock page header compares. Pure.

export interface HeaderCloses {
  latestClose: string | null;
  previousClose: string | null;
}

/**
 * Both figures come from the same source. A live price with no previous close gets none: the newest stored bar may
 * or may not be today's session, so comparing against a stored one can span the wrong number of days (#708).
 */
export function headerCloses(
  live: { price: string | null; prev_close: string | null } | null,
  storedNewestFirst: ReadonlyArray<{ close: string | null }>
): HeaderCloses {
  if (live?.price != null) return { latestClose: live.price, previousClose: live.prev_close ?? null };
  return { latestClose: storedNewestFirst[0]?.close ?? null, previousClose: storedNewestFirst[1]?.close ?? null };
}
