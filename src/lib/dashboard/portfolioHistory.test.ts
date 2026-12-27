import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PricePointOut } from './fundamentalsApi';

const mockGetPrices = vi.fn<(symbol: string, period: string) => Promise<PricePointOut[]>>();

vi.mock('./fundamentalsApi', () => ({
  getPrices: (symbol: string, period: string) => mockGetPrices(symbol, period),
}));

import { getPortfolioValueHistories } from './portfolioHistory';

function makeRows(dates: string[], base: number): PricePointOut[] {
  return dates.map((trade_date, i) => ({
    trade_date,
    open: String(base + i),
    high: String(base + i + 2),
    low: String(base + i - 1),
    close: String(base + i),
    volume: 1000,
    source_tier: 'tier2_yfinance',
  }));
}

describe('getPortfolioValueHistories', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty series for every period without fetching when positions are empty', async () => {
    const result = await getPortfolioValueHistories([]);
    expect(mockGetPrices).not.toHaveBeenCalled();
    expect(result).toEqual({
      '1mo': { v: [], l: [] },
      '6mo': { v: [], l: [] },
      '1y': { v: [], l: [] },
      '5y': { v: [], l: [] },
    });
  });

  it('fetches 5y prices once per holding and builds all four periods from that single fetch', async () => {
    const dates = ['2026-12-01', '2026-12-10', '2026-12-20'];
    mockGetPrices.mockImplementation(async (symbol) =>
      symbol === 'TCS' ? makeRows(dates, 4000) : makeRows(dates, 1500)
    );

    const result = await getPortfolioValueHistories([
      { symbol: 'TCS', quantity: 2 },
      { symbol: 'INFY', quantity: 3 },
    ]);

    expect(mockGetPrices).toHaveBeenCalledTimes(2);
    expect(mockGetPrices).toHaveBeenCalledWith('TCS', '5y');
    expect(mockGetPrices).toHaveBeenCalledWith('INFY', '5y');
    expect(Object.keys(result).sort()).toEqual(['1mo', '1y', '5y', '6mo']);
    expect(result['5y'].v).toEqual([2 * 4000 + 3 * 1500, 2 * 4001 + 3 * 1501, 2 * 4002 + 3 * 1502]);
    expect(result['1mo'].v).toEqual(result['5y'].v);
    expect(result['6mo'].v).toEqual(result['5y'].v);
    expect(result['1y'].v).toEqual(result['5y'].v);
  });
});
