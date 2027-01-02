// Live "price right now" quotes via yahoo-finance2 (ADR 0024) — the primary
// source for getQuotes() in ./fundamentalsApi.ts. Server-only: the library
// itself can't run in a browser (CORS/cookie issues), so this must only ever
// be imported from a Server Component, route handler, or another
// server-only module — never a client component.

import YahooFinance from 'yahoo-finance2';
import { YAHOO_BATCH_DEADLINE_MS, yahooCallOptions } from '@/lib/net/timeouts';
import type { PricePeriod, PricePointOut, QuoteOut } from './fundamentalsApi';
import { isFreshQuote, quoteTime } from './quoteFreshness';

// One client instance reused across warm invocations so the library's
// internal cookie/crumb handshake against Yahoo isn't repeated on every
// request — same rationale/pattern as src/lib/mongodb.ts's cached client.
declare global {
  var _yahooFinanceClient: InstanceType<typeof YahooFinance> | undefined;
}

const yahooFinance = global._yahooFinanceClient ?? new YahooFinance();

if (process.env.NODE_ENV !== 'production') {
  global._yahooFinanceClient = yahooFinance;
}

// Mirrors services/fundamentals-api/app/ingestion/indices.py's TRACKED_INDICES
// exactly — a deliberate duplication (no shared package boundary between the
// two runtimes). Keep the two in sync by hand if either changes.
const TRACKED_INDICES: Record<string, string> = {
  'NIFTY 50': '^NSEI',
  SENSEX: '^BSESN',
  'NIFTY BANK': '^NSEBANK',
  'INDIA VIX': '^INDIAVIX',
};

function toYahooSymbol(symbol: string): string {
  const key = symbol.trim().toUpperCase();
  return TRACKED_INDICES[key] ?? `${key}.NS`;
}

/** The 4 index names the app tracks (dashboard/markets cards, search,
 * `/index/[name]`) — the display name, not the Yahoo ticker. */
export const TRACKED_INDEX_NAMES = Object.keys(TRACKED_INDICES);

export function isTrackedIndexName(name: string): boolean {
  return name.trim().toUpperCase() in TRACKED_INDICES;
}

// yahoo-finance2's Quote is a union across instrument types (equity, ECN,
// option, ...) — only equities/indices carry these fields, so this reads
// them defensively off whatever came back rather than asserting the shape.
function toQuoteOut(originalSymbol: string, q: Record<string, unknown>): QuoteOut | null {
  const price = q.regularMarketPrice as number | undefined;
  if (price == null) return null; // never a fabricated price
  const prevClose = q.regularMarketPreviousClose as number | undefined;
  const changePct = q.regularMarketChangePercent as number | undefined;
  const week52High = q.fiftyTwoWeekHigh as number | undefined;
  const week52Low = q.fiftyTwoWeekLow as number | undefined;
  return {
    symbol: originalSymbol.trim().toUpperCase(),
    price: String(price),
    prev_close: prevClose == null ? null : String(prevClose),
    change_pct: changePct == null ? null : String(changePct),
    week52_high: week52High == null ? null : String(week52High),
    week52_low: week52Low == null ? null : String(week52Low),
    // Null when Yahoo gave no time: the price is shown, but no time is claimed for it (#1053).
    as_of: quoteTime(q)?.toISOString() ?? null,
    source_tier: 'yahoo_finance2',
  };
}

/** One quote for an exact Yahoo ticker ("GC=F", "USDINR=X"): unlike the symbol helpers it never adds `.NS`. Null when
 * Yahoo has nothing (never a made-up price). */
export async function fetchYahooTicker(ticker: string): Promise<QuoteOut | null> {
  const q = await yahooFinance.quote(ticker, {}, yahooCallOptions()).catch(() => undefined);
  return q ? toQuoteOut(ticker, q as Record<string, unknown>) : null;
}

/** The live quote for one symbol, or null. A quote older than a week is a dead line, not a price: Yahoo keeps serving
 * stale plain `SYMBOL.NS` tickers for NSE SME stocks, which trade under `SYMBOL-SM.NS` / `SYMBOL-ST.NS`. So when the
 * plain ticker has no live quote, the series-suffixed ones are tried (a main-board stock never gets this far). */
async function liveQuote(original: string, now: Date, deadline: AbortSignal): Promise<Record<string, unknown> | null> {
  const key = original.trim().toUpperCase();
  const ask = (ticker: string) =>
    yahooFinance.quote(ticker, {}, yahooCallOptions(deadline)).catch(() => undefined) as Promise<Record<string, unknown> | undefined>;
  const plain = await ask(toYahooSymbol(original));
  if (plain && isLiveQuote(plain, now)) return plain;
  if (key in TRACKED_INDICES) return null;
  const suffixed = await Promise.all(['SM', 'ST'].map((series) => ask(`${key}-${series}.NS`)));
  return suffixed.find((q) => q && isLiveQuote(q, now)) ?? null;
}

function isLiveQuote(q: Record<string, unknown>, now: Date): boolean {
  return q.regularMarketPrice != null && isFreshQuote(q, now);
}

const LIVE_BATCH_SIZE = 100;

/** The live quotes one request per 100 symbols can answer, keyed by Yahoo ticker. A failed request yields none of its
 * symbols (one ticker that fails validation fails them all), and the caller then asks symbol by symbol. */
async function batchQuotes(symbols: string[], now: Date, deadline: AbortSignal): Promise<Map<string, Record<string, unknown>>> {
  const found = new Map<string, Record<string, unknown>>();
  const tickers = [...new Set(symbols.map(toYahooSymbol))];
  if (tickers.length < 2) return found;
  const chunks = Array.from({ length: Math.ceil(tickers.length / LIVE_BATCH_SIZE) }, (_, i) =>
    tickers.slice(i * LIVE_BATCH_SIZE, (i + 1) * LIVE_BATCH_SIZE)
  );
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const quotes: unknown = await yahooFinance.quote(chunk, {}, yahooCallOptions(deadline));
        if (!Array.isArray(quotes)) return;
        for (const q of quotes as Record<string, unknown>[]) {
          if (isLiveQuote(q, now)) found.set(String(q.symbol).toUpperCase(), q);
        }
      } catch {
        // Left out of the map: these symbols are asked for one by one.
      }
    })
  );
  return found;
}

/** The raw live quote per requested symbol (upper case), with the freshness and SME rules of `liveQuote`. */
export async function fetchLiveYahooRaw(symbols: readonly string[], now: Date = new Date()): Promise<Map<string, Record<string, unknown>>> {
  // One budget for the whole lookup: with calls queued four at a time, a per-request limit alone would add up.
  const deadline = AbortSignal.timeout(YAHOO_BATCH_DEADLINE_MS);
  const batched = await batchQuotes([...symbols], now, deadline);
  const settled = await Promise.allSettled(
    symbols.map(async (original) => ({
      key: original.trim().toUpperCase(),
      quote: batched.get(toYahooSymbol(original)) ?? (await liveQuote(original, now, deadline)),
    }))
  );
  return new Map(settled.flatMap((o) => (o.status === 'fulfilled' && o.value.quote ? [[o.value.key, o.value.quote] as const] : [])));
}

/** One quote per requested symbol, keyed by the caller's original spelling.
 * A symbol yahoo-finance2 couldn't resolve (network failure, unknown ticker,
 * no last price, or only a stale one) is simply absent from the map — callers
 * fall back to the fundamentals-api chain for anything missing, never a
 * fabricated price. */
export async function fetchYahooQuotes(symbols: string[], now: Date = new Date()): Promise<Map<string, QuoteOut>> {
  const result = new Map<string, QuoteOut>();
  for (const [key, quote] of await fetchLiveYahooRaw(symbols, now)) {
    const mapped = toQuoteOut(key, quote);
    if (mapped) result.set(mapped.symbol, mapped);
  }
  return result;
}

/** Raw Yahoo quotes for many NSE symbols in one request per chunk — used by
 * the bulk screener-quote job (src/lib/screener/bulkQuotes.ts). Unlike
 * fetchYahooQuotes this keeps the whole payload (market cap, P/E, P/B,
 * dividend yield) and skips response validation, so one schema-drifted
 * ticker can't fail an entire 100-symbol chunk. A failed chunk yields [] —
 * those symbols just keep their previous values until the next run. */
export async function fetchYahooQuoteChunk(symbols: string[]): Promise<Record<string, unknown>[]> {
  try {
    const result = await yahooFinance.quote(symbols.map(toYahooSymbol), {}, { validateResult: false, ...yahooCallOptions() });
    return Array.isArray(result) ? (result as Record<string, unknown>[]) : [];
  } catch {
    return [];
  }
}

/** Raw quotes for Yahoo tickers used verbatim (e.g. `^CNXIT` sector indices), unlike fetchYahooQuoteChunk which
 * appends `.NS`. A ticker that fails to resolve is absent from the result. */
export async function fetchYahooTickerQuotes(tickers: readonly string[]): Promise<Record<string, unknown>[]> {
  try {
    const result = await yahooFinance.quote([...tickers], {}, { validateResult: false, ...yahooCallOptions() });
    return Array.isArray(result) ? (result as Record<string, unknown>[]) : [];
  } catch {
    return [];
  }
}

const PERIOD_DAYS: Record<PricePeriod, number> = {
  '1mo': 31,
  '6mo': 186,
  '1y': 366,
  '5y': 1831,
};

/** Historical OHLCV for a tracked index, via yahoo-finance2's `chart()`.
 * Indices have no Postgres-backed price history — fundamentals-api's own
 * /indices route serves live quotes only, never caching to Postgres (see
 * its docstring) — so this fetches directly from Yahoo instead of proxying
 * through fundamentals-api. Shaped identically to `PricePointOut`, newest
 * first (matching /companies/{symbol}/prices' contract), so the existing
 * toRangeSeries()/LineChart machinery works unmodified. Returns [] (never
 * throws) on any failure — same "no data, not a crash" contract as the rest
 * of this module. */
export async function fetchIndexHistory(name: string, period: PricePeriod): Promise<PricePointOut[]> {
  const symbol = toYahooSymbol(name);
  const period1 = new Date(Date.now() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000);
  try {
    const result = await yahooFinance.chart(symbol, { period1, interval: '1d' }, yahooCallOptions());
    return result.quotes
      .filter((q) => q.close !== null)
      .map((q) => ({
        trade_date: q.date.toISOString().slice(0, 10),
        open: q.open == null ? null : String(q.open),
        high: q.high == null ? null : String(q.high),
        low: q.low == null ? null : String(q.low),
        close: q.close == null ? null : String(q.close),
        volume: q.volume,
        source_tier: 'yahoo_finance2',
      }))
      .reverse();
  } catch {
    return [];
  }
}
