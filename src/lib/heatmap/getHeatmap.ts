import { getCompany, getPrices, getQuotes } from '@/lib/dashboard/fundamentalsApi';
import { getRecentCandles } from '@/lib/dashboard/yahooCandles';
import { quoteTime } from '@/lib/dashboard/quoteFreshness';
import { fetchLiveYahooRaw } from '@/lib/dashboard/yahooQuote';
import { createTtlCache } from '@/lib/markets/ttlCache';
import { NIFTY50_SYMBOLS } from '@/lib/markets/marketPulse';
import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { groupMembers } from './groups';
import { computeMetrics, type DayPoint, type LiveQuote } from './metrics';
import type { Heatmap, HeatmapTile, Universe } from './types';

interface Position {
  readonly symbol: string;
  readonly quantity: number | null;
}

const GROUP_TTL_MS = 5 * 60_000;
/** After this, companies still waiting are shown without history, so the page never times out on a large portfolio. */
const HISTORY_BUDGET_MS = 25_000;
/** Enough calendar days to hold four trading hours across a long weekend. */
const CANDLE_DAYS = 6;
const groupCache = createTtlCache<Heatmap>(GROUP_TTL_MS);

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Yahoo first; what it cannot price live (BSE-only lines) comes from the data service with price and change only. */
async function quotesFor(symbols: readonly string[], now: Date): Promise<Map<string, Record<string, unknown>>> {
  const live = await fetchLiveYahooRaw(symbols, now);
  const missing = symbols.map((s) => s.trim().toUpperCase()).filter((s) => !live.has(s));
  const fallback = missing.length > 0 ? await getQuotes(missing).catch(() => []) : [];
  const rows = fallback.map((q) => [
    q.symbol.toUpperCase(),
    { regularMarketPrice: Number(q.price), regularMarketChangePercent: q.change_pct === null ? undefined : Number(q.change_pct) },
  ] as const);
  return new Map([...rows, ...live]);
}

/** Null when the service could not be asked, which is not the same as a company with no history. */
async function historyFor(symbol: string): Promise<DayPoint[] | null> {
  const points = await getPrices(symbol, '1y').catch(() => null);
  return (
    points?.flatMap((p) => {
      const close = p.close === null ? NaN : Number(p.close);
      return Number.isFinite(close) ? [{ date: p.trade_date.slice(0, 10), close, volume: p.volume }] : [];
    }) ?? null
  );
}

function within<T>(work: Promise<T>, deadline: AbortSignal): Promise<T | null> {
  if (deadline.aborted) return Promise.resolve(null);
  return Promise.race([work, new Promise<null>((resolve) => deadline.addEventListener('abort', () => resolve(null), { once: true }))]);
}

interface Built {
  readonly tile: HeatmapTile;
  readonly complete: boolean;
}

/** Null when Yahoo could not be asked. */
const quarterHoursFor = (symbol: string): Promise<number[] | null> =>
  getRecentCandles(symbol, '15m', CANDLE_DAYS).then(
    (bars) => bars.map((b) => b.close),
    () => null
  );

async function tileFor({ symbol, quantity }: Position, raw: Record<string, unknown> | undefined, now: Date, deadline: AbortSignal, intraday: boolean): Promise<Built | null> {
  const price = num(raw?.regularMarketPrice);
  if (!raw || price === null || price <= 0) return null;
  const quote: LiveQuote = {
    price,
    changePct: num(raw.regularMarketChangePercent),
    volume: num(raw.regularMarketVolume),
    high: num(raw.regularMarketDayHigh),
    low: num(raw.regularMarketDayLow),
    marketCap: num(raw.marketCap),
    sessionDate: quoteTime(raw)?.toISOString().slice(0, 10) ?? null,
  };
  const [company, history, candles] = await Promise.all([
    within(getCompany(symbol).catch(() => null), deadline),
    within(historyFor(symbol), deadline),
    intraday ? within(quarterHoursFor(symbol), deadline) : Promise.resolve<number[]>([]),
  ]);
  const name = typeof raw.longName === 'string' ? raw.longName : (company?.name ?? symbol);
  const tile = { symbol, name, sector: company?.sector ?? 'Other', price, metrics: computeMetrics(quote, history ?? [], quantity, now, candles ?? []) };
  return { tile, complete: history !== null && candles !== null };
}

async function build(universe: Universe, positions: readonly Position[], now: Date, intraday: boolean): Promise<Heatmap> {
  const quotes = positions.length > 0 ? await quotesFor(positions.map((p) => p.symbol), now) : new Map<string, Record<string, unknown>>();
  const deadline = AbortSignal.timeout(HISTORY_BUDGET_MS);
  const built = await mapWithConcurrency(positions, DATA_SERVICE_CONCURRENCY, (p) => tileFor(p, quotes.get(p.symbol.trim().toUpperCase()), now, deadline, intraday));
  return {
    universe,
    tiles: built.flatMap((b) => (b ? [b.tile] : [])),
    missing: positions.filter((_, i) => built[i] === null).map((p) => p.symbol),
    partial: built.some((b) => b !== null && !b.complete),
    asOf: now.toISOString(),
  };
}

/** Carries an incomplete result past the cache, so a short outage is not held for five minutes. */
class Incomplete extends Error {
  constructor(readonly map: Heatmap) {
    super('Incomplete heatmap');
  }
}

/** `holdings` are the signed-in user's; they are ignored for any other universe, which is cached and the same for everyone. */
export async function getHeatmap(universe: Universe, holdings: readonly { symbol: string; quantity: number }[], now: Date = new Date(), intraday = false): Promise<Heatmap> {
  if (universe === 'holdings') return build(universe, holdings, now, intraday);
  try {
    return await groupCache.get(`${universe}:${intraday}`, async () => {
      const members = universe === 'nifty50' ? NIFTY50_SYMBOLS : await groupMembers(universe);
      const map = await build(universe, members.map((symbol) => ({ symbol, quantity: null })), now, intraday);
      if (map.tiles.length === 0) throw new Error('No quotes came back');
      if (map.partial) throw new Incomplete(map);
      return map;
    });
  } catch (err) {
    if (err instanceof Incomplete) return err.map;
    throw err;
  }
}
