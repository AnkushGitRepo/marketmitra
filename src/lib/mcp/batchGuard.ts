// The MCP endpoint is rate limited per HTTP request, but the SDK accepts a JSON-RPC batch of up to 100
// messages in one POST, so one request could carry 100 tool calls. The current MCP spec no longer has
// batches, so they are refused here, before any tool runs.

type Handler = (req: Request) => Promise<Response> | Response;

export function withoutBatches(handler: Handler): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === 'POST') {
      const parsed: unknown = await req.clone().json().catch(() => undefined);
      if (Array.isArray(parsed)) {
        return Response.json(
          { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch requests are not supported. Send one JSON-RPC message per request.' } },
          { status: 400 }
        );
      }
    }
    return handler(req);
  };
}
