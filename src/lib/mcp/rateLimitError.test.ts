import { describe, expect, it, vi } from 'vitest';
import { withJsonRpcRateLimitError } from './rateLimitError';

const limited = () =>
  new Response(JSON.stringify({ success: false, data: null, error: 'Rate limit exceeded. Slow down and try again shortly.' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '12', 'RateLimit-Limit': '60', 'RateLimit-Remaining': '0' },
  });

const post = (body: string) => new Request('http://localhost/api/mcp', { method: 'POST', body });

describe('withJsonRpcRateLimitError', () => {
  it('answers a 429 as a JSON-RPC error for the request id, keeping the status and headers', async () => {
    const res = await withJsonRpcRateLimitError(limited)(post(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('12');
    expect(res.headers.get('RateLimit-Limit')).toBe('60');
    expect(await res.json()).toEqual({
      jsonrpc: '2.0',
      id: 7,
      error: { code: -32000, message: 'Rate limit exceeded. Slow down and try again shortly.' },
    });
  });

  it.each([
    ['a body that is not JSON', post('nope')],
    ['an id that is not a string or number', post(JSON.stringify({ id: { a: 1 } }))],
    ['a GET', new Request('http://localhost/api/mcp')],
  ])('uses a null id for %s', async (_, req) => {
    const res = await withJsonRpcRateLimitError(limited)(req);
    expect(((await res.json()) as { id: unknown }).id).toBeNull();
  });

  it('returns every other response untouched', async () => {
    const ok = new Response('{}', { status: 200 });
    const handler = vi.fn(async () => ok);
    expect(await withJsonRpcRateLimitError(handler)(post('{}'))).toBe(ok);
  });
});
