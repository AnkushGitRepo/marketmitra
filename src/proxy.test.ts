import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFetchEvent, NextRequest } from 'next/server';

const mockIsHosted = vi.fn<() => boolean>();
const mockIsAllowedSelfHostName = vi.fn<(host: string | null, env: NodeJS.ProcessEnv) => boolean>();
const mockIsCrossSiteWrite = vi.fn<() => boolean>();
const mockCheckPatRequest = vi.fn();
const mockCheckRateLimit = vi.fn();
const mockRateLimitResponse = vi.fn();
const mockRateLimitHeaders = vi.fn();
const mockRefusePaused = vi.fn();
const mockIsUserPaused = vi.fn();
const mockAuthProtect = vi.fn();
const mockAuth = vi.fn();

vi.mock('@/lib/deployment-mode', () => ({
  isHosted: () => mockIsHosted(),
}));

vi.mock('@/lib/security/hostGuard', () => ({
  isAllowedSelfHostName: (host: string | null, env: NodeJS.ProcessEnv) => mockIsAllowedSelfHostName(host, env),
}));

vi.mock('@/lib/security/csrf', () => ({
  isCrossSiteWrite: () => mockIsCrossSiteWrite(),
}));

vi.mock('@/lib/tokens/pat', () => ({
  checkPatRequest: (input: unknown) => mockCheckPatRequest(input),
}));

vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  rateLimitResponse: (r: unknown) => mockRateLimitResponse(r),
  rateLimitHeaders: (r: unknown) => mockRateLimitHeaders(r),
}));

vi.mock('@/lib/account/pausedGate', () => ({
  refusePaused: (...args: unknown[]) => mockRefusePaused(...args),
}));

vi.mock('@/lib/account/lifecycleStore', () => ({
  isUserPaused: (userId: string) => mockIsUserPaused(userId),
}));

vi.mock('@clerk/nextjs/server', () => {
  const createRouteMatcher = (patterns: readonly string[]) => {
    const regexes = patterns.map((pattern) => new RegExp(`^${pattern.replace(/\(\.\*\)/g, '.*')}$`));
    return (req: { nextUrl: { pathname: string } }) => regexes.some((re) => re.test(req.nextUrl.pathname));
  };

  const clerkMiddleware = (handler: (auth: unknown, req: NextRequest) => Promise<Response | void>) => {
    const authFn = Object.assign(() => mockAuth(), { protect: () => mockAuthProtect() });
    return (req: NextRequest) => handler(authFn, req);
  };

  return { createRouteMatcher, clerkMiddleware };
});

import proxy from './proxy';

function makeRequest(
  path: string,
  options: { method?: string; headers?: Record<string, string> } = {}
): NextRequest {
  const method = options.method ?? 'GET';
  const headers = new Headers(options.headers ?? { host: 'localhost:3000' });
  const url = new URL(`http://localhost:3000${path}`);
  return {
    method,
    headers,
    nextUrl: { pathname: url.pathname },
  } as unknown as NextRequest;
}

const dummyEvent = {} as NextFetchEvent;

describe('proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.VERCEL;
    mockIsHosted.mockReturnValue(false);
    mockIsAllowedSelfHostName.mockReturnValue(true);
    mockIsCrossSiteWrite.mockReturnValue(false);
    mockCheckPatRequest.mockReturnValue({ kind: 'none' });
    mockAuth.mockResolvedValue({ userId: 'user_123' });
    mockAuthProtect.mockResolvedValue(undefined);
    mockRefusePaused.mockResolvedValue(null);
    mockIsUserPaused.mockResolvedValue(false);
    mockCheckRateLimit.mockResolvedValue({ ok: true, remaining: 59 });
    mockRateLimitHeaders.mockReturnValue({ 'X-RateLimit-Remaining': '59' });
    mockRateLimitResponse.mockReturnValue(new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429 }));
  });

  it('returns 403 for unrecognised Host in self-host mode outside Vercel', async () => {
    mockIsAllowedSelfHostName.mockReturnValue(false);
    const res = (await proxy(makeRequest('/dashboard', { headers: { host: 'evil.example' } }), dummyEvent)) as Response;
    expect(res.status).toBe(403);
    const body = (await res.json()) as { success: boolean; error: string };
    expect(body.success).toBe(false);
    expect(body.error).toContain('Unrecognised Host');
  });

  it('skips self-host Host check when VERCEL is set', async () => {
    process.env.VERCEL = '1';
    mockIsAllowedSelfHostName.mockReturnValue(false);
    const res = (await proxy(makeRequest('/dashboard'), dummyEvent)) as Response;
    expect(mockIsAllowedSelfHostName).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
  });

  it('blocks cross-site state-changing API writes with 403', async () => {
    mockIsCrossSiteWrite.mockReturnValue(true);
    const res = (await proxy(makeRequest('/api/holdings', { method: 'POST' }), dummyEvent)) as Response;
    expect(res.status).toBe(403);
    const body = (await res.json()) as { success: boolean; error: string };
    expect(body.error).toBe('Cross-site request blocked');
  });

  it('exempts /api/mcp from the CSRF check', async () => {
    mockIsCrossSiteWrite.mockReturnValue(true);
    const res = (await proxy(makeRequest('/api/mcp', { method: 'POST' }), dummyEvent)) as Response;
    expect(mockIsCrossSiteWrite).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
  });

  it('passes self-host requests straight through without invoking auth or rate limiting', async () => {
    mockIsHosted.mockReturnValue(false);
    const res = (await proxy(makeRequest('/api/holdings'), dummyEvent)) as Response;
    expect(res.status).toBe(200);
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it('returns the PAT denial response immediately in hosted mode', async () => {
    mockIsHosted.mockReturnValue(true);
    mockCheckPatRequest.mockReturnValue({ kind: 'deny', status: 403, error: 'Token not allowed on this route' });
    const res = (await proxy(makeRequest('/api/settings/account'), dummyEvent)) as Response;
    expect(res.status).toBe(403);
    const body = (await res.json()) as { success: boolean; error: string };
    expect(body.error).toBe('Token not allowed on this route');
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it('rate-limits PAT requests by IP first, then by token key, skips auth(), and attaches headers', async () => {
    mockIsHosted.mockReturnValue(true);
    mockCheckPatRequest.mockReturnValue({ kind: 'allow', rateKey: 'pat:hash123' });
    const res = (await proxy(makeRequest('/api/holdings'), dummyEvent)) as Response;
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockRefusePaused).not.toHaveBeenCalled();
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(2);
    expect(mockCheckRateLimit).toHaveBeenNthCalledWith(1, expect.anything(), 'default', {
      userId: null,
      ipAtAuthedRate: true,
    });
    expect(mockCheckRateLimit).toHaveBeenNthCalledWith(2, expect.anything(), 'default', {
      userId: 'pat:hash123',
    });
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('59');
  });

  it('returns 429 when the PAT IP pre-guard fails without hitting the token bucket', async () => {
    mockIsHosted.mockReturnValue(true);
    mockCheckPatRequest.mockReturnValue({ kind: 'allow', rateKey: 'pat:hash123' });
    mockCheckRateLimit.mockResolvedValueOnce({ ok: false, remaining: 0 });
    const res = (await proxy(makeRequest('/api/holdings'), dummyEvent)) as Response;
    expect(res.status).toBe(429);
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
  });

  it('returns the paused refusal response on rate-limited API routes', async () => {
    mockIsHosted.mockReturnValue(true);
    mockRefusePaused.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'paused' }), { status: 423 }));
    const res = (await proxy(makeRequest('/api/holdings', { method: 'POST' }), dummyEvent)) as Response;
    expect(res.status).toBe(423);
  });

  it('skips the default rate limiter on exempt API routes but still checks paused accounts', async () => {
    mockIsHosted.mockReturnValue(true);
    for (const path of ['/api/mcp', '/api/insights/stock', '/api/ai/chat', '/api/cron/status-check']) {
      vi.clearAllMocks();
      mockIsHosted.mockReturnValue(true);
      mockIsAllowedSelfHostName.mockReturnValue(true);
      mockIsCrossSiteWrite.mockReturnValue(false);
      mockCheckPatRequest.mockReturnValue({ kind: 'none' });
      mockAuth.mockResolvedValue({ userId: 'user_123' });
      mockRefusePaused.mockResolvedValue(null);
      await proxy(makeRequest(path), dummyEvent);
      expect(mockCheckRateLimit).not.toHaveBeenCalled();
      expect(mockRefusePaused).toHaveBeenCalledTimes(1);
    }
  });

  it('calls auth.protect() on protected hosted app pages and skips it on public pages', async () => {
    mockIsHosted.mockReturnValue(true);
    await proxy(makeRequest('/dashboard'), dummyEvent);
    expect(mockAuthProtect).toHaveBeenCalledTimes(1);

    mockAuthProtect.mockClear();
    await proxy(makeRequest('/privacy'), dummyEvent);
    expect(mockAuthProtect).not.toHaveBeenCalled();
  });
});
