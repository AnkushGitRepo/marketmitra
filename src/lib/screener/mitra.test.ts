import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/dashboard/screener', () => ({
  runScreenerPage: vi.fn(),
  getScreenerStats: vi.fn(),
}));

const { screenerUrl, usesFundamentals, screenForModel } = await import('./mitra');
const screenerApi = await import('@/lib/dashboard/screener');

describe('screenerUrl', () => {
  it('deep-links the filters and drops paging', () => {
    const url = screenerUrl({
      sales_growth_3y_cagr_min: 15,
      roe_min: 15,
      sort_by: 'profit_growth_3y_cagr',
      limit: 20,
      offset: 40,
    });
    expect(url).toBe(
      '/screener?sales_growth_3y_cagr_min=15&roe_min=15&sort_by=profit_growth_3y_cagr',
    );
  });

  it('still carries a sort for an empty screen so the page shows the whole market', () => {
    expect(screenerUrl({})).toBe('/screener?sort_by=market_cap');
  });

  it('round-trips through the page parser', async () => {
    const { parseScreenerParams } = await import('./params');
    const filters = {
      roe_min: 15,
      sector: 'Capital Goods',
      q: 'tata',
      sort_by: 'roe' as const,
      order: 'asc' as const,
    };
    const parsed = parseScreenerParams(new URL(`http://x${screenerUrl(filters)}`).searchParams);
    expect(parsed).toEqual({ ok: true, filters });
  });
});

describe('board in screen links and rows', () => {
  it('keeps the board through the screen URL', async () => {
    const { parseScreenerParams } = await import('./params');
    const parsed = parseScreenerParams(new URL(`http://x${screenerUrl({ board: 'sme', pe_max: 20 })}`).searchParams);
    expect(parsed).toEqual({ ok: true, filters: { board: 'sme', pe_max: 20 } });
  });
});

describe('usesFundamentals', () => {
  it('is false for price-derived fields only', () => {
    expect(
      usesFundamentals({ pe_max: 15, pb_max: 2, market_cap_min: 500, dividend_yield_min: 2 }),
    ).toBe(false);
  });

  it('is true for scraped fields, sector/industry, or sorting by them', () => {
    expect(usesFundamentals({ roe_min: 10 })).toBe(true);
    expect(usesFundamentals({ sector: 'IT' })).toBe(true);
    expect(usesFundamentals({ sort_by: 'roce' })).toBe(true);
    expect(usesFundamentals({ sort_by: 'pe' })).toBe(false);
  });
});

describe('screenForModel when the data service is down', () => {
  it('tells the model the data is unavailable instead of "no matches"', async () => {
    vi.mocked(screenerApi.runScreenerPage).mockResolvedValue({ rows: [], total: 0, unavailable: true });
    vi.mocked(screenerApi.getScreenerStats).mockResolvedValue(null);
    const out = await screenForModel({ roe_min: 15 });
    expect(out.unavailable).toBe(true);
    expect(out.hint).toMatch(/not available|did not answer/i);
    expect(out.hint).not.toMatch(/Loosen/);
  });

  it('keeps the loosen-a-bound hint for a real empty result', async () => {
    vi.mocked(screenerApi.runScreenerPage).mockResolvedValue({ rows: [], total: 0 });
    vi.mocked(screenerApi.getScreenerStats).mockResolvedValue(null);
    const out = await screenForModel({ roe_min: 15 });
    expect(out.unavailable).toBeUndefined();
    expect(out.hint).toMatch(/Loosen/);
  });
});

describe('screenForModel coverage board', () => {
  it('asks for the stats of the board the screen ran on, not always the main board', async () => {
    vi.mocked(screenerApi.runScreenerPage).mockResolvedValue({ rows: [], total: 0 });
    vi.mocked(screenerApi.getScreenerStats).mockClear();
    vi.mocked(screenerApi.getScreenerStats).mockResolvedValue(null);
    await screenForModel({ roe_min: 15, board: 'sme' });
    expect(screenerApi.getScreenerStats).toHaveBeenCalledWith('sme');
  });
});

describe('screenForModel with a minimum above the maximum', () => {
  it('says so without asking the data service, so it is not reported as an outage', async () => {
    vi.mocked(screenerApi.runScreenerPage).mockClear();
    const out = await screenForModel({ roe_min: 20, roe_max: 10 });
    expect(out).toMatchObject({ count: 0, results: [], invalid: true });
    expect(out.hint).toContain('roe_min cannot be more than roe_max');
    expect(out.unavailable).toBeUndefined();
    expect(screenerApi.runScreenerPage).not.toHaveBeenCalled();
  });
});

describe('screenForModel paging', () => {
  const page = { rows: [], total: 45 };

  it('honours a limit below the cap and the offset', async () => {
    vi.mocked(screenerApi.runScreenerPage).mockResolvedValueOnce(page);
    await screenForModel({ pe_max: 15, limit: 5, offset: 10 });
    expect(screenerApi.runScreenerPage).toHaveBeenLastCalledWith({ pe_max: 15, limit: 5, offset: 10 });
  });

  it('never returns more rows than the model cap', async () => {
    vi.mocked(screenerApi.runScreenerPage).mockResolvedValueOnce(page);
    await screenForModel({ limit: 500 });
    expect(screenerApi.runScreenerPage).toHaveBeenLastCalledWith({ limit: 20, offset: 0 });
  });

  it('does not call a last page truncated', async () => {
    const rows = Array.from({ length: 5 }, () => ({}) as never);
    vi.mocked(screenerApi.runScreenerPage).mockResolvedValueOnce({ rows, total: 45 });
    expect((await screenForModel({ offset: 40 })).truncated).toBe(false);
  });
});

describe('debt to equity on a negative net worth', () => {
  const screen = async (over: Record<string, unknown>) => {
    vi.mocked(screenerApi.runScreenerPage).mockResolvedValue({ rows: [{ symbol: 'X', name: 'X', market_cap: 100, pb: 2, book_value: 50, debt_to_equity: 0.4, ...over }], total: 1 } as never);
    return (await screenForModel({})).results[0];
  };

  it.each([
    ['a negative ratio', { debt_to_equity: -4.6 }],
    ['a negative P/B', { debt_to_equity: 0, pb: -1.5 }],
    ['a negative book value', { debt_to_equity: 0, pb: null, book_value: -12 }],
  ])('gives Mitra no ratio, and the reason, for %s', async (_case, over) => {
    const row = await screen(over);
    expect(row.debt_to_equity).toBeNull();
    expect(row.debt_to_equity_note).toBe('Net worth is negative, so debt to equity has no meaning.');
  });

  it('passes a sound ratio through with no note', async () => {
    const row = await screen({});
    expect(row.debt_to_equity).toBe(0.4);
    expect(row).not.toHaveProperty('debt_to_equity_note');
  });
});
