// An alert is checked against live prices, so one on a symbol that does not exist is saved and never fires (#1010).

import { getQuotesWithStatus } from '@/lib/dashboard/fundamentalsApi';
import { TRACKED_INDEX_NAMES } from '@/lib/dashboard/yahooQuote';
import { isListedSymbol } from '@/lib/security/listedSymbol';

/** What can name a listed security (`services/fundamentals-api/app/api/deps.py`). */
const LISTED_SYMBOL = /^[A-Za-z0-9&._-]{1,30}$/;

/** A company that is always quoted, asked for alongside to tell an unknown symbol from a silent price source. */
const REFERENCE_SYMBOL = 'RELIANCE';

export function unknownSymbolMessage(symbol: string): string {
  return `No NSE stock or tracked index has the symbol ${symbol}. Check the spelling.`;
}

/** False only when neither the company list nor the price sources know the upper-cased symbol: an outage must not block
 * a new alert. The price is asked for because the company list has no ETFs. */
export async function isAlertableSymbol(symbol: string): Promise<boolean> {
  if (TRACKED_INDEX_NAMES.includes(symbol)) return true;
  if (!LISTED_SYMBOL.test(symbol)) return false;
  if (await isListedSymbol(symbol)) return true;
  try {
    const { quotes, fallbackFailed } = await getQuotesWithStatus([symbol, REFERENCE_SYMBOL]);
    if (fallbackFailed || quotes.some((q) => q.symbol === symbol)) return true;
    // A Yahoo outage is swallowed and looks like "no such symbol": refuse only if Yahoo priced a certain one just now.
    return !quotes.some((q) => q.symbol === REFERENCE_SYMBOL && q.source_tier === 'yahoo_finance2');
  } catch {
    return true;
  }
}
