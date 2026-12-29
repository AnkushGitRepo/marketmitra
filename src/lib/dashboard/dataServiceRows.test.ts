import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./yahooQuote', () => ({ fetchYahooQuotes: vi.fn(async () => new Map()) }));

const { getIndices, getQuotesWithStatus } = await import('./fundamentalsApi');
const { getIposOrNull } = await import('./iposApi');

const serve = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))));
const index = { name: 'NIFTY 50', value: '25000', change: '10', change_pct: '0.04', spark: [1, 2] };
const quote = { symbol: 'TCS', price: '3000', source_tier: 'tier1_nse_bse' };
const ipo = { slug: 'a', name: 'A', gmp: 5, open_date: null, close_date: null, status: 'upcoming' };

beforeEach(() => serve([]));
afterEach(() => vi.unstubAllGlobals());

describe('data service responses are checked before use', () => {
  it('drops a malformed index row and keeps the rest', async () => {
    serve([index, { name: 'SENSEX', spark: null }, null]);
    expect(await getIndices()).toEqual([index]);
  });

  it('answers null for indices when the body is not a list, or no row is readable', async () => {
    serve({ detail: 'error' });
    expect(await getIndices()).toBeNull();
    serve([{ nope: 1 }]);
    expect(await getIndices()).toBeNull();
  });

  it('drops a quote with no symbol instead of failing the whole batch', async () => {
    serve([{ price: '1' }, quote]);
    expect(await getQuotesWithStatus(['TCS'])).toEqual({ quotes: [quote], fallbackFailed: false });
  });

  it('reports the quote fallback as failed when its body is not a list', async () => {
    serve({ detail: 'error' });
    expect(await getQuotesWithStatus(['TCS'])).toEqual({ quotes: [], fallbackFailed: true });
  });

  it('drops an IPO row without a slug and blanks a GMP that is not a number', async () => {
    serve([ipo, { ...ipo, slug: 'b', gmp: 'n/a' }, { name: 'no slug' }]);
    expect((await getIposOrNull())?.map((i) => [i.slug, i.gmp])).toEqual([['a', 5], ['b', null]]);
  });

  it('treats an unreadable IPO body as an outage, and an empty list as empty', async () => {
    serve({ detail: 'error' });
    expect(await getIposOrNull()).toBeNull();
    serve([]);
    expect(await getIposOrNull()).toEqual([]);
  });
});
