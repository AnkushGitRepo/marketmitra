// The shared limiter answers 429 with the REST envelope, which an MCP client cannot match to the request it sent.
// Only the body changes here: the status, the retry headers and the budget are the limiter's.

type Handler = (req: Request) => Promise<Response> | Response;

/** JSON-RPC's range for errors the server defines itself. */
const RATE_LIMITED = -32000;

async function requestId(req: Request): Promise<string | number | null> {
  if (req.method !== 'POST') return null;
  const parsed: unknown = await req.clone().json().catch(() => null);
  const id = (parsed as { id?: unknown } | null)?.id;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

export function withJsonRpcRateLimitError(handler: Handler): (req: Request) => Promise<Response> {
  return async (req) => {
    const res = await handler(req);
    if (res.status !== 429) return res;
    const body = { jsonrpc: '2.0', id: await requestId(req), error: { code: RATE_LIMITED, message: 'Rate limit exceeded. Slow down and try again shortly.' } };
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    return Response.json(body, { status: 429, headers });
  };
}
