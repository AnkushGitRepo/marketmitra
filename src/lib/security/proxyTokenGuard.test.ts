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

const authLog = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('@/lib/security/authFailureLog', () => ({ logAuthFailure: authLog.log }));

import proxy from '@/proxy';

const TOKEN = `mm_pat_r_${'a'.repeat(43)}`;
const call = async (path: string, headers: Record<string, string> = {}) =>
  (await proxy(new NextRequest(`http://localhost:3000${path}`, { headers }), {} as NextFetchEvent)) as Response | undefined;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'hosted');
  limit.check.mockReset().mockResolvedValue({ ok: false, limit: 1, remaining: 0, reset: 0 });
});
afterEach(() => vi.unstubAllEnvs());

describe('token requests to routes outside the allow-list', () => {
  it.each(['/api/mcp', '/api/ai/chat', '/api/insights/stock', '/api/mitra/conversations'])('are refused at %s before anything can look the token up', async (path) => {
    const res = await call(path, { authorization: `Bearer ${TOKEN}` });
    expect(res?.status).toBe(403);
    expect(limit.check).not.toHaveBeenCalled();
  });

  it('limits a listed read by IP before the per-token bucket', async () => {
    const res = await call('/api/holdings', { authorization: `Bearer ${TOKEN}` });
    expect(res?.status).toBe(429);
    expect(limit.check).toHaveBeenCalledWith(expect.anything(), 'default', { userId: null, ipAtAuthedRate: true });
  });

  it('leaves a request without a token to the route’s own limiter', async () => {
    await call('/api/mcp');
    expect(limit.check).not.toHaveBeenCalled();
  });
});

describe('refusals made by the proxy (#671)', () => {
  beforeEach(() => authLog.log.mockClear());

  it.each([
    ['a token on a route it cannot read', 'token-route', 'GET', '/api/mitra/memories', { authorization: `Bearer ${TOKEN}` }],
    ['a cross-site write', 'cross-site', 'POST', '/api/holdings', { origin: 'https://evil.example', host: 'localhost:3000' }],
  ])('logs %s and answers in the standard error envelope', async (_, reason, method, path, headers) => {
    const req = new NextRequest(`http://localhost:3000${path}`, { method, headers: headers as Record<string, string> });
    const res = (await proxy(req, {} as NextFetchEvent)) as Response;
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ success: false, data: null, error: expect.any(String) });
    expect(authLog.log).toHaveBeenCalledWith(reason, { method, path });
  });
});
