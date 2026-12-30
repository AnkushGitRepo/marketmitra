import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getJsonMock = vi.fn();

vi.mock('./fundamentalsApi', () => ({ getJson: getJsonMock }));

const { runScreenerPage, getScreenerFacets, getScreenerStats } = await import('./screener');

const ROW = {
  symbol: 'TCS', name: 'Tata Consultancy Services', sector: null, industry: null, market_cap: 1, current_price: 1, pe: 15,
  book_value: null, pb: null, dividend_yield: null, roce: null, roe: null, face_value: null, debt_to_equity: null,
  sales_growth_3y_cagr: null, profit_growth_3y_cagr: null, fetch_status: 'ok', source_tier: 'tier3_screener_bulk',
  fetched_at: '2026-09-13T02:00:00Z',
};
const answer = (body: unknown, total = 1) =>
  vi.fn(async () => new Response(JSON.stringify(body), { headers: { 'x-total-count': String(total) } }));

beforeEach(() => {
  getJsonMock.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe('getScreenerFacets', () => {
  it('marks the empty lists unavailable (never throws) when the call fails', async () => {
    getJsonMock.mockResolvedValue(null);
    expect(await getScreenerFacets()).toEqual({ sectors: [], industries: [], unavailable: true });
  });

  it('returns the facets unchanged on success', async () => {
    const facets = { sectors: ['IT'], industries: ['Software'] };
    getJsonMock.mockResolvedValue(facets);
    expect(await getScreenerFacets()).toStrictEqual(facets);
  });
});

describe('runScreenerPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the rows and the total from the header', async () => {
    vi.stubGlobal('fetch', answer([ROW], 40));
    const page = await runScreenerPage({});
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(40);
    expect(page.unavailable).toBeUndefined();
  });

  it('flags the backend as unavailable on a 5xx, so an outage is not read as "no matches"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 503 })));
    expect(await runScreenerPage({})).toEqual({ rows: [], total: 0, unavailable: true });
  });

  it('flags it unavailable when the request throws', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connect ECONNREFUSED'); }));
    expect(await runScreenerPage({})).toEqual({ rows: [], total: 0, unavailable: true });
  });

  it('does not flag a real empty result', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { headers: { 'x-total-count': '0' } })));
    expect(await runScreenerPage({})).toEqual({ rows: [], total: 0 });
  });

  it('sends only the provided filters to the service', async () => {
    const fetchMock = answer([], 0);
    vi.stubGlobal('fetch', fetchMock);
    await runScreenerPage({ pe_min: undefined, pe_max: 20, sector: 'Information Technology' });
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toMatch(/\/screener\?pe_max=20&sector=Information\+Technology$/);
  });

  it('accepts a row from an older service and keeps fields it does not know', async () => {
    vi.stubGlobal('fetch', answer([{ ...ROW, added_later: 1 }]));
    const page = await runScreenerPage({});
    expect(page.rows[0]).toMatchObject({ symbol: 'TCS', added_later: 1 });
  });

  it.each([
    ['not a list', { detail: 'nope' }],
    ['a row with a number sent as text', [{ ...ROW, pe: '15' }]],
    ['a row with no symbol', [{ ...ROW, symbol: undefined }]],
  ])('flags it unavailable when the reply is %s', async (_label, body) => {
    vi.stubGlobal('fetch', answer(body));
    expect(await runScreenerPage({})).toEqual({ rows: [], total: 0, unavailable: true });
  });
});

describe('a malformed reply to the other reads', () => {
  it('reads as no facets and no stats, not as data', async () => {
    getJsonMock.mockResolvedValue({ detail: 'nope' });
    expect(await getScreenerFacets()).toEqual({ sectors: [], industries: [], unavailable: true });
    expect(await getScreenerStats()).toBeNull();
  });
});
