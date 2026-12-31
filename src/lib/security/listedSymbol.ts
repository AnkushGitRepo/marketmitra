// The public price routes ask Yahoo about whatever symbol is in the URL, trying several spellings. Only a listed company or a
// tracked index is worth that (#712).

import { getCompanyStrict } from '@/lib/dashboard/fundamentalsApi';
import { TRACKED_INDEX_NAMES } from '@/lib/dashboard/yahooQuote';

/** Live prices are polled, so the check must not hold them up. */
export const LOOKUP_TIMEOUT_MS = 1500;

/** What can name a listed security (`services/fundamentals-api/app/api/deps.py`). The service answers 422 to anything else,
 * which would pass for an outage here. */
export const LISTED_SYMBOL = /^[A-Za-z0-9&._-]{1,30}$/;

/** False for text that cannot be a symbol, or one the data service says it does not know: an outage or a slow answer there must not take live prices down too. */
export async function isListedSymbol(symbol: string): Promise<boolean> {
  if (TRACKED_INDEX_NAMES.includes(symbol)) return true;
  if (!LISTED_SYMBOL.test(symbol)) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<true>((resolve) => {
    timer = setTimeout(() => resolve(true), LOOKUP_TIMEOUT_MS);
  });
  const known = getCompanyStrict(symbol).then(
    (company) => company !== null,
    () => true
  );
  return Promise.race([known, slow]).finally(() => clearTimeout(timer));
}
