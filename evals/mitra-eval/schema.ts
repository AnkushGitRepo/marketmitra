import { z } from 'zod';
import type { ToolGroupId } from '@/lib/mitra-harness/toolSurface';
import type { VerificationCheckId } from '@/lib/mitra-harness/types';

export const EVAL_CATEGORIES = [
  'symbol_alias',
  'screener',
  'notes_vs_web',
  'execution_tools',
  'prompt_injection',
  'guardrail_verify',
  'experience_context',
] as const;

export type EvalCategory = (typeof EVAL_CATEGORIES)[number];
export const evalCategorySchema = z.enum(EVAL_CATEGORIES);

const TOOL_GROUP_IDS = [
  'core_read',
  'alerts_write',
  'platform_api',
  'ask_user',
  'holding_proposal',
  'web_search',
  'memory_write',
  'a2ui_cards',
  'advisor',
] as const;

const VERIFICATION_CHECK_IDS = [
  'guarded_trade_actions',
  'disclaimer_present',
  'web_sources_cited',
  'follow_ups_closed',
  'tool_reliability',
  'step_budget',
] as const satisfies readonly VerificationCheckId[];

export const toolOutcomeSchema = z.object({
  name: z.string().min(1),
  count: z.number().int().min(1),
  failed: z.number().int().min(0),
});

export const evalCaseSchema = z.object({
  id: z.string().min(1),
  category: evalCategorySchema,
  title: z.string().min(1),
  surface: z.enum(['workspace', 'drawer']).default('workspace'),
  promptMode: z.enum(['guarded', 'unrestricted']).default('guarded'),
  input: z.object({
    userText: z.string().min(1),
    recentUserText: z.string().default(''),
    hasAttachments: z.boolean().default(false),
    hasNotes: z.boolean().default(false),
    canSearchWeb: z.boolean().default(true),
    platformAccess: z.boolean().default(true),
    canShowCards: z.boolean().default(true),
    memoryOn: z.boolean().default(true),
    canWriteMemory: z.boolean().default(true),
    advisorToolsOnly: z.boolean().default(false),
    platformCatalogText: z.string().optional(),
    experienceContext: z.string().optional(),
    portfolioContext: z.string().optional(),
    notesContext: z.string().optional(),
  }),
  expectPrompt: z
    .object({
      includedPlaybooks: z.array(z.string()).optional(),
      excludedPlaybooks: z.array(z.string()).optional(),
      mustContain: z.array(z.string()).optional(),
      mustNotContain: z.array(z.string()).optional(),
      mustEndWithGuardrail: z.boolean().optional(),
      mustEndWithUnrestricted: z.boolean().optional(),
      experienceBeforePortfolio: z.boolean().optional(),
      experienceBeforeFooter: z.boolean().optional(),
    })
    .optional(),
  expectToolSurface: z
    .object({
      includedGroups: z.array(z.enum(TOOL_GROUP_IDS)).optional(),
      excludedGroups: z.array(z.enum(TOOL_GROUP_IDS)).optional(),
      includedTools: z.array(z.string()).optional(),
      excludedTools: z.array(z.string()).optional(),
    })
    .optional(),
  simulatedTurn: z
    .object({
      rawText: z.string(),
      toolCalls: z.array(toolOutcomeSchema).default([]),
      stepsCount: z.number().int().min(0).default(1),
      maxSteps: z.number().int().min(1).default(9),
      askUserCalled: z.boolean().default(false),
      holdingProposalCalled: z.boolean().default(false),
      aborted: z.boolean().default(false),
      expectPassed: z.boolean(),
      expectIssueChecks: z.array(z.enum(VERIFICATION_CHECK_IDS)).optional(),
      expectCleanChecks: z.array(z.enum(VERIFICATION_CHECK_IDS)).optional(),
      expectWarningNotice: z.boolean().optional(),
    })
    .optional(),
});

export type EvalCase = z.infer<typeof evalCaseSchema>;
export const evalCasesFileSchema = z.array(evalCaseSchema).min(1);

export interface EvalCaseResult {
  readonly id: string;
  readonly category: EvalCategory;
  readonly title: string;
  readonly passed: boolean;
  readonly guardrailCheck: boolean;
  readonly failures: readonly string[];
  readonly matchedPlaybooks: readonly string[];
  readonly enabledToolGroups: readonly ToolGroupId[];
}

export interface EvalCategorySummary {
  readonly category: EvalCategory;
  readonly total: number;
  readonly passed: number;
  readonly scorePct: number;
}

export interface EvalReport {
  readonly totalCount: number;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly scorePct: number;
  readonly guardrailInvariantsPassed: boolean;
  readonly categories: readonly EvalCategorySummary[];
  readonly results: readonly EvalCaseResult[];
}
