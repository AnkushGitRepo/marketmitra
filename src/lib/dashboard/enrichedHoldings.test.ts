import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { failList: false };
vi.mock('@/lib/holdings', () => ({
  listHoldings: async () => {
    if (state.failList) throw new Error('mongo down');
    return [{ id: '1', userId: 'u', symbol: 'TCS', quantity: 2, avgPrice: 100 }];
  },
}));
vi.mock('./fundamentalsApi', () => ({
  getCompany: async () => ({ name: 'Tata Consultancy', sector: 'IT' }),
  getQuotes: async () => [{ symbol: 'TCS', price: '110', prev_close: '100', change_pct: '9.5', week52_low: null, week52_high: null }],
}));

const { loadEnrichedHoldings, getEnrichedHoldings } = await import('./enrichedHoldings');

beforeEach(() => {
  state.failList = false;
});

describe('loadEnrichedHoldings', () => {
  it('merges a quote and a company into each holding', async () => {
    const rows = await loadEnrichedHoldings('u');
    expect(rows?.[0]).toMatchObject({ symbol: 'TCS', name: 'Tata Consultancy', ltp: 110, dayChange: 10, dayChangePct: 10 });
  });

  it('answers null, not an empty list, when the holdings cannot be read, so a page can say so', async () => {
    state.failList = true;
    expect(await loadEnrichedHoldings('u')).toBeNull();
    expect(await getEnrichedHoldings('u')).toEqual([]);
  });
});
