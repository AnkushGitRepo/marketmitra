import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  listHoldings: vi.fn<(userId: string) => Promise<Array<{ symbol: string }>>>(),
  createHolding: vi.fn(async (_userId: string, input: { symbol: string }) => ({ id: 'n1', ...input })),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
vi.mock('@/lib/holdings', () => ({ listHoldings: m.listHoldings }));
vi.mock('@/lib/holdingCommands', () => ({ createHolding: m.createHolding }));

const { POST } = await import('./route');
const { DuplicateHoldingError } = await import('@/lib/holdingErrors');

const post = (symbol: string) =>
  POST(new Request('http://localhost/api/holdings', { method: 'POST', body: JSON.stringify({ symbol, quantity: 1, avgPrice: 100 }) }));

beforeEach(() => {
  m.createHolding.mockClear();
  m.listHoldings.mockResolvedValue([{ symbol: 'TCS' }]);
});

describe('POST /api/holdings', () => {
  it('refuses a symbol already held, whatever its case, with a 409', async () => {
    const res = await post(' tcs ');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ success: false, error: expect.stringContaining('TCS') });
    expect(m.createHolding).not.toHaveBeenCalled();
  });

  it('answers the same 409 when another request added the symbol in the meantime', async () => {
    m.createHolding.mockRejectedValueOnce(new DuplicateHoldingError('INFY'));
    const res = await post('INFY');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ success: false, error: expect.stringContaining('You already hold INFY') });
  });

  it('adds a symbol not yet held', async () => {
    expect((await post('INFY')).status).toBe(201);
    expect(m.createHolding).toHaveBeenCalledTimes(1);
  });
});
