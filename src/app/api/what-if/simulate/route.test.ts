import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn(async (): Promise<string | null> => 'u1');
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
const getEnrichedHoldings = vi.fn(async () => [{ symbol: 'TCS', quantity: 10, avgPrice: 100, ltp: 100, sector: 'Technology' }]);
vi.mock('@/lib/dashboard/enrichedHoldings', () => ({ getEnrichedHoldings }));
const listCash = vi.fn(async () => [{ id: 'c1', label: 'Savings', amount: 500 }]);
vi.mock('@/lib/cash/store', () => ({ listCash }));

const { POST } = await import('./route');

const post = (body: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('u1');
});

describe('POST /api/what-if/simulate', () => {
  it('requires sign-in', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await post({ legs: [{ kind: 'trim', symbol: 'TCS', shares: 1 }] })).status).toBe(401);
  });

  it('runs the legs against this user’s holdings and cash', async () => {
    const res = await post({ legs: [{ kind: 'trim', symbol: 'tcs', shares: 5 }] });
    expect(res.status).toBe(200);
    expect(getEnrichedHoldings).toHaveBeenCalledWith('u1');
    expect(await res.json()).toMatchObject({ success: true, data: { before: { equity: 1000, cash: 500 }, after: { equity: 500, cash: 1000 }, warnings: [] } });
  });

  it('rejects missing, empty or non-positive legs', async () => {
    for (const bad of [{}, { legs: [] }, { legs: [{ kind: 'add', symbol: 'TCS', amount: -1 }] }, null]) {
      expect((await post(bad)).status).toBe(422);
    }
  });
});
