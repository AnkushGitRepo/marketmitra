import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PricePointOut } from './fundamentalsApi';
import type { HistoryState } from './readerPrices';

const mockGetPrices = vi.fn<(symbol: string, period: string) => Promise<PricePointOut[] | null>>();
const states = new Map<string, HistoryState>();

vi.mock('./readerPrices', () => ({
  getPricesForReader: async (symbol: string, period: string) => ({
    rows: await mockGetPrices(symbol, period),
    state: states.get(symbol) ?? 'current',
  }),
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
    states.clear();
    // Periods are cut from today, and the price dates below are fixed (#1125).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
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

  it.each([
    'updating',
    'waiting',
    'not-updated',
  ] as const)('marks every range with the date the history runs to when a holding is %s (#1069)', async (state) => {
    states.set('INFY', state);
    mockGetPrices.mockImplementation(async (symbol) =>
      // newest first, as the service answers
      symbol === 'TCS' ? makeRows(['2026-12-20', '2026-12-01'], 4000) : makeRows(['2026-12-10', '2026-12-01'], 1500)
    );

    const result = await getPortfolioValueHistories([
      { symbol: 'TCS', quantity: 1 },
      { symbol: 'INFY', quantity: 1 },
    ]);

    for (const series of Object.values(result)) {
      expect(series.gaps?.outdated).toEqual({ until: '2026-12-10', state });
    }
  });

  it.each([
    [['updating', 'waiting'], 'waiting'],
    [['updating', 'not-updated'], 'not-updated'],
    [['waiting', 'not-updated'], 'waiting'],
  ] as const)('promises an update only when every outdated holding has one on its way: %j', async ([first, second], expected) => {
    states.set('TCS', first);
    states.set('INFY', second);
    mockGetPrices.mockResolvedValue(makeRows(['2026-12-10'], 100));

    const result = await getPortfolioValueHistories([
      { symbol: 'TCS', quantity: 1 },
      { symbol: 'INFY', quantity: 1 },
    ]);

    expect(result['5y'].gaps?.outdated?.state).toBe(expected);
  });

  it.each(['updating', 'not-updated'] as const)('does not mark the chart for a %s holding that has no history, and still names it', async (state) => {
    states.set('NEWCO', state);
    mockGetPrices.mockImplementation(async (symbol) => (symbol === 'NEWCO' ? [] : makeRows(['2026-12-20'], 100)));

    const result = await getPortfolioValueHistories([
      { symbol: 'TCS', quantity: 1 },
      { symbol: 'NEWCO', quantity: 1 },
    ]);

    expect(result['5y'].gaps).toEqual({ missing: ['NEWCO'] });
  });

  it('names a holding whose history could not be loaded as that', async () => {
    states.set('INFY', 'not-loaded');
    mockGetPrices.mockImplementation(async (symbol) => (symbol === 'INFY' ? null : makeRows(['2026-12-20'], 100)));

    const result = await getPortfolioValueHistories([
      { symbol: 'TCS', quantity: 1 },
      { symbol: 'INFY', quantity: 1 },
    ]);

    expect(result['5y'].gaps).toEqual({ missing: ['INFY'], notLoaded: ['INFY'] });
  });

  it('leaves current histories unmarked', async () => {
    mockGetPrices.mockResolvedValue(makeRows(['2026-12-20'], 100));
    const result = await getPortfolioValueHistories([{ symbol: 'TCS', quantity: 1 }]);
    expect(result['5y'].gaps).toBeUndefined();
  });
});
