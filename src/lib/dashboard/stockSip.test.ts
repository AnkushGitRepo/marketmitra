import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTopHistoricalSips, runStockSipPage } from './stockSip';

describe('stockSip client', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('parses X-Total-Count header and JSON rows from fundamentals-api', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([{ symbol: 'INFY', sip_xirr_5y: 18.2 }]), {
        status: 200,
        headers: { 'x-total-count': '42', 'content-type': 'application/json' },
      }),
    );
    global.fetch = mockFetch as typeof fetch;

    const page = await runStockSipPage({ min_market_cap: 1000, min_avg_volume: 50000 });
    expect(page.total).toBe(42);
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]?.symbol).toBe('INFY');
    expect(mockFetch.mock.calls[0]?.[0]).toContain('/screener/sip?');
  });

  it.each([
    ['is unreachable', () => Promise.reject(new Error('ECONNREFUSED'))],
    ['answers an error status', () => Promise.resolve(new Response('{}', { status: 503 }))],
    ['answers a body that is not JSON', () => Promise.resolve(new Response('<html>'))],
    ['answers JSON that is not a list', () => Promise.resolve(new Response('{"detail":"waking up"}'))],
  ])('marks the page unavailable without throwing when fundamentals-api %s', async (_name, respond) => {
    global.fetch = vi.fn(respond) as typeof fetch;
    const page = await runStockSipPage({ min_market_cap: 1000 });
    expect(page).toEqual({ rows: [], total: 0, unavailable: true });
  });

  it('does not mark a filter that matches nothing as unavailable', async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response('[]', { headers: { 'x-total-count': '0' } })) as typeof fetch;
    await expect(runStockSipPage()).resolves.toEqual({ rows: [], total: 0 });
  });

  it('tells the dashboard an outage (null) apart from no leaders ([])', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) as typeof fetch;
    await expect(getTopHistoricalSips()).resolves.toBeNull();
    global.fetch = vi.fn().mockResolvedValue(new Response('[]')) as typeof fetch;
    await expect(getTopHistoricalSips()).resolves.toEqual([]);
  });

  it('requests top 5 historical SIP leaders with liquidity/cap floors', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([{ symbol: 'TCS', sip_xirr_3y: 15.8 }]), {
        status: 200,
        headers: { 'x-total-count': '1', 'content-type': 'application/json' },
      }),
    );
    global.fetch = mockFetch as typeof fetch;

    const rows = await getTopHistoricalSips({ tenure: '3Y', sector: 'IT' });
    expect(rows).toHaveLength(1);
    const url = String(mockFetch.mock.calls[0]?.[0]);
    expect(url).toContain('sort_by=sip_xirr_3y');
    expect(url).toContain('min_market_cap=1000');
    expect(url).toContain('min_avg_volume=50000');
    expect(url).toContain('limit=5');
    expect(url).toContain('sector=IT');
  });
});
