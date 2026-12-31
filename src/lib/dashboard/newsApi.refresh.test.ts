import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scheduled: Array<() => unknown> = [];
let requestScope = true;
vi.mock('next/server', () => ({
  after: (work: () => unknown) => {
    if (!requestScope) throw new Error('outside a request scope');
    scheduled.push(work);
  },
}));

const respond = (body: unknown) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body)));
const callOf = (n: number) => {
  const [url, init] = vi.mocked(fetch).mock.calls[n];
  return { url: String(url), init };
};
const runScheduled = async () => {
  for (const work of scheduled.splice(0)) await work();
};
const load = async () => import('./newsApi');
const DUE = { items: [], next_cursor: null, refresh_due: true };

beforeEach(() => {
  vi.resetModules();
  scheduled.length = 0;
  requestScope = true;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a reader is not held for a news refresh (#942)', () => {
  it('asks for stored headlines and refreshes after the response, without caching that call', async () => {
    vi.stubGlobal('fetch', respond(DUE));
    const { getNews } = await load();

    expect(await getNews({ limit: 6 })).toEqual({ items: [], next_cursor: null });
    expect(callOf(0).url).toContain('defer_refresh=true');
    expect(fetch).toHaveBeenCalledTimes(1);

    await runScheduled();
    expect(callOf(1).url).not.toContain('defer_refresh');
    expect(callOf(1).url).toContain('limit=6');
    expect(callOf(1).init?.cache).toBe('no-store');
  });

  it('asks for one refresh however many readers arrive in the same minute', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', respond(DUE));
    const { getNews } = await load();

    await getNews();
    await getNews();
    expect(scheduled).toHaveLength(1);

    vi.advanceTimersByTime(61_000);
    await getNews();
    expect(scheduled).toHaveLength(2);
  });

  it('schedules nothing when the stored headlines are current', async () => {
    vi.stubGlobal('fetch', respond({ items: [], next_cursor: null, refresh_due: false }));
    const { getNews } = await load();
    await getNews();
    expect(scheduled).toHaveLength(0);
  });

  it('still refreshes where there is no request scope, and a failed refresh is not an error', async () => {
    requestScope = false;
    const fetchMock = respond(DUE);
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify(DUE))).mockRejectedValue(new Error('down'));
    vi.stubGlobal('fetch', fetchMock);
    const { getNews } = await load();

    await expect(getNews()).resolves.toEqual({ items: [], next_cursor: null });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('makes the retrieval indexer wait for the refresh, as before', async () => {
    vi.stubGlobal('fetch', respond({ items: [], next_cursor: null }));
    const { getNews } = await load();
    await getNews({ includeRegulatory: true });
    expect(callOf(0).url).not.toContain('defer_refresh');
  });
});
