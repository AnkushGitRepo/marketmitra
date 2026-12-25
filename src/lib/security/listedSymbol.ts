// The public price routes ask Yahoo about whatever symbol is in the URL, trying several spellings. Only a listed company or a
// tracked index is worth that (#712).

import { getCompanyStrict } from '@/lib/dashboard/fundamentalsApi';
import { TRACKED_INDEX_NAMES } from '@/lib/dashboard/yahooQuote';

/** False only when the data service says it does not know the symbol: an outage there must not take live prices down too. */
export async function isListedSymbol(symbol: string): Promise<boolean> {
  if (TRACKED_INDEX_NAMES.includes(symbol)) return true;
  return getCompanyStrict(symbol).then(
    (company) => company !== null,
    () => true
  );
}
