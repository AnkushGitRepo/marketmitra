import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetMarketOverview = vi.fn();

vi.mock('@/lib/markets/marketOverview', () => ({
  getMarketOverview: () => mockGetMarketOverview(),
}));

import { GET } from './route';

describe('GET /api/markets/overview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the market overview wrapped in the standard success envelope', async () => {
    const payload = { breadth: { advances: 30, declines: 20, unchanged: 0 }, sectors: [] };
    mockGetMarketOverview.mockResolvedValue(payload);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, s-maxage=60, stale-while-revalidate=120');
    expect(await res.json()).toEqual({ success: true, data: payload });
    expect(mockGetMarketOverview).toHaveBeenCalledTimes(1);
  });

  it('returns null/empty fields cleanly when the upstream data source is unavailable', async () => {
    const empty = { breadth: null, sectors: [] };
    mockGetMarketOverview.mockResolvedValue(empty);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ success: true, data: empty });
  });
});
