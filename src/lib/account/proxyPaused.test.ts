import { NextRequest, type NextFetchEvent } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The proxy is what applies the paused-account rule (ADR 0120); this checks the wiring on both of its API branches.
const m = vi.hoisted(() => ({ userId: 'u1' as string | null, paused: true }));

vi.mock('@clerk/nextjs/server', () => ({
  clerkMiddleware: (handler: (auth: unknown, req: unknown) => unknown) => (req: unknown) =>
    handler(Object.assign(async () => ({ userId: m.userId }), { protect: async () => {} }), req),
  createRouteMatcher: (patterns: string[]) => (req: { nextUrl: { pathname: string } }) =>
    patterns.some((p) => new RegExp(`^${p}$`).test(req.nextUrl.pathname)),
}));
vi.mock('@/lib/deployment-mode', () => ({ isHosted: () => true }));
vi.mock('@/lib/account/lifecycleStore', () => ({ isUserPaused: async () => m.paused }));
vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  rateLimitHeaders: () => ({}),
}));

const { default: proxy } = await import('@/proxy');

const call = async (method: string, path: string) =>
  (await proxy(new NextRequest(`https://app.example${path}`, { method }), {} as NextFetchEvent)) as Response | undefined;

beforeEach(() => {
  m.userId = 'u1';
  m.paused = true;
});

describe('proxy: paused accounts', () => {
  it('answers 423 to a mutating call and to the rate-limit-exempt AI routes', async () => {
    expect((await call('POST', '/api/holdings'))?.status).toBe(423);
    expect((await call('POST', '/api/ai/chat'))?.status).toBe(423);
    expect((await call('GET', '/api/insights/market'))?.status).toBe(423);
  });

  it('keeps reads and the account route open', async () => {
    expect((await call('GET', '/api/holdings'))?.status).toBe(200);
    expect((await call('POST', '/api/settings/account'))?.status).toBe(200);
  });

  it('does not touch an active account', async () => {
    m.paused = false;
    expect((await call('POST', '/api/holdings'))?.status).toBe(200);
    expect((await call('POST', '/api/ai/chat'))?.status).not.toBe(423);
  });
});
