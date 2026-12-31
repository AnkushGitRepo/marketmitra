import { afterEach, describe, expect, it, vi } from 'vitest';
import FundsPage from './page';

const listPage = { total: 4, limit: 50, offset: 0, items: [] };
const facets = { categories: [], sub_categories: {}, fund_houses: [], nav_as_of: null };

/** The data service, with `extra` added to its filter options; returns the list queries it was asked. */
function service(extra: object) {
  const lists: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.endsWith('/funds/facets')) return new Response(JSON.stringify({ ...facets, ...extra }));
      lists.push(input);
      return new Response(JSON.stringify(listPage));
    })
  );
  return lists;
}

const open = () => FundsPage({ searchParams: Promise.resolve({}) });

afterEach(() => vi.unstubAllGlobals());

describe('the coverage line of the funds page (#692)', () => {
  it('takes its counts from the filter options, without extra list queries', async () => {
    const lists = service({ coverage: { total: 10, with_returns: 4 } });
    const page = JSON.stringify(await open());
    expect(lists).toHaveLength(1);
    expect(page).toContain('"coverage":{"withReturns":4,"total":10}');
  });

  it('counts with list queries while the data service does not send them', async () => {
    const lists = service({});
    await open();
    expect(lists).toHaveLength(3);
  });
});
