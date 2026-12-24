import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { page: { items: [], next_cursor: null } as unknown, calls: [] as unknown[] };
vi.mock('@/lib/dashboard/newsApi', () => ({
  getNewsOrNull: async (opts: unknown) => {
    state.calls.push(opts);
    return state.page;
  },
}));

const { GET } = await import('./route');
const get = (qs: string) => GET(new Request(`http://x/api/news?${qs}`));

beforeEach(() => {
  state.page = { items: [], next_cursor: null };
  state.calls = [];
});

describe('GET /api/news', () => {
  it('passes only well-formed symbols, at most ten', async () => {
    const many = Array.from({ length: 14 }, (_, i) => `SYM${i}`).join(',');
    await get(`symbols=reliance,<script>,${many}`);
    const { symbols } = state.calls[0] as { symbols: string[] };
    expect(symbols).toHaveLength(10);
    expect(symbols[0]).toBe('RELIANCE');
    expect(symbols).not.toContain('<SCRIPT>');
  });

  it('answers 502 when the data service is unreachable, not an empty feed', async () => {
    state.page = null;
    const res = await get('limit=20');
    expect(res.status).toBe(502);
  });

  it('answers the page when the service is up', async () => {
    state.page = { items: [{ url: 'u' }], next_cursor: 'c' };
    const res = await get('limit=20');
    expect(res.status).toBe(200);
    expect((await res.json()).next_cursor).toBe('c');
  });
});
