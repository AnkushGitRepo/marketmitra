import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StockSipPage } from '@/lib/screener/sipSchema';

const runStockSipPage = vi.fn<(...args: unknown[]) => Promise<StockSipPage>>();
vi.mock('@/lib/dashboard/stockSip', () => ({ runStockSipPage }));

const { GET } = await import('./route');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/screener/sip', () => {
  it('returns 400 on invalid query parameters', async () => {
    const res = await GET(new Request('http://localhost/api/screener/sip?limit=501'));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(runStockSipPage).not.toHaveBeenCalled();
  });

  it('applies default MCap >= 1000 Cr & Avg Vol >= 50k filters and forwards explicit overrides', async () => {
    runStockSipPage.mockResolvedValueOnce({
      rows: [
        {
          symbol: 'TCS',
          company_name: 'Tata Consultancy Services Ltd',
          sector: 'Information Technology',
          market_cap: 1450000,
          market_cap_tier: 'Large',
          current_price: 4120.5,
          avg_daily_volume: 2100000,
          sip_xirr_1y: 14.2,
          sip_xirr_3y: 15.8,
          sip_xirr_5y: 16.4,
          sip_xirr_10y: 17.1,
          total_invested_5y: 300000,
          corpus_1y: 64200,
          corpus_3y: 228500,
          corpus_5y: 462000,
          corpus_10y: 1520000,
          max_sip_drawdown_5y: -14.8,
          nifty50_sip_alpha_5y: 2.4,
          rolling_3y_consistency_pct: 72.5,
          min_single_share_sip: 4120.5,
          updated_at: '2026-11-17T11:15:00Z',
        },
      ],
      total: 1,
    });

    const res = await GET(new Request('http://localhost/api/screener/sip?sector=Information+Technology&limit=5'));
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Total-Count')).toBe('1');
    expect(res.headers.get('Cache-Control')).toContain('max-age=300');

    expect(runStockSipPage).toHaveBeenCalledWith(
      expect.objectContaining({
        sector: 'Information Technology',
        min_market_cap: 1000,
        min_avg_volume: 50000,
        sort_by: 'sip_xirr_5y',
        order: 'desc',
        limit: 5,
      }),
    );

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.error).toBeNull();
    expect(body.data.total).toBe(1);
    expect(body.data.rows).toHaveLength(1);
    expect(body.data.note).toContain('split-adjusted');
  });

  it('answers an outage with an uncached 503, not an empty success', async () => {
    runStockSipPage.mockResolvedValueOnce({ rows: [], total: 0, unavailable: true });

    const res = await GET(new Request('http://localhost/api/screener/sip'));

    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Total-Count')).toBeNull();
    expect(await res.json()).toEqual({
      success: false,
      data: null,
      error: 'The Stock SIP data is not available right now. Try again in a moment.',
    });
  });
});
