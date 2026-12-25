import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  listHoldings: vi.fn<(userId: string) => Promise<Array<{ symbol: string }>>>(),
  addHolding: vi.fn(async (_userId: string, input: { symbol: string }) => ({ id: 'n1', ...input })),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
vi.mock('@/lib/holdings', () => ({ addHolding: m.addHolding, listHoldings: m.listHoldings }));
vi.mock('@/lib/alerts/guardrails', () => ({ createGuardrailAlertsForHolding: async () => [] }));
vi.mock('@/lib/rag/userSync', () => ({ resyncUserHoldings: async () => {} }));
vi.mock('@/lib/analysts/spawn', () => ({ autoSpawnForHolding: async () => {} }));

const { POST } = await import('./route');

const post = (symbol: string) =>
  POST(new Request('http://localhost/api/holdings', { method: 'POST', body: JSON.stringify({ symbol, quantity: 1, avgPrice: 100 }) }));

beforeEach(() => {
  m.addHolding.mockClear();
  m.listHoldings.mockResolvedValue([{ symbol: 'TCS' }]);
});

describe('POST /api/holdings', () => {
  it('refuses a symbol already held, whatever its case, with a 409', async () => {
    const res = await post(' tcs ');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ success: false, error: expect.stringContaining('TCS') });
    expect(m.addHolding).not.toHaveBeenCalled();
  });

  it('adds a symbol not yet held', async () => {
    expect((await post('INFY')).status).toBe(201);
    expect(m.addHolding).toHaveBeenCalledTimes(1);
  });
});
