import { beforeEach, describe, expect, it, vi } from 'vitest';

const getScreenerFacets = vi.fn();
vi.mock('@/lib/dashboard/screener', () => ({ getScreenerFacets }));

const { GET } = await import('./route');

const req = new Request('http://localhost/api/screener/facets?sector=IT');

beforeEach(() => getScreenerFacets.mockReset());

describe('GET /api/screener/facets', () => {
  it('returns the lists and lets them be cached', async () => {
    getScreenerFacets.mockResolvedValue({ sectors: ['IT'], industries: ['Software'] });
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=300, stale-while-revalidate=600');
    expect(await res.json()).toEqual({ sectors: ['IT'], industries: ['Software'] });
  });

  it('answers 502 during an outage, and does not cache empty lists', async () => {
    getScreenerFacets.mockResolvedValue({ sectors: [], industries: [], unavailable: true });
    const res = await GET(req);
    expect(res.status).toBe(502);
    expect(res.headers.get('cache-control')).toBeNull();
    expect(await res.json()).toMatchObject({ error: 'data_unavailable' });
  });
});
