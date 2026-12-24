import { describe, expect, it, vi } from 'vitest';
import { withoutBatches } from './batchGuard';

const post = (body: string) => new Request('http://x/api/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

describe('withoutBatches', () => {
  it('rejects a JSON-RPC batch with a JSON-RPC error and does not run the handler', async () => {
    const inner = vi.fn(async () => new Response('ok'));
    const res = await withoutBatches(inner)(post('[{"jsonrpc":"2.0","id":1,"method":"ping"},{"jsonrpc":"2.0","id":2,"method":"ping"}]'));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { jsonrpc: string; error: { code: number; message: string }; id: null };
    expect(body.jsonrpc).toBe('2.0');
    expect(body.error.code).toBe(-32600);
    expect(body.error.message).toMatch(/batch/i);
    expect(inner).not.toHaveBeenCalled();
  });

  it('passes a single request through, with the body still readable by the handler', async () => {
    const inner = vi.fn(async (req: Request) => new Response(await req.text()));
    const res = await withoutBatches(inner)(post('{"jsonrpc":"2.0","id":1,"method":"ping"}'));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"method":"ping"');
  });

  it('passes GET and unreadable bodies to the handler, which answers them itself', async () => {
    const inner = vi.fn(async () => new Response('handled', { status: 405 }));
    expect((await withoutBatches(inner)(new Request('http://x/api/mcp'))).status).toBe(405);
    expect((await withoutBatches(inner)(post('not json'))).status).toBe(405);
    expect(inner).toHaveBeenCalledTimes(2);
  });
});
