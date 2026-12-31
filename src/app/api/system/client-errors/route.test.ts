import { beforeEach, describe, expect, it, vi } from 'vitest';

const recordError = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const getCurrentUserId = vi.fn<() => Promise<string | null>>(async () => 'local');
const checkRateLimit = vi.fn<(...args: unknown[]) => Promise<{ ok: boolean; limit: number; remaining: number; reset: number }>>(async () => ({ ok: true, limit: 0, remaining: 0, reset: 0 }));
vi.mock('@/lib/system/eventLog', () => ({}));
vi.mock('@/lib/system/uptimeStore', () => ({}));
vi.mock('next/server', async (original) => ({ ...(await original<object>()), after: (work: () => unknown) => void work() }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
vi.mock('@/lib/rateLimit', () => ({ checkRateLimit, rateLimitResponse: () => new Response(null, { status: 429 }) }));
vi.mock('@/lib/system/errorReport', async (original) => ({ ...(await original<object>()), recordError }));

const { POST } = await import('./route');

const valid = { name: 'TypeError', message: 'x is not a function', path: '/stock/TCS', boundary: 'app', digest: '12345' };
const post = (body: unknown) =>
  POST(new Request('http://localhost/api/system/client-errors', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => vi.clearAllMocks());

describe('POST /api/system/client-errors', () => {
  it('records the error against the page pattern', async () => {
    expect((await post(valid)).status).toBe(202);
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
    expect(recordError).toHaveBeenCalledWith({
      source: 'error:client',
      error: { name: 'TypeError', message: 'x is not a function', digest: '12345' },
      route: '/stock/[ticker]',
      meta: { boundary: 'app' },
    });
  });

  it('refuses a caller who is not signed in', async () => {
    getCurrentUserId.mockResolvedValueOnce(null);
    expect((await post(valid)).status).toBe(401);
    expect(recordError).not.toHaveBeenCalled();
  });

  it('is rate limited', async () => {
    checkRateLimit.mockResolvedValueOnce({ ok: false, limit: 10, remaining: 0, reset: 0 });
    expect((await post(valid)).status).toBe(429);
    expect(checkRateLimit).toHaveBeenCalledWith(expect.any(Request), 'clientError', { userId: 'local' });
    expect(recordError).not.toHaveBeenCalled();
  });

  it.each([
    ['not JSON', 'nope'],
    ['an unknown field', { ...valid, stack: 'x' }],
    ['a long message', { ...valid, message: 'x'.repeat(501) }],
    ['a full URL as the path', { ...valid, path: 'https://x.test/a' }],
    ['a huge body', 'x'.repeat(5000)],
  ])('rejects %s', async (_, body) => {
    expect((await post(body)).status).toBe(400);
    expect(recordError).not.toHaveBeenCalled();
  });
});
