import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockIsHosted = vi.fn<() => boolean>();
const mockIsListedSymbol = vi.fn<(symbol: string) => Promise<boolean>>();
const mockFetchYahooQuotes = vi.fn();

vi.mock('@/lib/deployment-mode', () => ({
  isHosted: () => mockIsHosted(),
}));

vi.mock('@/lib/security/listedSymbol', () => ({
  isListedSymbol: (symbol: string) => mockIsListedSymbol(symbol),
}));

vi.mock('@/lib/dashboard/yahooQuote', () => ({
  fetchYahooQuotes: (symbols: string[]) => mockFetchYahooQuotes(symbols),
}));

import { GET } from './route';

function callGet(ticker: string) {
  return GET(new Request(`http://localhost/api/stock/${ticker}/live`), {
    params: Promise.resolve({ ticker }),
  });
}

describe('GET /api/stock/[ticker]/live', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsHosted.mockReturnValue(true);
    mockIsListedSymbol.mockResolvedValue(true);
  });

  it('rejects invalid ticker formats with 400', async () => {
    const res = await callGet('bad/ticker');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, data: null, error: 'invalid_ticker' });
    expect(mockIsListedSymbol).not.toHaveBeenCalled();
  });

  it('returns 404 when the symbol is not listed', async () => {
    mockIsListedSymbol.mockResolvedValue(false);
    const res = await callGet('NOPE123');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, data: null, error: 'unknown_symbol' });
    expect(mockFetchYahooQuotes).not.toHaveBeenCalled();
  });

  it('returns 502 when Yahoo returns no quote', async () => {
    mockFetchYahooQuotes.mockResolvedValue(new Map());
    const res = await callGet('TCS');
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ success: false, data: null, error: 'quote_unavailable' });
  });

  it('returns 200 with numeric quote fields and shared CDN cache header', async () => {
    mockFetchYahooQuotes.mockResolvedValue(
      new Map([
        [
          'INFY',
          {
            symbol: 'INFY',
            price: '1850.5',
            prev_close: '1830.0',
            change_pct: '1.12',
            as_of: '2026-12-27T04:00:00Z',
          },
        ],
      ])
    );

    const res = await callGet('infy');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, s-maxage=5, stale-while-revalidate=10');
    const body = (await res.json()) as {
      success: boolean;
      data: { symbol: string; price: number; prevClose: number | null; changePct: number | null; asOf: string };
      error: null;
    };
    expect(body.success).toBe(true);
    expect(body.error).toBeNull();
    expect(body.data.symbol).toBe('INFY');
    expect(body.data.price).toBe(1850.5);
    expect(body.data.prevClose).toBe(1830);
    expect(body.data.changePct).toBe(1.12);
    expect(body.data.asOf).toBe('2026-12-27T04:00:00Z');
  });
});
