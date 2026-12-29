import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn(async (): Promise<string | null> => 'u1');
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
const getHolding = vi.fn(async (_userId: string, id: string) => (id === 'h1' ? { id, quantity: 15, avgPrice: 110 } : null));
vi.mock('@/lib/holdings', () => ({ getHolding }));
const saveLots = vi.fn(async () => undefined);
vi.mock('@/lib/tax/lotStore', () => ({ saveLots }));

const { PUT } = await import('./route');

const put = (body: unknown, id = 'h1') => PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const good = { lots: [{ quantity: 10, price: 100, purchaseDate: '2024-01-10' }, { quantity: 5, price: 130, purchaseDate: '2025-06-01' }] };

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('u1');
});

describe('PUT /api/holdings/[id]/lots', () => {
  it('requires sign-in', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await put(good)).status).toBe(401);
    expect(saveLots).not.toHaveBeenCalled();
  });
  it('saves lots that add up, and an empty list to go back to one lot', async () => {
    expect((await put(good)).status).toBe(200);
    expect(saveLots).toHaveBeenCalledWith('u1', 'h1', good.lots);
    expect((await put({ lots: [] })).status).toBe(200);
  });
  it('says what does not add up, and saves nothing', async () => {
    const res = await put({ lots: [good.lots[0]] });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain('10');
    expect((await put({ lots: [{ ...good.lots[0], price: 500 }, good.lots[1]] })).status).toBe(422);
    expect(saveLots).not.toHaveBeenCalled();
  });
  it('rejects bad input, and a holding that is not the user’s', async () => {
    expect((await put({})).status).toBe(422);
    expect((await put(good, 'other')).status).toBe(404);
  });
});
