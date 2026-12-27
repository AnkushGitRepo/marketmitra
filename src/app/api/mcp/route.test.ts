import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockMcpHandler, registeredTiers } = vi.hoisted(() => ({
  mockMcpHandler: vi.fn(),
  registeredTiers: [] as string[],
}));

vi.mock('mcp-handler', () => ({
  createMcpHandler: () => mockMcpHandler,
}));

vi.mock('@/lib/mcp/server', () => ({
  registerMarketMitraTools: vi.fn(),
  MCP_SERVER_INFO: { name: 'marketmitra', version: '0.0.0' },
}));

vi.mock('@/lib/rateLimit', () => ({
  withRateLimit: (fn: unknown, tier: string) => {
    registeredTiers.push(tier);
    return fn;
  },
}));

import { GET, POST } from './route';

describe('/api/mcp route', () => {
  beforeEach(() => {
    mockMcpHandler.mockReset();
    mockMcpHandler.mockResolvedValue(new Response(JSON.stringify({ jsonrpc: '2.0', result: {}, id: 1 }), { status: 200 }));
  });

  it('registers the mcp rate-limit tier and exports GET and POST', () => {
    expect(registeredTiers).toEqual(['mcp']);
    expect(typeof GET).toBe('function');
    expect(typeof POST).toBe('function');
    expect(GET).toBe(POST);
  });

  it('rejects JSON-RPC batch arrays with 400 and code -32600 without invoking the handler', async () => {
    const req = new Request('http://localhost/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{ jsonrpc: '2.0', method: 'tools/list', id: 1 }]),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: number; message: string } };
    expect(body.error.code).toBe(-32600);
    expect(mockMcpHandler).not.toHaveBeenCalled();
  });

  it('passes valid single JSON-RPC requests through to the MCP handler', async () => {
    const req = new Request('http://localhost/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockMcpHandler).toHaveBeenCalledTimes(1);
  });

  it('passes GET requests through to the MCP handler', async () => {
    const req = new Request('http://localhost/api/mcp', { method: 'GET' });
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(mockMcpHandler).toHaveBeenCalledTimes(1);
  });
});
