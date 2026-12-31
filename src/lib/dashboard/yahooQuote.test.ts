import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const quoteMock = vi.fn();
const chartMock = vi.fn();
const moduleFetches: string[] = [];

vi.mock('yahoo-finance2', () => ({
  default: class {
    quote(symbol: string | string[], _query?: unknown, moduleOptions?: { fetch?: unknown }) {
      moduleFetches.push(typeof moduleOptions?.fetch);
      return quoteMock(symbol);
    }
    chart(symbol: string, options: unknown) {
      return chartMock(symbol, options);
    }
  },
}));

const { fetchYahooQuotes, fetchIndexHistory, isTrackedIndexName, TRACKED_INDEX_NAMES } = await import(
  './yahooQuote'
);

beforeEach(() => {
  quoteMock.mockReset();
  chartMock.mockReset();
  moduleFetches.length = 0;
});
afterEach(() => vi.clearAllMocks());

describe('fetchYahooQuotes for SME stocks', () => {
  const NOW = new Date('2026-11-17T09:00:00Z');
  const fresh = (price: number) => ({ regularMarketPrice: price, regularMarketTime: new Date('2026-11-17T08:47:31Z') });
  const dead = (price: number) => ({ regularMarketPrice: price, regularMarketTime: new Date('2024-07-23T20:00:00Z') });

  it('uses the series-suffixed ticker when the plain one is a dead line (Oriana: 2,077.8 stale vs 212.15 live)', async () => {
    quoteMock.mockImplementation(async (t: string) => (t === 'ORIANA.NS' ? dead(2077.8) : t === 'ORIANA-SM.NS' ? fresh(212.15) : undefined));
    const result = await fetchYahooQuotes(['ORIANA'], NOW);
    expect(result.get('ORIANA')?.price).toBe('212.15');
  });

  it('tries the ST series too, and returns nothing rather than a stale price', async () => {
    quoteMock.mockImplementation(async (t: string) => (t === 'HGSINDIALT-ST.NS' ? fresh(230) : t === 'HGSINDIALT.NS' ? dead(10) : undefined));
    expect((await fetchYahooQuotes(['HGSINDIALT'], NOW)).get('HGSINDIALT')?.price).toBe('230');
    quoteMock.mockImplementation(async () => dead(10));
    expect((await fetchYahooQuotes(['GONE'], NOW)).has('GONE')).toBe(false);
  });

  it('does not look further when the plain ticker is live (the main board costs one call)', async () => {
    quoteMock.mockResolvedValue(fresh(1400));
    await fetchYahooQuotes(['RELIANCE'], NOW);
    expect(quoteMock).toHaveBeenCalledTimes(1);
  });
});

describe('fetchYahooQuotes', () => {
  it('maps a normal quote to QuoteOut, using the .NS suffix for an equity symbol', async () => {
    quoteMock.mockResolvedValue({
      regularMarketPrice: 1400.5,
      regularMarketPreviousClose: 1350.25,
      regularMarketChangePercent: 3.72,
      fiftyTwoWeekHigh: 1600,
      fiftyTwoWeekLow: 1100,
      regularMarketTime: new Date('2026-09-12T10:00:00Z'),
    });

    const result = await fetchYahooQuotes(['RELIANCE'], new Date('2026-09-13T00:00:00Z'));
    expect(quoteMock).toHaveBeenCalledWith('RELIANCE.NS');
    const quote = result.get('RELIANCE');
    expect(quote).toEqual({
      symbol: 'RELIANCE',
      price: '1400.5',
      prev_close: '1350.25',
      change_pct: '3.72',
      week52_high: '1600',
      week52_low: '1100',
      as_of: '2026-09-12T10:00:00.000Z',
      source_tier: 'yahoo_finance2',
    });
  });

  it('resolves a tracked index name to its ^ ticker', async () => {
    quoteMock.mockResolvedValue({ regularMarketPrice: 24500 });
    await fetchYahooQuotes(['NIFTY 50']);
    expect(quoteMock).toHaveBeenCalledWith('^NSEI');
  });

  it('claims no time when Yahoo gives none, and keeps the price (#1053)', async () => {
    quoteMock.mockResolvedValue({ regularMarketPrice: 100 });
    const quote = (await fetchYahooQuotes(['X'])).get('X');
    expect(quote?.price).toBe('100');
    expect(quote?.as_of).toBeNull();
  });

  it('reads a time given as epoch seconds, and treats an unreadable one as none', async () => {
    quoteMock.mockResolvedValue({ regularMarketPrice: 100, regularMarketTime: Date.parse('2026-09-12T10:00:00Z') / 1000 });
    expect((await fetchYahooQuotes(['X'], new Date('2026-09-13T00:00:00Z'))).get('X')?.as_of).toBe('2026-09-12T10:00:00.000Z');
    quoteMock.mockResolvedValue({ regularMarketPrice: 100, regularMarketTime: new Date('nonsense') });
    expect((await fetchYahooQuotes(['Y'])).get('Y')?.as_of).toBeNull();
  });

  it('omits a symbol with no last price — never a fabricated price', async () => {
    quoteMock.mockResolvedValue({ regularMarketPrice: undefined });
    const result = await fetchYahooQuotes(['GHOST']);
    expect(result.has('GHOST')).toBe(false);
  });

  it('null change_pct/prev_close when missing, without failing the whole quote', async () => {
    quoteMock.mockResolvedValue({ regularMarketPrice: 100 });
    const result = await fetchYahooQuotes(['X']);
    const quote = result.get('X');
    expect(quote?.prev_close).toBeNull();
    expect(quote?.change_pct).toBeNull();
  });

  it('one rejected symbol does not fail the others in the same batch', async () => {
    quoteMock.mockImplementation((symbol: string) => {
      if (symbol.startsWith('BOOM')) return Promise.reject(new Error('upstream 503'));
      return Promise.resolve({ regularMarketPrice: 500 });
    });

    const result = await fetchYahooQuotes(['BOOM', 'OK']);
    expect(result.has('BOOM')).toBe(false);
    expect(result.get('OK')?.price).toBe('500');
  });
});

describe('fetchYahooQuotes batching and timeouts (#680)', () => {
  const live = (symbol: string, price: number) => ({ symbol, regularMarketPrice: price, regularMarketTime: new Date() });

  it('asks for several symbols in one request, indices included, and keeps the requested order', async () => {
    quoteMock.mockResolvedValue([live('TCS.NS', 3000), live('^NSEI', 24500), live('RELIANCE.NS', 1400)]);
    const result = await fetchYahooQuotes(['RELIANCE', 'NIFTY 50', 'TCS']);
    expect(quoteMock).toHaveBeenCalledTimes(1);
    expect(quoteMock).toHaveBeenCalledWith(['RELIANCE.NS', '^NSEI', 'TCS.NS']);
    expect([...result.keys()]).toEqual(['RELIANCE', 'NIFTY 50', 'TCS']);
    expect(result.get('NIFTY 50')?.price).toBe('24500');
  });

  it('looks up on its own only what the batch did not answer with a live price', async () => {
    quoteMock.mockImplementation(async (t: string | string[]) => {
      if (Array.isArray(t)) return [live('TCS.NS', 3000), { symbol: 'ORIANA.NS', regularMarketPrice: 9, regularMarketTime: new Date('2024-01-01') }];
      return t === 'ORIANA-SM.NS' ? live(t, 212) : undefined;
    });
    const result = await fetchYahooQuotes(['TCS', 'ORIANA']);
    expect(result.get('ORIANA')?.price).toBe('212');
    expect(quoteMock).not.toHaveBeenCalledWith('TCS.NS');
  });

  it('still answers symbol by symbol when the batch fails', async () => {
    quoteMock.mockImplementation(async (t: string | string[]) => {
      if (Array.isArray(t)) throw new Error('one bad ticker');
      return live(t, 500);
    });
    expect((await fetchYahooQuotes(['A', 'B'])).size).toBe(2);
  });

  it('gives every call a fetch that can time out', async () => {
    quoteMock.mockResolvedValue(undefined);
    await fetchYahooQuotes(['A', 'B']);
    expect(moduleFetches.length).toBeGreaterThan(0);
    expect(new Set(moduleFetches)).toEqual(new Set(['function']));
  });
});

describe('isTrackedIndexName / TRACKED_INDEX_NAMES', () => {
  it('recognizes all 4 tracked index names, case-insensitively', () => {
    expect(TRACKED_INDEX_NAMES.sort()).toEqual(
      ['INDIA VIX', 'NIFTY 50', 'NIFTY BANK', 'SENSEX'].sort()
    );
    expect(isTrackedIndexName('nifty 50')).toBe(true);
    expect(isTrackedIndexName('Sensex')).toBe(true);
  });

  it('rejects a name that is not a tracked index', () => {
    expect(isTrackedIndexName('RELIANCE')).toBe(false);
    expect(isTrackedIndexName('NIFTY NEXT 50')).toBe(false);
  });
});

describe('fetchIndexHistory', () => {
  it('maps chart() quotes to PricePointOut, newest first', async () => {
    chartMock.mockResolvedValue({
      quotes: [
        { date: new Date('2026-09-10'), open: 100, high: 105, low: 99, close: 104, volume: 1000 },
        { date: new Date('2026-09-11'), open: 104, high: 108, low: 103, close: 107, volume: 1200 },
      ],
    });

    const points = await fetchIndexHistory('NIFTY 50', '1mo');
    expect(chartMock).toHaveBeenCalledWith('^NSEI', expect.objectContaining({ interval: '1d' }));
    expect(points).toEqual([
      {
        trade_date: '2026-09-11',
        open: '104',
        high: '108',
        low: '103',
        close: '107',
        volume: 1200,
        source_tier: 'yahoo_finance2',
      },
      {
        trade_date: '2026-09-10',
        open: '100',
        high: '105',
        low: '99',
        close: '104',
        volume: 1000,
        source_tier: 'yahoo_finance2',
      },
    ]);
  });

  it('drops quotes with no close', async () => {
    chartMock.mockResolvedValue({
      quotes: [{ date: new Date('2026-09-10'), open: 100, high: 105, low: 99, close: null, volume: 1000 }],
    });
    expect(await fetchIndexHistory('SENSEX', '1mo')).toEqual([]);
  });

  it('returns [] (never throws) when chart() fails', async () => {
    chartMock.mockRejectedValue(new Error('upstream 503'));
    expect(await fetchIndexHistory('NIFTY 50', '1y')).toEqual([]);
  });
});
