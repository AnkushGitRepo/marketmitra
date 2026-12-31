import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';

const state = { limited: false, spawned: 0, tiers: [] as string[], company: 'found' as 'found' | 'unknown' | 'down' };

vi.mock('@/lib/rateLimit', () => ({
  withRateLimit: (h: (r: Request) => Promise<Response>, tier: string) => {
    state.tiers.push(tier);
    return async (r: Request) => (state.limited ? new Response(null, { status: 429 }) : h(r));
  },
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({
  getCompanyStrict: async () => {
    if (state.company === 'down') throw new DataServiceUnavailableError('/companies/ACC');
    return state.company === 'found' ? { symbol: 'ACC' } : null;
  },
}));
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
  state.company = 'found';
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
  it('404s a symbol the data service does not know', async () => {
    state.company = 'unknown';
    expect((await post()).status).toBe(404);
    expect(state.spawned).toBe(0);
  });
  it('502s, not 404, when the data service does not answer', async () => {
    state.company = 'down';
    const res = await post();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ success: false, error: 'The data service did not answer. Try again shortly.' });
    expect(state.spawned).toBe(0);
  });
});
