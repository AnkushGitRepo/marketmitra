import { listHoldings, type Holding } from '@/lib/holdings';
import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { getCompany, getQuotes } from './fundamentalsApi';

export interface EnrichedHolding extends Holding {
  name: string;
  sector: string | null;
  ltp: number | null;
  dayChange: number | null;
  dayChangePct: number | null;
  week52Low: number | null;
  week52High: number | null;
}

/** Merges MongoDB-stored holdings with a real live quote (ADR 0024:
 * yahoo-finance2, falling back to the fundamentals-api's NSE/BSE chain).
 * `ltp`/`dayChange*` are null when a live quote couldn't be fetched (both
 * sources offline, unrecognized symbol) — UI must show that honestly rather
 * than fall back to a stale end-of-day close or a fabricated price. */
/** The same as `getEnrichedHoldings`, but null (not an empty list) when the holdings could not be read, so a page can tell "no holdings" from "could not load them". */
export async function loadEnrichedHoldings(
  userId: string,
  /** A read the caller already started, so it can begin other holdings-based work without waiting for the quotes. */
  stored: Promise<Holding[]> = listHoldings(userId)
): Promise<EnrichedHolding[] | null> {
  let holdings: Holding[];
  try {
    holdings = await stored;
  } catch {
    return null;
  }

  const [companies, quotes] = await Promise.all([
    mapWithConcurrency(holdings, DATA_SERVICE_CONCURRENCY, (h) => getCompany(h.symbol)),
    getQuotes(holdings.map((h) => h.symbol)),
  ]);
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));

  return holdings.map((h, i) => {
    const company = companies[i];
    const quote = quoteBySymbol.get(h.symbol.toUpperCase());
    const price = quote?.price != null ? Number(quote.price) : null;
    const prevClose = quote?.prev_close != null ? Number(quote.prev_close) : null;
    return {
      ...h,
      name: company?.name ?? h.symbol,
      sector: company?.sector ?? null,
      ltp: price,
      dayChange: price != null && prevClose != null ? price - prevClose : null,
      // From the same two numbers as dayChange, so the amount and the percentage cannot disagree.
      dayChangePct: price != null && prevClose != null && prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : null,
      week52Low: quote?.week52_low != null ? Number(quote.week52_low) : null,
      week52High: quote?.week52_high != null ? Number(quote.week52_high) : null,
    };
  });
}

export async function getEnrichedHoldings(userId: string): Promise<EnrichedHolding[]> {
  return (await loadEnrichedHoldings(userId)) ?? [];
}
