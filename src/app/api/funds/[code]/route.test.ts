import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

/** The data service, answering the fund read with `fundStatus`; the list filters stay cached, as in an outage. */
function service(fundStatus: number | 'unreachable') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.endsWith('/funds/facets')) return new Response(JSON.stringify({ categories: ['Equity'] }));
      if (fundStatus === 'unreachable') throw new TypeError('fetch failed');
      return new Response(JSON.stringify({ scheme_code: 120503, base_name: 'A Fund', fund_house: 'A Mutual Fund', category: 'Equity' }), { status: fundStatus });
    })
  );
}

const call = () => GET(new Request('http://localhost/api/funds/120503'), { params: Promise.resolve({ code: '120503' }) });

afterEach(() => vi.unstubAllGlobals());

describe('GET /api/funds/{code}', () => {
  it('answers the fund', async () => {
    service(200);
    expect((await call()).status).toBe(200);
  });

  it.each(['unreachable', 500, 429] as const)('answers 503, not 404, when the service answers %s (#1059)', async (status) => {
    service(status);
    expect((await call()).status).toBe(503);
  });

  it('answers 404 only when the service says there is no such scheme', async () => {
    service(404);
    expect((await call()).status).toBe(404);
  });
});
