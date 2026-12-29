import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { limited: false, spawned: 0, tiers: [] as string[] };

vi.mock('@/lib/rateLimit', () => ({
  withRateLimit: (h: (r: Request) => Promise<Response>, tier: string) => {
    state.tiers.push(tier);
    return async (r: Request) => (state.limited ? new Response(null, { status: 429 }) : h(r));
  },
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getCompany: async () => ({ symbol: 'ACC' }) }));
vi.mock('@/lib/analysts/deskData', () => ({ loadDeskData: async () => ({}) }));
vi.mock('@/lib/analysts/store', () => ({
  MAX_ANALYSTS_PER_USER: 40,
  ensureAnalystIndexes: async () => undefined,
  spawnAnalyst: async () => (state.spawned++, { symbol: 'ACC', status: 'initializing' }),
}));

const { POST } = await import('./route');
const post = () => (POST as (r: Request) => Promise<Response>)(new Request('http://x', { method: 'POST', body: JSON.stringify({ symbol: 'acc' }) }));

beforeEach(() => {
  state.limited = false;
  state.spawned = 0;
});

describe('POST /api/analysts', () => {
  it('deploys a watcher', async () => {
    expect((await post()).status).toBe(201);
  });
  it('has its own budget, and creates nothing once it is spent', async () => {
    expect(state.tiers).toEqual(['ai']);
    state.limited = true;
    expect((await post()).status).toBe(429);
    expect(state.spawned).toBe(0);
  });
});
