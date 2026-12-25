import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { getCompany, getQuotes as getFundamentalsQuotes } from './fundamentalsApi';
import { WATCHLIST } from './watchlist';

export interface Quote {
  symbol: string;
  name: string;
  sector: string | null;
  price: number;
  /** Null when the source gave nothing to work it out from: unknown is not a flat day (#715). */
  change: number | null;
  changePct: number | null;
}

function dayChange(price: number, quote: { prev_close?: unknown; change_pct?: unknown }): Pick<Quote, 'change' | 'changePct'> {
  const prevClose = quote.prev_close != null ? Number(quote.prev_close) : null;
  const change = prevClose !== null && prevClose > 0 ? price - prevClose : null;
  const changePct = quote.change_pct != null ? Number(quote.change_pct) : change !== null ? (change / (price - change)) * 100 : null;
  return { change, changePct };
}

/** A real live quote (ADR 0024: yahoo-finance2, falling back to the
 * fundamentals-api's NSE/BSE chain) for one symbol, enriched with the
 * company's name/sector. Returns null if a live price wasn't available —
 * callers must skip it, not fall back to a stale close or fake it. */
export async function getQuote(symbol: string, displayName?: string): Promise<Quote | null> {
  const [company, [quote]] = await Promise.all([getCompany(symbol), getFundamentalsQuotes([symbol])]);
  if (!quote?.price) return null;

  const price = Number(quote.price);

  return {
    symbol,
    name: displayName ?? company?.name ?? symbol,
    sector: company?.sector ?? null,
    price,
    ...dayChange(price, quote),
  };
}

export async function getQuotes(symbols: string[]): Promise<Quote[]> {
  const [companies, quotes] = await Promise.all([
    mapWithConcurrency(symbols, DATA_SERVICE_CONCURRENCY, (s) => getCompany(s)),
    getFundamentalsQuotes(symbols),
  ]);
  const quoteBySymbol = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));

  return symbols
    .map((symbol, i) => {
      const quote = quoteBySymbol.get(symbol.toUpperCase());
      if (!quote?.price) return null;
      const price = Number(quote.price);
      return {
        symbol,
        name: companies[i]?.name ?? symbol,
        sector: companies[i]?.sector ?? null,
        price,
        ...dayChange(price, quote),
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

/** A quote that can be ranked by its day. */
export type Mover = Quote & { changePct: number };

// Top movers are drawn only from the fixed large-cap WATCHLIST, so an SME stock can never appear in
// the dashboard's gainers or losers (ADR 0066, locked by movers.test.ts). Keep it that way: do not
// widen this to the screener universe without excluding the SME board.
export async function getTopMovers(): Promise<{ gainers: Mover[]; losers: Mover[] }> {
  const quotes = (await getWatchlistQuotes()).filter((q): q is Mover => q.changePct !== null);
  const sorted = [...quotes].sort((a, b) => b.changePct - a.changePct);
  return {
    gainers: sorted.filter((q) => q.changePct > 0).slice(0, 5),
    losers: sorted
      .filter((q) => q.changePct < 0)
      .slice(-5)
      .reverse(),
  };
}
