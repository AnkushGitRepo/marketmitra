import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
const getHolding = vi.hoisted(() => vi.fn(async (_userId: string, id: string) => (id === 'h1' ? { id } : null)));
vi.mock('@/lib/holdings', () => ({ getHolding }));
const setPurchaseDate = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/tax/dates', () => ({ setPurchaseDate }));

const { PUT } = await import('./route');

const put = (id: string) => PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify({ purchaseDate: '2024-01-10' }) }), { params: Promise.resolve({ id }) });

beforeEach(() => vi.clearAllMocks());

describe('PUT /api/holdings/[id]/purchase-date', () => {
  it('saves the date for the user’s own holding', async () => {
    expect((await put('h1')).status).toBe(200);
    expect(getHolding).toHaveBeenCalledWith('u1', 'h1');
    expect(setPurchaseDate).toHaveBeenCalledWith('u1', 'h1', '2024-01-10');
  });

  it('refuses a holding that is not the user’s', async () => {
    expect((await put('other')).status).toBe(404);
    expect(setPurchaseDate).not.toHaveBeenCalled();
  });
});
