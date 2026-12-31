// Whether a drawdown alert can ever be judged for a symbol: it needs daily price history (#1075, #1076).

import { getPricesStrict } from '@/lib/dashboard/fundamentalsApi';
import { isTrackedIndexName } from '@/lib/dashboard/yahooQuote';

/** False only when the data service says it has none. An outage is not a "no". */
export async function hasPriceHistory(symbol: string): Promise<boolean> {
  if (isTrackedIndexName(symbol)) return true;
  try {
    return (await getPricesStrict(symbol, '1mo')) !== null;
  } catch {
    return true;
  }
}
