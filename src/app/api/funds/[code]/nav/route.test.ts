import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const series = ['2015-01-01', '2021-01-01', '2026-12-31'].map((date) => ({ date, nav: 10 }));
const call = (query: string) => GET(new Request(`http://localhost/api/funds/1/nav${query}`), { params: Promise.resolve({ code: '1' }) });

afterEach(() => vi.unstubAllGlobals());

describe('GET /api/funds/{code}/nav?range=6y', () => {
  it('answers the last six years, asking the data service for a range it has', async () => {
    const fetch = vi.fn<(url: string) => Promise<Response>>(async () => new Response(JSON.stringify(series)));
    vi.stubGlobal('fetch', fetch);
    const response = await call('?range=6y');
    expect((await response.json()).map((p: { date: string }) => p.date)).toEqual(['2021-01-01', '2026-12-31']);
    expect(fetch.mock.calls[0]?.[0]).toContain('/funds/1/nav?range=10y');
  });

  it('answers 503 when the service cannot be asked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    expect((await call('?range=6y')).status).toBe(503);
  });
});
