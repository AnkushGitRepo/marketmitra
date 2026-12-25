import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, type NextFetchEvent } from 'next/server';

vi.mock('@clerk/nextjs/server', () => ({
  clerkMiddleware: (handler: (auth: unknown, req: NextRequest) => Promise<Response | undefined>) => (req: NextRequest) =>
    handler(Object.assign(async () => ({ userId: null }), { protect: async () => undefined }), req),
  createRouteMatcher: (patterns: string[]) => (req: NextRequest) => patterns.some((p) => new RegExp(`^${p}$`).test(req.nextUrl.pathname)),
}));
const limit = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: limit.check,
  rateLimitResponse: () => new Response(null, { status: 429 }),
  rateLimitHeaders: () => ({}),
}));

import proxy from '@/proxy';

const TOKEN = `mm_pat_r_${'a'.repeat(43)}`;
const call = async (path: string, headers: Record<string, string> = {}) =>
  (await proxy(new NextRequest(`http://localhost:3000${path}`, { headers }), {} as NextFetchEvent)) as Response | undefined;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'hosted');
  limit.check.mockReset().mockResolvedValue({ ok: false, limit: 1, remaining: 0, reset: 0 });
});
afterEach(() => vi.unstubAllEnvs());

describe('token requests to routes that limit in their own handler', () => {
  it.each(['/api/mcp', '/api/ai/chat', '/api/insights/stock'])('are limited by IP before %s can look the token up', async (path) => {
    const res = await call(path, { authorization: `Bearer ${TOKEN}` });
    expect(res?.status).toBe(429);
    expect(limit.check).toHaveBeenCalledWith(expect.anything(), 'default', { userId: null, ipAtAuthedRate: true });
  });

  it('leaves a request without a token to the route’s own limiter', async () => {
    await call('/api/mcp');
    expect(limit.check).not.toHaveBeenCalled();
  });
});
