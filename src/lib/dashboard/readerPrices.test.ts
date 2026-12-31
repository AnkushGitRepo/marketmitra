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

  it('starts at most 20 refreshes a minute, leaving the rest for a later visit', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => answer([bar('2026-12-01')], 'refresh-due')));
    const { getPricesForReader } = await load();

    const all = await Promise.all(Array.from({ length: 30 }, (_, i) => getPricesForReader(`S${i}`, '5y')));
    expect(all.every((r) => r.state === 'updating')).toBe(true);
    expect(scheduled).toHaveLength(20);

    vi.advanceTimersByTime(61_000);
    await getPricesForReader('S29', '5y');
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

  it('gives no rows for a failed read and does not keep it', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(answer({}, undefined, 503)).mockResolvedValueOnce(answer([bar('2026-12-01')])));
    const { getPricesForReader } = await load();

    expect(await getPricesForReader('TCS', '5y')).toEqual({ rows: null, state: 'current' });
    expect((await getPricesForReader('TCS', '5y')).rows).toEqual([bar('2026-12-01')]);
  });
});
