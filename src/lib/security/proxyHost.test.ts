import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, type NextFetchEvent } from 'next/server';

vi.mock('@clerk/nextjs/server', () => ({
  clerkMiddleware: () => () => new Response(null, { status: 200 }),
  createRouteMatcher: (patterns: string[]) => (req: NextRequest) =>
    patterns.some((p) => new RegExp(`^${p}$`).test(req.nextUrl.pathname)),
}));
vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: vi.fn(),
  rateLimitResponse: vi.fn(),
  rateLimitHeaders: vi.fn(),
}));

import proxy from '@/proxy';

const call = (path: string, host: string) =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { host } }), {} as NextFetchEvent) as Response;

describe('proxy Host check', () => {
  afterEach(() => vi.unstubAllEnvs());

  const selfHost = () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'selfhost');
    vi.stubEnv('VERCEL', '');
  };

  it.each(['/api/settings/export', '/api/mcp', '/portfolio'])(
    'refuses a rebound Host on %s in self-host mode',
    async (path) => {
      selfHost();
      const res = call(path, 'evil.com:3000');
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toMatchObject({ success: false, data: null });
    }
  );

  it('lets a local Host through in self-host mode', () => {
    selfHost();
    expect(call('/api/settings/export', 'localhost:3000').status).toBe(200);
  });

  it('leaves the Host to Clerk and the platform when hosted', () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'hosted');
    expect(call('/portfolio', 'money.example.com').status).toBe(200);
  });

  it('leaves the Host to Vercel routing on a deliberate self-host copy there', () => {
    selfHost();
    vi.stubEnv('VERCEL', '1');
    expect(call('/portfolio', 'copy.vercel.app').status).toBe(200);
  });
});
