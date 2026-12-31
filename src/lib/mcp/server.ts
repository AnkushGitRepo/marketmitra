// Adapts the tool definitions in ./tools.ts into MCP `registerTool` calls.
// Kept separate from tools.ts so the tools stay testable without pulling in
// the MCP SDK, and separate from the route so `registerMarketMitraTools` can
// be exercised against a fake server in tests.

import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { logEvent } from '@/lib/system/eventLog';
import { APP_VERSION } from '@/lib/version';
import type { McpServer } from '@modelcontextprotocol/server';
import { tools } from './tools';

export const MCP_SERVER_INFO = {
  name: 'marketmitra',
  version: APP_VERSION,
} as const;

/**
 * Register every MarketMitra tool on an MCP server instance. Each tool's
 * `run(args)` result is returned both as compact JSON text (broadest
 * client compatibility) and as `structuredContent` for clients that use it.
 */
export function registerMarketMitraTools(server: McpServer): void {
  for (const tool of tools) {
    server.registerTool(tool.name, { ...tool.config, annotations: { readOnlyHint: true, openWorldHint: true } }, async (args: unknown) => {
      try {
        const data = await tool.run(args as never);
        // Some clients the tools wrap mark an outage in the result (the screener does, for Mitra's chat); over MCP it is an error.
        if ((data as { unavailable?: unknown }).unavailable === true) throw new DataServiceUnavailableError(tool.name);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(data) }],
          structuredContent: data as Record<string, unknown>,
        };
      } catch (err) {
        // Anonymous callers get a generic line; the detail (hosts, driver text) goes to the system log only.
        await logEvent({
          level: 'warn',
          source: 'mcp',
          message: `Tool ${tool.name} failed`,
          meta: { error: err instanceof Error ? err.message.slice(0, 300) : 'unknown' },
        }).catch(() => undefined);
        const text =
          err instanceof DataServiceUnavailableError
            ? `Error: the data service is not answering, so ${tool.name} has no result. This does not mean there is no data. Try again shortly.`
            : `Error: ${tool.name} could not complete. Check the arguments and try again.`;
        return {
          content: [{ type: 'text' as const, text }],
          isError: true,
        };
      }
    });
  }
}
