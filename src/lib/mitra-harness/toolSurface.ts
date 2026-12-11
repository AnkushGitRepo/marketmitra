// Declarative tool-surface registry and security gating for Mitra chat (#478, ADR 0089).
// Centralises attachment isolation and advisor-only lockouts across /api/mitra/... and /api/ai/chat.

import type { ToolSet } from 'ai';
import type { MitraSurface } from './types';

export const WRITE_TOOL_NAMES = ['create_alert', 'update_alert_params', 'set_alert_status'] as const;

export type ToolGroupId =
  | 'core_read'
  | 'alerts_write'
  | 'platform_api'
  | 'ask_user'
  | 'holding_proposal'
  | 'skills'
  | 'web_search'
  | 'memory_write'
  | 'a2ui_cards'
  | 'advisor';

export interface ResolveToolSurfaceInput {
  readonly surface: MitraSurface;
  readonly hasAttachments: boolean;
  readonly advisorToolsOnly: boolean;
  readonly platformAccess: boolean;
  readonly canSearchWeb: boolean;
  readonly canWriteMemory: boolean;
  readonly canShowCards: boolean;
  readonly baseTools: ToolSet;
  readonly platformTools?: ToolSet;
  readonly askUserTools?: ToolSet;
  readonly holdingProposalTools?: ToolSet;
  readonly skillTools?: ToolSet;
  readonly webTools?: ToolSet;
  readonly memoryTools?: ToolSet;
  readonly a2uiTools?: ToolSet;
  readonly advisorTools?: ToolSet;
}

export interface ResolvedToolSurface {
  readonly tools: ToolSet;
  readonly enabledGroups: readonly ToolGroupId[];
  readonly withheldReasons: readonly string[];
}

function hasEntries(set: ToolSet | undefined): set is ToolSet {
  return Boolean(set && Object.keys(set).length > 0);
}

/**
 * Resolves the exact tool set exposed to the LLM for one turn and records why any
 * sensitive capabilities were withheld (e.g. attachments or advisor-only cooldowns).
 */
export function resolveToolSurface(input: ResolveToolSurfaceInput): ResolvedToolSurface {
  if (input.advisorToolsOnly) {
    return {
      tools: { ...(input.advisorTools ?? {}) },
      enabledGroups: hasEntries(input.advisorTools) ? ['advisor'] : [],
      withheldReasons: ['Advisor-only mode restricts the tool surface to policy advisor tools.'],
    };
  }

  const tools: ToolSet = {};
  const enabledGroups: ToolGroupId[] = [];
  const withheldReasons: string[] = [];

  const writeSet = new Set<string>(WRITE_TOOL_NAMES);
  let hasCoreRead = false;
  let hasAlertWrite = false;
  for (const [name, def] of Object.entries(input.baseTools)) {
    if (writeSet.has(name)) {
      if (input.hasAttachments) continue;
      tools[name] = def;
      hasAlertWrite = true;
    } else {
      tools[name] = def;
      hasCoreRead = true;
    }
  }
  if (hasCoreRead) enabledGroups.push('core_read');
  if (hasAlertWrite) enabledGroups.push('alerts_write');

  if (input.hasAttachments) {
    withheldReasons.push('Alert writes, holding proposals, web search, and saving memories are withheld while a file is attached.');
  }

  if (input.platformAccess && hasEntries(input.platformTools)) {
    Object.assign(tools, input.platformTools);
    enabledGroups.push('platform_api');
  }

  if (input.surface === 'workspace' && hasEntries(input.askUserTools)) {
    Object.assign(tools, input.askUserTools);
    enabledGroups.push('ask_user');
  }

  if (input.surface === 'workspace' && !input.hasAttachments && hasEntries(input.holdingProposalTools)) {
    Object.assign(tools, input.holdingProposalTools);
    enabledGroups.push('holding_proposal');
  }

  if (input.surface === 'workspace' && hasEntries(input.skillTools)) {
    Object.assign(tools, input.skillTools);
    enabledGroups.push('skills');
  }

  if (input.canSearchWeb && !input.hasAttachments && hasEntries(input.webTools)) {
    Object.assign(tools, input.webTools);
    enabledGroups.push('web_search');
  }

  if (input.canWriteMemory && !input.hasAttachments && hasEntries(input.memoryTools)) {
    Object.assign(tools, input.memoryTools);
    enabledGroups.push('memory_write');
  }

  if (input.surface === 'workspace' && input.canShowCards && hasEntries(input.a2uiTools)) {
    Object.assign(tools, input.a2uiTools);
    enabledGroups.push('a2ui_cards');
  }

  if (hasEntries(input.advisorTools)) {
    Object.assign(tools, input.advisorTools);
    enabledGroups.push('advisor');
  }

  return { tools, enabledGroups, withheldReasons };
}
