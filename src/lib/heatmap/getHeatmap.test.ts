import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getHeatmap } from './getHeatmap';
import { fetchYahooQuoteChunk } from '@/lib/dashboard/yahooQuote';
import { getCompany, getPrices } from '@/lib/dashboard/fundamentalsApi';

vi.mock('@/lib/dashboard/yahooQuote', () => ({ fetchYahooQuoteChunk: vi.fn() }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getCompany: vi.fn(), getPrices: vi.fn() }));

const now = new Date('2027-03-15T10:00:00Z');

beforeEach(() => {
  vi.mocked(fetchYahooQuoteChunk).mockResolvedValue([{ symbol: 'TCS.NS', longName: 'Tata Consultancy', regularMarketPrice: 100, regularMarketChangePercent: 1.5 }]);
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
  });

  it('asks for nothing when there are no holdings', async () => {
    vi.mocked(fetchYahooQuoteChunk).mockClear();
    expect((await getHeatmap('holdings', [], now)).tiles).toEqual([]);
    expect(fetchYahooQuoteChunk).not.toHaveBeenCalled();
  });
});
