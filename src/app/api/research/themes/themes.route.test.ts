import { beforeEach, describe, expect, it, vi } from 'vitest';

const getScreenerFacetsOrNull = vi.fn<() => Promise<object | null>>();
const themeSuggestions = vi.fn<(q: string, deps: unknown) => Promise<unknown[]>>();
vi.mock('@/lib/dashboard/screener', () => ({ getScreenerFacetsOrNull, runScreenerPage: vi.fn() }));
vi.mock('@/lib/research/themeSuggestions', () => ({ themeSuggestions }));

const { GET } = await import('./route');
const get = (query: string) => GET(new Request(`http://localhost/api/research/themes${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  getScreenerFacetsOrNull.mockResolvedValue({});
  themeSuggestions.mockResolvedValue([{ label: 'Defence' }]);
});

describe('GET /api/research/themes', () => {
  it('suggests for the trimmed query, cut to 80 characters', async () => {
    const res = await get('?q=%20def%20');
    expect(await res.json()).toEqual({ success: true, data: [{ label: 'Defence' }] });
    expect(themeSuggestions.mock.calls[0][0]).toBe('def');
    await get(`?q=${'a'.repeat(100)}`);
    expect(themeSuggestions.mock.calls[1][0]).toHaveLength(80);
  });
  it('answers 503 when the data service does not answer and 502 on another failure', async () => {
    getScreenerFacetsOrNull.mockResolvedValue(null);
    expect((await get('')).status).toBe(503);
    getScreenerFacetsOrNull.mockRejectedValue(new Error('boom'));
    expect((await get('')).status).toBe(502);
  });
});
