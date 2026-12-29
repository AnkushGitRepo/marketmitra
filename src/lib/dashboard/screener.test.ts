import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getJsonMock = vi.fn();

vi.mock('./fundamentalsApi', () => ({ getJson: getJsonMock }));

const { runScreenerPage, getScreenerFacets } = await import('./screener');

beforeEach(() => {
  getJsonMock.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe('getScreenerFacets', () => {
  it('returns empty arrays (never throws) when the call fails', async () => {
    getJsonMock.mockResolvedValue(null);
    expect(await getScreenerFacets()).toEqual({ sectors: [], industries: [] });
  });

  it('returns the facets unchanged on success', async () => {
    const facets = { sectors: ['IT'], industries: ['Software'] };
    getJsonMock.mockResolvedValue(facets);
    expect(await getScreenerFacets()).toBe(facets);
  });
});

describe('runScreenerPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the rows and the total from the header', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ symbol: 'TCS' }]), { headers: { 'x-total-count': '40' } })));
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
    const fetchMock = vi.fn(async () => new Response('[]', { headers: { 'x-total-count': '0' } }));
    vi.stubGlobal('fetch', fetchMock);
    await runScreenerPage({ pe_min: undefined, pe_max: 20, sector: 'Information Technology' });
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toMatch(/\/screener\?pe_max=20&sector=Information\+Technology$/);
  });
});
