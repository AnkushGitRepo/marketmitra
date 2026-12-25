import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchStockSipHistory = vi.fn();
vi.mock('@/lib/stock/sipHistory', () => ({ fetchStockSipHistory }));

vi.mock('@/lib/security/listedSymbol', () => ({ isListedSymbol: async (symbol: string) => symbol !== 'NOSUCH' }));

const { GET } = await import('./route');

const call = (ticker: string) =>
  GET(new Request(`http://localhost/api/stock/${ticker}/sip-history`), {
    params: Promise.resolve({ ticker }),
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/stock/[ticker]/sip-history', () => {
  it('rejects invalid ticker symbols with 400', async () => {
    expect((await call('BAD$TICKER!')).status).toBe(400);
    expect(fetchStockSipHistory).not.toHaveBeenCalled();
  });

  it('returns stock and benchmark closes in the standard envelope', async () => {
    fetchStockSipHistory.mockResolvedValueOnce({
      symbol: 'TCS',
      resolvedSymbol: 'TCS.NS',
      points: [{ date: '2026-11-17', close: 4100 }],
      benchmark: [{ date: '2026-11-17', close: 24000 }],
    });
    const res = await call('tcs');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('max-age=300');
    expect(await res.json()).toEqual({
      success: true,
      data: {
        symbol: 'TCS',
        resolvedSymbol: 'TCS.NS',
        points: [{ date: '2026-11-17', close: 4100 }],
        benchmark: [{ date: '2026-11-17', close: 24000 }],
      },
      error: null,
    });
    expect(fetchStockSipHistory).toHaveBeenCalledWith('TCS');
  });

  it('returns 502 when the upstream source fails', async () => {
    fetchStockSipHistory.mockRejectedValueOnce(new Error('upstream down'));
    const res = await call('TCS');
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      success: false,
      data: null,
      error: 'sip_history_unavailable',
    });
  });
});
