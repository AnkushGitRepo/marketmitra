import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as facets } from './facets/route';
import { GET as nav } from './[code]/nav/route';
import { GET as peers } from './[code]/peers/route';
import { GET as list } from './route';

const CACHE = 'public, s-maxage=300, stale-while-revalidate=600';
const summary = { scheme_code: 120503, base_name: 'A Fund', fund_house: 'A Mutual Fund', category: 'Equity' };
const page = { total: 1, limit: 50, offset: 0, items: [summary] };
const options = { categories: ['Equity'], sub_categories: {}, fund_houses: ['A Mutual Fund'], nav_as_of: '2026-12-30' };

/** The data service, answering every read with `body`, or not at all. */
function service(body: unknown) {
  const fetch = vi.fn<(url: string) => Promise<Response>>(async () => {
    if (body === 'unreachable') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(body));
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const params = (code: string) => ({ params: Promise.resolve({ code }) });
const get = (path: string) => new Request(`http://localhost${path}`);

afterEach(() => vi.unstubAllGlobals());

describe('GET /api/funds', () => {
  it('answers a page and passes the filters on', async () => {
    const fetch = service(page);
    const response = await list(get('/api/funds?category=Equity&limit=10'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(CACHE);
    expect(await response.json()).toEqual(page);
    expect(fetch.mock.calls[0]?.[0]).toContain('/funds?category=Equity&limit=10');
  });

  it('answers 400 for a bad filter without asking the service', async () => {
    const fetch = service(page);
    expect((await list(get('/api/funds?limit=0x10'))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 503 when the service cannot be asked', async () => {
    service('unreachable');
    expect((await list(get('/api/funds'))).status).toBe(503);
  });
});

describe('GET /api/funds/facets', () => {
  it('answers the filter options', async () => {
    service(options);
    expect(await (await facets()).json()).toEqual(options);
  });

  it('answers empty options, not an error, when the service cannot be asked', async () => {
    service('unreachable');
    const response = await facets();
    expect(response.status).toBe(200);
    expect((await response.json()).categories).toEqual([]);
  });
});

describe('GET /api/funds/{code}/nav', () => {
  it('answers the history, one year by default', async () => {
    const fetch = service([{ date: '2026-12-30', nav: 10 }]);
    const response = await nav(get('/api/funds/120503/nav'), params('120503'));
    expect(await response.json()).toEqual([{ date: '2026-12-30', nav: 10 }]);
    expect(fetch.mock.calls[0]?.[0]).toContain('/funds/120503/nav?range=1y');
  });

  it.each([['abc', ''], ['120503', '?range=2y']])('answers 400 for scheme %s%s', async (code, query) => {
    service([]);
    expect((await nav(get(`/api/funds/${code}/nav${query}`), params(code))).status).toBe(400);
  });

  it('answers 503 when the service cannot be asked, not an empty history', async () => {
    service('unreachable');
    expect((await nav(get('/api/funds/120503/nav'), params('120503'))).status).toBe(503);
  });
});

describe('GET /api/funds/{code}/peers', () => {
  it('answers the peers', async () => {
    service([summary]);
    expect(await (await peers(get('/api/funds/120503/peers'), params('120503'))).json()).toEqual([summary]);
  });

  it('answers 400 for a bad code and 503 when the service cannot be asked', async () => {
    service('unreachable');
    expect((await peers(get('/api/funds/x/peers'), params('x'))).status).toBe(400);
    expect((await peers(get('/api/funds/120503/peers'), params('120503'))).status).toBe(503);
  });
});
