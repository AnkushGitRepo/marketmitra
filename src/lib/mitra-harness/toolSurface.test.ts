import { describe, expect, it } from 'vitest';
import { tool } from 'ai';
import { z } from 'zod';
import { resolveToolSurface } from './toolSurface';

const stubTool = () =>
  tool({
    description: 'stub',
    inputSchema: z.object({}),
    execute: async () => ({ ok: true }),
  });

describe('resolveToolSurface', () => {
  const baseTools = {
    get_quote: stubTool(),
    create_alert: stubTool(),
    update_alert_params: stubTool(),
    set_alert_status: stubTool(),
  };

  it('withholds write tools, holding proposals, web search, and memory writes on attachment turns', () => {
    const res = resolveToolSurface({
      surface: 'workspace',
      hasAttachments: true,
      advisorToolsOnly: false,
      platformAccess: true,
      canSearchWeb: true,
      canWriteMemory: true,
      canShowCards: true,
      baseTools,
      platformTools: { call_platform_api: stubTool() },
      askUserTools: { ask_user: stubTool() },
      holdingProposalTools: { propose_holding_change: stubTool() },
      webTools: { web_search: stubTool() },
      memoryTools: { remember: stubTool() },
      a2uiTools: { show_notes: stubTool() },
    });

    expect(Object.keys(res.tools)).toEqual(['get_quote', 'call_platform_api', 'ask_user', 'show_notes']);
    expect(res.enabledGroups).toEqual(['core_read', 'platform_api', 'ask_user', 'a2ui_cards']);
    expect(res.withheldReasons).toHaveLength(1);
  });

  it('locks down to advisor tools only when advisorToolsOnly is true', () => {
    const res = resolveToolSurface({
      surface: 'workspace',
      hasAttachments: false,
      advisorToolsOnly: true,
      platformAccess: true,
      canSearchWeb: true,
      canWriteMemory: true,
      canShowCards: true,
      baseTools,
      advisorTools: { get_policy: stubTool() },
    });
    expect(Object.keys(res.tools)).toEqual(['get_policy']);
    expect(res.enabledGroups).toEqual(['advisor']);
  });
});
