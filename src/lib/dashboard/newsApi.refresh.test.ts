import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scheduled: Array<() => unknown> = [];
let requestScope = true;
vi.mock('next/server', () => ({
  after: (work: () => unknown) => {
    if (!requestScope) throw new Error('outside a request scope');
    scheduled.push(work);
  },
}));

const item = (title: string) => ({ title });
const pageOf = (title: string, refreshDue = false) => ({ items: [item(title)], next_cursor: null, refresh_due: refreshDue });
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const respond = (body: unknown) => vi.fn<typeof fetch>(async () => answer(body));
const callOf = (n: number) => {
  const [url, init] = vi.mocked(fetch).mock.calls[n];
  return { url: String(url), init: init as RequestInit & { next?: { revalidate: number } } };
};
const runScheduled = async () => {
  for (const work of scheduled.splice(0)) await work();
};
const load = async () => import('./newsApi');
const READER = { deferRefresh: true } as const;
const warn = vi.spyOn(console, 'warn');

beforeEach(() => {
  vi.resetModules();
  scheduled.length = 0;
  requestScope = true;
  warn.mockReset().mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a page a person reads is not held for a news refresh (#942)', () => {
  it('asks for stored headlines outside the data cache and refreshes after the response', async () => {
    vi.stubGlobal('fetch', respond(pageOf('stored', true)));
    const { getNews } = await load();

    expect(await getNews({ limit: 6, ...READER })).toEqual({ items: [item('stored')], next_cursor: null });
    expect(callOf(0).url).toContain('defer_refresh=true');
    expect(callOf(0).init.cache).toBe('no-store');
    expect(callOf(0).init.next).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);

    await runScheduled();
    expect(callOf(1).url).not.toContain('defer_refresh');
    expect(callOf(1).url).toContain('limit=6');
    expect(callOf(1).init.cache).toBe('no-store');
  });

  it('shows the refreshed headlines on the very next visit, without asking the service again', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(answer(pageOf('stored', true)))
      .mockResolvedValueOnce(answer(pageOf('newer')));
    vi.stubGlobal('fetch', fetchMock);
    const { getNews } = await load();

    await getNews(READER);
    await runScheduled();

    expect((await getNews(READER)).items).toEqual([item('newer')]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(scheduled).toHaveLength(0);
  });

  it('asks the service once a minute per query however many readers arrive', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => answer(pageOf('stored', true))));
    const { getNews } = await load();

    await Promise.all([getNews(READER), getNews(READER)]);
    await getNews(READER);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(scheduled).toHaveLength(1);

    await getNews({ symbols: ['TCS'], ...READER });
    expect(fetch).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(61_000);
    await getNews(READER);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(scheduled).toHaveLength(3);
  });

  it('does not keep a failed read, so the next visit tries again', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(answer({}, 503))
      .mockResolvedValueOnce(answer(pageOf('stored')));
    vi.stubGlobal('fetch', fetchMock);
    const { getNewsOrNull } = await load();

    expect(await getNewsOrNull(READER)).toBeNull();
    expect((await getNewsOrNull(READER))?.items).toEqual([item('stored')]);
  });

  it('schedules nothing when the stored headlines are current', async () => {
    vi.stubGlobal('fetch', respond(pageOf('stored')));
    const { getNews } = await load();
    await getNews(READER);
    expect(scheduled).toHaveLength(0);
  });

  it.each([429, 500])('warns when the follow-up is answered with %i, and keeps the stored headlines', async (status) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(answer(pageOf('stored', true)))
      .mockResolvedValueOnce(answer({}, status));
    vi.stubGlobal('fetch', fetchMock);
    const { getNews } = await load();

    await getNews({ symbols: ['TCS'], ...READER });
    await runScheduled();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0].join(' ')).toContain(String(status));
    // the companies someone holds do not belong in a log
    expect(warn.mock.calls[0].join(' ')).not.toContain('TCS');
    expect((await getNews({ symbols: ['TCS'], ...READER })).items).toEqual([item('stored')]);
  });

  it('warns when the follow-up cannot be sent, also where there is no request scope', async () => {
    requestScope = false;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(answer(pageOf('stored', true))).mockRejectedValue(new Error('down'));
    vi.stubGlobal('fetch', fetchMock);
    const { getNews } = await load();

    await expect(getNews(READER)).resolves.toEqual({ items: [item('stored')], next_cursor: null });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('everything else waits for fresh headlines, as before (#942)', () => {
  it.each([{}, { symbols: ['TCS'], limit: 5 }, { includeRegulatory: true }])('%o is not deferred and keeps the 300 s cache', async (opts) => {
    vi.stubGlobal('fetch', respond(pageOf('fresh')));
    const { getNews } = await load();
    await getNews(opts);
    expect(callOf(0).url).not.toContain('defer_refresh');
    expect(callOf(0).init.next?.revalidate).toBe(300);
    expect(callOf(0).init.cache).toBeUndefined();
    expect(scheduled).toHaveLength(0);
  });
});
