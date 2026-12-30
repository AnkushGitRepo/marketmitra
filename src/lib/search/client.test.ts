import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetUniverse, SearchUnavailableError, searchSymbolsClient } from './client';

const universe = { companies: [{ symbol: 'TCS', name: 'Tata Consultancy Services Limited' }], indices: [] };
const reply = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe('searchSymbolsClient', () => {
  beforeEach(() => resetUniverse());

  it('downloads the list once and then searches without requests', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(universe));
    expect((await searchSymbolsClient('tcs', undefined, fetcher))[0].symbol).toBe('TCS');
    await searchSymbolsClient('tata', undefined, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('asks the server when the list cannot be loaded, and tries the list again next time', async () => {
    const fetcher = vi.fn(async (url: string) => (url.endsWith('universe') ? reply(null, false) : reply([{ symbol: 'INFY' }])));
    expect(await searchSymbolsClient('infy', undefined, fetcher as never)).toEqual([{ symbol: 'INFY' }]);
    await searchSymbolsClient('infy', undefined, fetcher as never);
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('universe'))).toHaveLength(2);
  });

  it('says the search is unavailable when both the list and the query fail', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ error: 'down' }, false));
    await expect(searchSymbolsClient('infy', undefined, fetcher)).rejects.toBeInstanceOf(SearchUnavailableError);
  });
});
