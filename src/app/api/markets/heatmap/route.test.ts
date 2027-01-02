import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getHeatmap } from '@/lib/heatmap/getHeatmap';

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/holdings', () => ({ listHoldings: vi.fn().mockResolvedValue([]) }));
vi.mock('@/lib/heatmap/getHeatmap', () => ({ getHeatmap: vi.fn() }));

const ask = (query: string) => GET(new Request(`http://localhost/api/markets/heatmap${query}`));
const map = { universe: 'nifty50' as const, tiles: [], missing: [], partial: false, asOf: '' };

beforeEach(() => {
  vi.mocked(getHeatmap).mockResolvedValue(map);
  vi.mocked(getCurrentUserId).mockResolvedValue('u1');
});

describe('GET /api/markets/heatmap', () => {
  it('rejects an unknown universe', async () => {
    expect((await ask('?universe=everything')).status).toBe(400);
  });

  it('refuses holdings without a session', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await ask('?universe=holdings')).status).toBe(401);
  });

  it('never lets holdings or an incomplete answer be cached', async () => {
    expect((await ask('?universe=holdings')).headers.get('cache-control')).toBe('private, no-store');
    expect((await ask('')).headers.get('cache-control')).toBe('public, s-maxage=300');
    vi.mocked(getHeatmap).mockResolvedValue({ ...map, partial: true });
    expect((await ask('')).headers.get('cache-control')).toBe('no-store');
  });
});
