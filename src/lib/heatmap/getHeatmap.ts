import { getCompany, getPrices } from '@/lib/dashboard/fundamentalsApi';
import { fetchYahooQuoteChunk } from '@/lib/dashboard/yahooQuote';
import { createTtlCache } from '@/lib/markets/ttlCache';
import { NIFTY50_SYMBOLS } from '@/lib/markets/marketPulse';
import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { computeMetrics, type DayPoint, type LiveQuote } from './metrics';
import type { Heatmap, HeatmapTile, Universe } from './types';

interface Position {
  readonly symbol: string;
  readonly quantity: number | null;
}

const QUOTE_CHUNK = 100;
const NIFTY_TTL_MS = 5 * 60_000;
const niftyCache = createTtlCache<Heatmap>(NIFTY_TTL_MS);

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bare = (ticker: string): string => ticker.replace(/\.(NS|BO)$/i, '').toUpperCase();

async function quotesFor(symbols: readonly string[]): Promise<Map<string, Record<string, unknown>>> {
  const chunks = Array.from({ length: Math.ceil(symbols.length / QUOTE_CHUNK) }, (_, i) => symbols.slice(i * QUOTE_CHUNK, (i + 1) * QUOTE_CHUNK));
  const rows = (await Promise.all(chunks.map((c) => fetchYahooQuoteChunk(c)))).flat();
  return new Map(rows.map((r) => [bare(String(r.symbol)), r]));
}

async function historyFor(symbol: string): Promise<DayPoint[]> {
  const points = await getPrices(symbol, '1y').catch(() => null);
  return (points ?? []).flatMap((p) => {
    const close = p.close === null ? NaN : Number(p.close);
    return Number.isFinite(close) ? [{ date: p.trade_date.slice(0, 10), close, volume: p.volume }] : [];
  });
}

async function tileFor({ symbol, quantity }: Position, raw: Record<string, unknown> | undefined, now: Date): Promise<HeatmapTile | null> {
  const price = num(raw?.regularMarketPrice);
  if (!raw || price === null || price <= 0) return null;
  const quote: LiveQuote = {
    price,
    changePct: num(raw.regularMarketChangePercent),
    volume: num(raw.regularMarketVolume),
    high: num(raw.regularMarketDayHigh),
    low: num(raw.regularMarketDayLow),
    marketCap: num(raw.marketCap),
  };
  const [company, history] = await Promise.all([getCompany(symbol).catch(() => null), historyFor(symbol)]);
  const name = typeof raw.longName === 'string' ? raw.longName : (company?.name ?? symbol);
  return { symbol, name, sector: company?.sector ?? 'Other', price, metrics: computeMetrics(quote, history, quantity, now) };
}

async function build(universe: Universe, positions: readonly Position[], now: Date): Promise<Heatmap> {
  const quotes = positions.length > 0 ? await quotesFor(positions.map((p) => p.symbol)) : new Map<string, Record<string, unknown>>();
  const built = await mapWithConcurrency(positions, DATA_SERVICE_CONCURRENCY, (p) => tileFor(p, quotes.get(p.symbol.toUpperCase()), now));
  return {
    universe,
    tiles: built.filter((t): t is HeatmapTile => t !== null),
    missing: positions.filter((_, i) => built[i] === null).map((p) => p.symbol),
    asOf: now.toISOString(),
  };
}

/** `holdings` are the signed-in user's; they are ignored for an index, which is cached and the same for everyone. */
export async function getHeatmap(universe: Universe, holdings: readonly { symbol: string; quantity: number }[], now: Date = new Date()): Promise<Heatmap> {
  if (universe === 'holdings') return build(universe, holdings, now);
  return niftyCache.get(universe, async () => {
    const map = await build(universe, NIFTY50_SYMBOLS.map((symbol) => ({ symbol, quantity: null })), now);
    // Thrown so that an outage is not held for five minutes.
    if (map.tiles.length === 0) throw new Error('No quotes came back');
    return map;
  });
}
