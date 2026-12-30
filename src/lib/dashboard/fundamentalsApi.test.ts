import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchYahooQuotesMock = vi.fn();

vi.mock('./yahooQuote', () => ({
  fetchYahooQuotes: fetchYahooQuotesMock,
}));

const { getQuotes, getAnnouncements, getInsights, searchSymbolsStrict } = await import('./fundamentalsApi');

const okJson = (body: unknown) => ({ ok: true, json: async () => body }) as Response;

beforeEach(() => {
  fetchYahooQuotesMock.mockReset();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getQuotes', () => {
  it('never calls the fundamentals-api fallback when yahoo-finance2 resolves everything', async () => {
    fetchYahooQuotesMock.mockResolvedValue(
      new Map([
        ['RELIANCE', { symbol: 'RELIANCE', price: '1400', source_tier: 'yahoo_finance2' }],
        ['TCS', { symbol: 'TCS', price: '3000', source_tier: 'yahoo_finance2' }],
      ])
    );

    const out = await getQuotes(['RELIANCE', 'TCS']);
    expect(fetch).not.toHaveBeenCalled();
    expect(out.map((q) => q.symbol)).toEqual(['RELIANCE', 'TCS']);
  });

  it('falls back to the fundamentals-api only for symbols yahoo-finance2 missed, preserving order', async () => {
    fetchYahooQuotesMock.mockResolvedValue(
      new Map([['RELIANCE', { symbol: 'RELIANCE', price: '1400', source_tier: 'yahoo_finance2' }]])
    );
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      okJson([{ symbol: 'TCS', price: '3000', source_tier: 'tier1_nse_bse' }])
    );

    const out = await getQuotes(['RELIANCE', 'TCS']);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).toContain('symbols=TCS');
    expect(String(url)).not.toContain('RELIANCE');
    expect(out.map((q) => q.symbol)).toEqual(['RELIANCE', 'TCS']);
    expect(out[1].source_tier).toBe('tier1_nse_bse');
  });

  it('omits a symbol both sources come up short on — never a fabricated price', async () => {
    fetchYahooQuotesMock.mockResolvedValue(new Map());
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okJson([]));

    const out = await getQuotes(['UNKNOWNCO']);
    expect(out).toEqual([]);
  });

  it('dedupes and uppercases symbols before calling either source', async () => {
    fetchYahooQuotesMock.mockResolvedValue(new Map());
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okJson([]));

    await getQuotes(['reliance', 'RELIANCE', ' Reliance ']);
    expect(fetchYahooQuotesMock).toHaveBeenCalledWith(['RELIANCE']);
  });

  it('short-circuits on an empty symbol list without calling either source', async () => {
    const out = await getQuotes([]);
    expect(out).toEqual([]);
    expect(fetchYahooQuotesMock).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('announcements and insights (#365)', () => {
  it('asks the data service for one category and returns the rows', async () => {
    const rows = [{ announced_on: '2026-09-03', title: 'Credit Rating', summary: null, category: 'credit_rating', url: 'https://x.test', source_tier: 'tier3_screener' }];
    vi.mocked(fetch).mockResolvedValue(okJson(rows));
    expect(await getAnnouncements('NEWGEN', 'litigation')).toEqual(rows);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toMatch(/\/companies\/NEWGEN\/announcements\?category=litigation$/);
  });

  it('asks for every announcement when no category is given', async () => {
    vi.mocked(fetch).mockResolvedValue(okJson([]));
    await getAnnouncements('NEWGEN');
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toMatch(/\/companies\/NEWGEN\/announcements$/);
  });

  it('is null, not an error, when the data service is down', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    expect(await getAnnouncements('NEWGEN')).toBeNull();
    expect(await getInsights('NEWGEN')).toBeNull();
  });

  it('reads the pros and cons', async () => {
    const rows = [{ kind: 'con', text: 'Company has high debtors of 164 days.', source_tier: 'tier3_screener' }];
    vi.mocked(fetch).mockResolvedValue(okJson(rows));
    expect(await getInsights('NEWGEN')).toEqual(rows);
  });
});

describe('timeouts (#680)', () => {
  it('puts a time limit on the data-service read, the quote fallback and search', async () => {
    fetchYahooQuotesMock.mockResolvedValue(new Map());
    vi.mocked(fetch).mockResolvedValue(okJson([]));
    await getInsights('TCS');
    await getQuotes(['TCS']);
    await searchSymbolsStrict('tcs');
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => init?.signal instanceof AbortSignal)).toEqual([true, true, true]);
  });

  it('answers a timed-out read like any other unreachable service', async () => {
    vi.mocked(fetch).mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    expect(await getInsights('TCS')).toBeNull();
    await expect(searchSymbolsStrict('tcs')).rejects.toThrow('The data service did not answer');
  });
});

describe('searchSymbolsStrict', () => {
  it('cuts a query to the length the data service accepts, so a long name is not read as an outage (#907)', async () => {
    vi.mocked(fetch).mockResolvedValue(okJson([]));
    await searchSymbolsStrict('a'.repeat(100));
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain(`q=${'a'.repeat(64)}`);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).not.toContain('a'.repeat(65));
  });
});
