import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { calls: [] as string[] };
vi.mock('@/lib/dashboard/stockAggregate', () => ({
  STOCK_AGGREGATE_SECTIONS: ['company', 'quote', 'ratios', 'shareholding', 'peers', 'documents', 'financials'],
  getStockAggregate: async (symbol: string) => {
    state.calls.push(symbol);
    if (symbol === 'DOWN') {
      const { DataServiceUnavailableError } = await import('@/lib/dashboard/dataServiceError');
      throw new DataServiceUnavailableError('/companies/DOWN');
    }
    return { symbol, found: true };
  },
}));

const { GET } = await import('./route');
const get = (ticker: string, qs = '') =>
  GET(new Request(`http://x/api/stock/t${qs}`), { params: Promise.resolve({ ticker }) });

beforeEach(() => {
  state.calls = [];
});

describe('GET /api/stock/[ticker]', () => {
  it('upper-cases a well-formed symbol before asking for it', async () => {
    const res = await get('tcs');
    expect(res.status).toBe(200);
    expect(state.calls).toEqual(['TCS']);
  });

  it('rejects a symbol that could change the upstream path with 400, without calling the service', async () => {
    const res = await get('../companies/master');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_ticker');
    expect(state.calls).toEqual([]);
  });

  it('answers 502, not 404, when the data service does not answer', async () => {
    const res = await get('down');
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('data_unavailable');
  });
});
