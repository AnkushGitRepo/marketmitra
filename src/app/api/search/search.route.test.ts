import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ searchSymbolsStrict: vi.fn() }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ searchSymbolsStrict: h.searchSymbolsStrict }));

const { GET } = await import('./route');
const { DataServiceUnavailableError } = await import('@/lib/dashboard/dataServiceError');

const get = (q: string) => GET(new Request(`http://localhost/api/search?q=${encodeURIComponent(q)}`));

describe('GET /api/search', () => {
  // Braces matter: a hook that returns the mock would have it called again as a teardown.
  beforeEach(() => {
    h.searchSymbolsStrict.mockReset();
  });

  it('answers the matches as a bare array', async () => {
    h.searchSymbolsStrict.mockResolvedValue([{ type: 'company', symbol: 'TCS', name: 'TCS' }]);
    const res = await get('tcs');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ type: 'company', symbol: 'TCS', name: 'TCS' }]);
  });

  it('answers an empty query without asking the data service', async () => {
    expect(await (await get('  ')).json()).toEqual([]);
    expect(h.searchSymbolsStrict).not.toHaveBeenCalled();
  });

  it('answers 503, not an empty list, when the data service cannot be asked', async () => {
    h.searchSymbolsStrict.mockRejectedValue(new DataServiceUnavailableError('/search'));
    const res = await get('tcs');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Search is unavailable right now. Try again in a minute.' });
  });

  it('does not turn another error into an outage', async () => {
    h.searchSymbolsStrict.mockRejectedValue(new TypeError('bug'));
    await expect(get('tcs')).rejects.toThrow('bug');
  });
});
