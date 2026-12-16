import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: vi.fn(async () => 'u1') }));
const updateHolding = vi.fn(async () => ({ id: 'h1' }));
const deleteHolding = vi.fn(async () => true);
vi.mock('@/lib/holdings', () => ({ updateHolding, deleteHolding }));
vi.mock('@/lib/rag/userSync', () => ({ resyncUserHoldings: vi.fn() }));

const { PATCH, DELETE } = await import('./route');

const params = { params: Promise.resolve({ id: 'h1' }) };
const remove = (body?: unknown) => DELETE(new Request('http://x', { method: 'DELETE', ...(body ? { body: JSON.stringify(body) } : {}) }), params);

beforeEach(() => vi.clearAllMocks());

describe('/api/holdings/[id] sale price', () => {
  it('passes it on with a removal and with an update', async () => {
    await remove({ salePrice: 120, reason: 'done' });
    expect(deleteHolding).toHaveBeenCalledWith('u1', 'h1', { salePrice: 120, reason: 'done' });
    await PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify({ quantity: 1, avgPrice: 100, salePrice: 120 }) }), params);
    expect(updateHolding).toHaveBeenCalledWith('u1', 'h1', { quantity: 1, avgPrice: 100 }, { reason: undefined, salePrice: 120 });
  });
  it('still removes with no body', async () => {
    expect((await remove()).status).toBe(200);
    expect(deleteHolding).toHaveBeenCalledWith('u1', 'h1', {});
  });
  it('refuses a bad price and keeps the holding', async () => {
    expect((await remove({ salePrice: -1 })).status).toBe(422);
    expect(deleteHolding).not.toHaveBeenCalled();
  });
});
