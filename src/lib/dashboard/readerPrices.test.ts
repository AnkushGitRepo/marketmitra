import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scheduled: Array<() => unknown> = [];
let requestScope = true;
vi.mock('next/server', () => ({
  after: (work: () => unknown) => {
    if (!requestScope) throw new Error('outside a request scope');
    scheduled.push(work);
  },
}));

const bar = (trade_date: string) => ({ trade_date, close: '1' });
const answer = (rows: unknown, state?: string, status = 200) =>
  new Response(JSON.stringify(rows), { status, headers: state ? { 'x-history-state': state } : {} });
const callOf = (n: number) => {
  const [url, init] = vi.mocked(fetch).mock.calls[n];
  return { url: String(url), init: init as RequestInit & { next?: unknown } };
};
const runScheduled = async () => {
  for (const work of scheduled.splice(0)) await work();
};
const load = async () => import('./readerPrices');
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

describe('price history for a page a person reads (#1069)', () => {
  it('returns stored rows at once, outside the data cache, and refreshes after the response', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(answer([bar('2026-12-01')], 'refresh-due')).mockResolvedValueOnce(answer([bar('2026-12-30')])));
    const { getPricesForReader } = await load();

    expect(await getPricesForReader('M&M', '5y')).toEqual({ rows: [bar('2026-12-01')], state: 'updating' });
    expect(callOf(0).url).toContain('/companies/M%26M/prices?period=5y&defer_refresh=true');
    expect(callOf(0).init.cache).toBe('no-store');
    expect(callOf(0).init.next).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);

    await runScheduled();
    expect(callOf(1).url).not.toContain('defer_refresh');
    expect(callOf(1).init.cache).toBe('no-store');
    expect(await getPricesForReader('M&M', '5y')).toEqual({ rows: [bar('2026-12-30')], state: 'current' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('asks once however many parts of a page or visits want the same history', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => answer([bar('2026-12-01')], 'refresh-due')));
    const { getPricesForReader } = await load();

    await Promise.all([getPricesForReader('TCS', '5y'), getPricesForReader('TCS', '5y')]);
    await getPricesForReader('TCS', '5y');

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(scheduled).toHaveLength(1);
  });

  it.each([
    [undefined, 5 * 60_000],
    ['not-updated', 60_000],
  ])('holds a %s answer for %i ms and schedules nothing', async (state, held) => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => answer([], state)));
    const { getPricesForReader } = await load();

    await getPricesForReader('TCS', '5y');
    vi.advanceTimersByTime(held - 1);
    await getPricesForReader('TCS', '5y');
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    await getPricesForReader('TCS', '5y');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(scheduled).toHaveLength(0);
  });

  it('starts at most 20 refreshes a minute, and does not promise one for the rest', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => answer([bar('2026-12-01')], 'refresh-due')));
    const { getPricesForReader } = await load();

    const all = await Promise.all(Array.from({ length: 30 }, (_, i) => getPricesForReader(`S${i}`, '5y')));
    expect(all.map((r) => r.state)).toEqual([...Array(20).fill('updating'), ...Array(10).fill('waiting')]);
    expect(scheduled).toHaveLength(20);
    expect((await getPricesForReader('S29', '5y')).state).toBe('waiting');

    vi.advanceTimersByTime(61_000);
    expect((await getPricesForReader('S29', '5y')).state).toBe('updating');
    expect(scheduled).toHaveLength(21);
  });

  it.each([429, 500])('warns without naming the company when the refresh is answered with %i, and keeps the stored rows', async (status) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(answer([bar('2026-12-01')], 'refresh-due')).mockResolvedValueOnce(answer({}, undefined, status)));
    const { getPricesForReader } = await load();

    await getPricesForReader('TCS', '5y');
    await runScheduled();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0].join(' ')).toContain(String(status));
    expect(warn.mock.calls[0].join(' ')).not.toContain('TCS');
    expect(await getPricesForReader('TCS', '5y')).toEqual({ rows: [bar('2026-12-01')], state: 'not-updated' });
  });

  it('refreshes also where there is no request scope', async () => {
    requestScope = false;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(answer([], 'refresh-due')).mockRejectedValue(new Error('down')));
    const { getPricesForReader } = await load();

    await getPricesForReader('TCS', '5y');
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
  });

  it('runs no more refreshes at once than other data-service loops do', async () => {
    let running = 0;
    let peak = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url) => {
        if (String(url).includes('defer_refresh')) return answer([bar('2026-12-01')], 'refresh-due');
        peak = Math.max(peak, ++running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return answer([bar('2026-12-30')]);
      })
    );
    const { getPricesForReader } = await load();

    await Promise.all(Array.from({ length: 20 }, (_, i) => getPricesForReader(`S${i}`, '5y')));
    await Promise.all(scheduled.splice(0).map((work) => work()));

    expect(peak).toBe(10);
    expect(fetch).toHaveBeenCalledTimes(40);
  });

  it.each([429, 503])('says a read answered with %i was not loaded, and does not ask again in the same render', async (status) => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(answer({}, undefined, status)).mockResolvedValueOnce(answer([bar('2026-12-01')])));
    const { getPricesForReader } = await load();

    expect(await getPricesForReader('TCS', '5y')).toEqual({ rows: null, state: 'not-loaded' });
    vi.advanceTimersByTime(29_000);
    expect((await getPricesForReader('TCS', '5y')).state).toBe('not-loaded');
    expect(fetch).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2_000);
    expect((await getPricesForReader('TCS', '5y')).rows).toEqual([bar('2026-12-01')]);
  });

  it('treats an unknown symbol as having no history, not as a failed load', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => answer({}, undefined, 404)));
    const { getPricesForReader } = await load();

    expect(await getPricesForReader('NOPE', '5y')).toEqual({ rows: null, state: 'current' });
  });
});
