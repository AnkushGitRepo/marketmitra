import { describe, expect, it, vi } from 'vitest';

// A quote without a day change must say so, not read as a flat 0.00% day (#715).
const state = vi.hoisted(() => ({ quotes: [] as Record<string, unknown>[] }));

vi.mock('./fundamentalsApi', () => ({
  getCompany: async () => null,
  getQuotes: async () => state.quotes,
}));

const { getQuote, getQuotes, getTopMovers } = await import('./quotes');

const quote = (symbol: string, prev: number | null, pct: number | null) => ({ symbol, price: '110', prev_close: prev, change_pct: pct });

describe('day change', () => {
  it('is null when neither the percentage nor the previous close is known', async () => {
    state.quotes = [quote('AAA', null, null)];
    expect((await getQuotes(['AAA']))[0]).toMatchObject({ price: 110, change: null, changePct: null });
    expect(await getQuote('AAA')).toMatchObject({ change: null, changePct: null });
  });

  it('is worked out from the previous close when only the percentage is missing', async () => {
    state.quotes = [quote('AAA', 100, null)];
    expect((await getQuotes(['AAA']))[0]).toMatchObject({ change: 10, changePct: 10 });
  });

  it('keeps a real flat day as zero', async () => {
    state.quotes = [quote('AAA', 110, 0)];
    expect((await getQuotes(['AAA']))[0]).toMatchObject({ change: 0, changePct: 0 });
  });

  it('leaves a quote with no day change out of the movers', async () => {
    state.quotes = [quote('RELIANCE', null, null), quote('TCS', 100, 10)];
    const { gainers, losers } = await getTopMovers();
    expect(gainers.map((q) => q.symbol)).toEqual(['TCS']);
    expect(losers).toEqual([]);
  });
});
