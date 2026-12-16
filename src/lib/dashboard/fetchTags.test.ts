import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getJson } from './fundamentalsApi';
import { getIpos } from './iposApi';
import { getNews } from './newsApi';
import { runScreenerPage } from './screener';
import { runStockSipPage } from './stockSip';

// Every fetch the app makes to the data service must carry cache tags, or "clear the cache" (#523) silently misses it.
// One test per fetch site: if a new site is added without tags, add it here.

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('[]', { status: 200, headers: { 'x-total-count': '0' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function tagsOfLastCall(): string[] {
  const init = fetchMock.mock.calls.at(-1)?.[1] as { next?: { tags?: string[] } } | undefined;
  return init?.next?.tags ?? [];
}

describe('data-service fetches are tagged for on-demand clearing', () => {
  it('getJson tags a company path with the broad tag and the symbol', async () => {
    await getJson('/companies/TCS/peers', 3600);
    expect(tagsOfLastCall()).toEqual(['fundamentals', 'fundamentals:TCS']);
  });

  it('getJson tags a fund path with the funds tag', async () => {
    await getJson('/funds/120403', 3600);
    expect(tagsOfLastCall()).toEqual(['fundamentals', 'funds']);
  });

  it('getIpos is tagged ipos', async () => {
    await getIpos('open');
    expect(tagsOfLastCall()).toEqual(['fundamentals', 'ipos']);
  });

  it('getNews is tagged news', async () => {
    await getNews({ limit: 5 });
    expect(tagsOfLastCall()).toEqual(['fundamentals', 'news']);
  });

  it('runScreenerPage is tagged screener', async () => {
    await runScreenerPage({});
    expect(tagsOfLastCall()).toEqual(['fundamentals', 'screener']);
  });

  it('runStockSipPage is tagged screener and sip', async () => {
    await runStockSipPage({});
    expect(tagsOfLastCall()).toEqual(['fundamentals', 'screener', 'sip']);
  });

  it('keeps each fetch window (the time-based revalidate still applies)', async () => {
    await getIpos();
    expect((fetchMock.mock.calls.at(-1)?.[1] as { next: { revalidate: number } }).next.revalidate).toBe(600);
  });
});
