import { beforeEach, describe, expect, it, vi } from 'vitest';

const chunk = vi.fn();
const tickers = vi.fn();
vi.mock('@/lib/dashboard/yahooQuote', () => ({ fetchYahooQuoteChunk: chunk, fetchYahooTickerQuotes: tickers }));

const { getMarketOverview } = await import('./marketOverview');

describe('getMarketOverview', () => {
  beforeEach(() => {
    chunk.mockResolvedValue([]);
    tickers.mockResolvedValue([]);
  });

  it('does not cache an answer in which both Yahoo batches failed', async () => {
    expect((await getMarketOverview()).breadth).toBeNull();
    chunk.mockResolvedValue(Array.from({ length: 50 }, () => ({ regularMarketChangePercent: 1 })));
    expect((await getMarketOverview()).breadth?.advances).toBe(50);
  });
});
