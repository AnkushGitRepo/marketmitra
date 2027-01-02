import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getHeatmap } from './getHeatmap';
import { fetchLiveYahooRaw } from '@/lib/dashboard/yahooQuote';
import { getRecentCandles } from '@/lib/dashboard/yahooCandles';
import { getCompany, getPrices, getQuotes } from '@/lib/dashboard/fundamentalsApi';

vi.mock('@/lib/dashboard/yahooCandles', () => ({ getRecentCandles: vi.fn() }));
vi.mock('@/lib/dashboard/yahooQuote', () => ({ fetchLiveYahooRaw: vi.fn() }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getCompany: vi.fn(), getPrices: vi.fn(), getQuotes: vi.fn() }));

const now = new Date('2027-03-15T10:00:00Z');

beforeEach(() => {
  vi.mocked(fetchLiveYahooRaw).mockResolvedValue(new Map([['TCS', { longName: 'Tata Consultancy', regularMarketPrice: 100, regularMarketChangePercent: 1.5 }]]));
  vi.mocked(getQuotes).mockResolvedValue([]);
  vi.mocked(getCompany).mockResolvedValue({ symbol: 'TCS', name: 'TCS', sector: 'IT', industry: null, about: null, source_tier: null });
  vi.mocked(getPrices).mockRejectedValue(new Error('down'));
});

describe('getHeatmap', () => {
  it('builds a tile per priced holding and names the ones without a price', async () => {
    const map = await getHeatmap('holdings', [{ symbol: 'TCS', quantity: 2 }, { symbol: 'NOPRICE', quantity: 1 }], now);
    expect(map.tiles).toHaveLength(1);
    expect(map.tiles[0]).toMatchObject({ symbol: 'TCS', name: 'Tata Consultancy', sector: 'IT', price: 100 });
    expect(map.tiles[0].metrics).toMatchObject({ value: 200, changeD: 1.5, perfW: null });
    expect(map.missing).toEqual(['NOPRICE']);
    expect(map.partial).toBe(true);
  });

  it('falls back to the data service for a line Yahoo cannot price live', async () => {
    vi.mocked(getQuotes).mockResolvedValue([{ symbol: 'BSEONLY', price: '50', prev_close: null, change_pct: '2', week52_high: null, week52_low: null, as_of: null, source_tier: 't' }]);
    const map = await getHeatmap('holdings', [{ symbol: 'BSEONLY', quantity: 4 }], now);
    expect(map.tiles[0].metrics).toMatchObject({ value: 200, changeD: 2, marketCap: null });
  });

  it('loads candles only when an intraday colour needs them', async () => {
    vi.mocked(getRecentCandles).mockClear().mockResolvedValue(Array.from({ length: 5 }, () => ({ time: '0', open: 80, high: 80, low: 80, close: 80, volume: 0 })));
    await getHeatmap('holdings', [{ symbol: 'TCS', quantity: 1 }], now);
    expect(getRecentCandles).not.toHaveBeenCalled();
    const map = await getHeatmap('holdings', [{ symbol: 'TCS', quantity: 1 }], now, true);
    expect(map.tiles[0].metrics.change1h).toBeCloseTo(25);
  });

  it('asks for nothing when there are no holdings', async () => {
    vi.mocked(fetchLiveYahooRaw).mockClear();
    expect((await getHeatmap('holdings', [], now)).tiles).toEqual([]);
    expect(fetchLiveYahooRaw).not.toHaveBeenCalled();
  });
});
