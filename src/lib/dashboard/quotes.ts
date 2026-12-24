import { getCompany, getQuotes as getFundamentalsQuotes } from './fundamentalsApi';
import { WATCHLIST } from './watchlist';

export interface Quote {
  symbol: string;
  name: string;
  sector: string | null;
  price: number;
  change: number;
  changePct: number;
}

/** A real live quote (ADR 0024: yahoo-finance2, falling back to the
 * fundamentals-api's NSE/BSE chain) for one symbol, enriched with the
 * company's name/sector. Returns null if a live price wasn't available —
 * callers must skip it, not fall back to a stale close or fake it. */
export async function getQuote(symbol: string, displayName?: string): Promise<Quote | null> {
  const [company, [quote]] = await Promise.all([getCompany(symbol), getFundamentalsQuotes([symbol])]);
  if (!quote?.price) return null;

  const price = Number(quote.price);
  const prevClose = quote.prev_close != null ? Number(quote.prev_close) : null;
  const changePct = quote.change_pct != null ? Number(quote.change_pct) : null;

  return {
    symbol,
    name: displayName ?? company?.name ?? symbol,
    sector: company?.sector ?? null,
    price,
    change: prevClose != null ? price - prevClose : 0,
    changePct: changePct ?? 0,
  };
}

export async function getQuotes(symbols: string[]): Promise<Quote[]> {
  const [companies, quotes] = await Promise.all([
    Promise.all(symbols.map((s) => getCompany(s))),
    getFundamentalsQuotes(symbols),
  ]);
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));

  return symbols
    .map((symbol, i) => {
      const quote = quoteBySymbol.get(symbol.toUpperCase());
      if (!quote?.price) return null;
      const price = Number(quote.price);
      const prevClose = quote.prev_close != null ? Number(quote.prev_close) : null;
      const changePct = quote.change_pct != null ? Number(quote.change_pct) : null;
      return {
        symbol,
        name: companies[i]?.name ?? symbol,
        sector: companies[i]?.sector ?? null,
        price,
        change: prevClose != null ? price - prevClose : 0,
        changePct: changePct ?? 0,
      };
    })
    .filter((q): q is Quote => q !== null);
}

/** One batched quote request for the whole fixed list (not one request per symbol), with the list's own display names. */
export async function getWatchlistQuotes(): Promise<Quote[]> {
  const quotes = await getQuotes(WATCHLIST.map((w) => w.symbol));
  const names = new Map(WATCHLIST.map((w) => [w.symbol.toUpperCase(), w.name]));
  return quotes.map((q) => ({ ...q, name: names.get(q.symbol.toUpperCase()) ?? q.name }));
}

// Top movers are drawn only from the fixed large-cap WATCHLIST, so an SME stock can never appear in
// the dashboard's gainers or losers (ADR 0066, locked by movers.test.ts). Keep it that way: do not
// widen this to the screener universe without excluding the SME board.
export async function getTopMovers(): Promise<{ gainers: Quote[]; losers: Quote[] }> {
  const quotes = await getWatchlistQuotes();
  const sorted = [...quotes].sort((a, b) => b.changePct - a.changePct);
  return {
    gainers: sorted.filter((q) => q.changePct > 0).slice(0, 5),
    losers: sorted
      .filter((q) => q.changePct < 0)
      .slice(-5)
      .reverse(),
  };
}
