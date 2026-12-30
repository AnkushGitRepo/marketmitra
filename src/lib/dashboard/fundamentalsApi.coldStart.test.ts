// The data service runs on Cloud Run and typically takes about 9.5 s to start from zero; a read must outlast that (#894).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchYahooQuotesMock = vi.fn();
vi.mock('./yahooQuote', () => ({ fetchYahooQuotes: (s: string[]) => fetchYahooQuotesMock(s) }));

const { getQuotesWithStatus, searchSymbolsStrict } = await import('./fundamentalsApi');

const COLD_START_MS = 9_500;

/** A service that answers `body` after `delayMs`, unless the caller's signal gives up first. */
const slowService = (delayMs: number, body: unknown) =>
  vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        setTimeout(() => resolve({ ok: true, json: async () => body } as Response), delayMs);
      })
  );

beforeEach(() => {
  vi.useFakeTimers();
  // Fake timers do not drive AbortSignal.timeout, so rebuild it on setTimeout.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms);
    return controller.signal;
  });
  fetchYahooQuotesMock.mockResolvedValue(new Map());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a data service starting from zero', () => {
  it('still answers a symbol search', async () => {
    const hit = { type: 'company', symbol: 'TCS', name: 'Tata Consultancy Services' };
    vi.stubGlobal('fetch', slowService(COLD_START_MS, [hit]));
    const result = expect(searchSymbolsStrict('tcs')).resolves.toEqual([hit]);
    await vi.advanceTimersByTimeAsync(COLD_START_MS);
    await result;
  });

  it('still answers a quote Yahoo could not', async () => {
    const row = { symbol: 'TCS', price: '100', prev_close: '99', change_pct: '1', week52_high: null, week52_low: null, as_of: '2026-12-29', source_tier: 'nse' };
    vi.stubGlobal('fetch', slowService(COLD_START_MS, [row]));
    const result = getQuotesWithStatus(['TCS']);
    await vi.advanceTimersByTimeAsync(COLD_START_MS);
    await expect(result).resolves.toMatchObject({ quotes: [{ symbol: 'TCS', price: '100' }], fallbackFailed: false });
  });
});

describe('a query longer than the data service accepts', () => {
  it('is trimmed without cutting a character in half', async () => {
    const service = slowService(0, []);
    vi.stubGlobal('fetch', service);
    const result = expect(searchSymbolsStrict(`${'a'.repeat(63)}😀tail`)).resolves.toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    await result;
    expect(String(service.mock.calls[0]?.[0])).toContain(`q=${'a'.repeat(63)}${encodeURIComponent('😀')}`);
  });
});
