// Async contrastive reflector for Mitra chat (#480, ADR 0090).
// Distills at most one bounded workflow/tool/format heuristic from a contrastive failure
// signal (thumbs-down, retry contrast, or tool errors), strictly gated by user opt-in and
// a 5/day BYO-key cap. Never throws; failures are silently ignored.

import { z } from 'zod';
import { generateInsightObject } from '@/lib/ai/generate';
import type { AiConfig } from '@/lib/ai/providers';
import { untrusted } from '@/lib/ai/untrusted';
import type { FeedbackTag, ToolOutcome, TurnVerification } from '../types';
import {
  EXPERIENCE_SCOPES,
  MAX_EXPERIENCE_CHARS,
  MAX_TRIGGER_CHARS,
  canRunReflection,
  checkNewExperienceRule,
  type ExperienceEvidence,
} from './rules';
import type { ExperienceStore } from './store';

export const REFLECTOR_SYSTEM = [
  'You distill ONE short, reusable workflow, tool-use, or formatting lesson from a flawed AI assistant turn in an Indian-markets investing workspace.',
  'Contrast what went wrong (tool failures, missed notes, step exhaustion, verbosity, or user feedback) against what should happen next time.',
  'Strict boundaries: NEVER store user identity/account details, stock tickers/prices, buy/sell/hold advice, price targets, or anything weakening non-advice disclaimers or safety rules.',
  'If the issue was purely transient (e.g. an external API timeout) or no generalizable lesson exists, set shouldSave=false.',
].join(' ');

export const reflectorOutputSchema = z.object({
  shouldSave: z.boolean(),
  scope: z.enum(EXPERIENCE_SCOPES).optional(),
  trigger: z.string().trim().max(MAX_TRIGGER_CHARS * 2).optional(),
  rule: z.string().trim().max(MAX_EXPERIENCE_CHARS * 2).optional(),
});

export type ReflectorGenerator = (
  config: AiConfig,
  system: string,
  prompt: string
) => Promise<{ ok: true; object: z.infer<typeof reflectorOutputSchema> } | { ok: false; error: string }>;

const defaultGenerator: ReflectorGenerator = (config, system, prompt) =>
  generateInsightObject(config, system, prompt, reflectorOutputSchema, { maxOutputTokens: 320 });

export interface ReflectTurnInput {
  readonly userId: string;
  readonly aiConfig: AiConfig;
  readonly adaptiveLearningEnabled: boolean;
  readonly advisorToolsOnly: boolean;
  readonly hasAttachments: boolean;
  readonly evidence: ExperienceEvidence;
  readonly userQuestion: string;
  readonly toolCalls: readonly ToolOutcome[];
  readonly stepsCount: number;
  readonly maxSteps: number;
  readonly verification: TurnVerification;
  readonly matchedPlaybooks?: readonly string[];
  readonly feedbackTags?: readonly FeedbackTag[];
  readonly feedbackNote?: string | null;
  readonly priorAttemptSummary?: string | null;
  readonly now?: Date;
}

export interface ReflectOutcome {
  readonly saved: boolean;
  readonly updated?: boolean;
  readonly ruleId?: string;
  readonly skippedReason?: string;
}

function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function formatTrace(input: ReflectTurnInput): string {
  const tools = input.toolCalls.length
    ? input.toolCalls.map((t) => `${t.name} (calls=${t.count}, failed=${t.failed})`).join(', ')
    : 'none';
  const issues = input.verification.issues.length
    ? input.verification.issues.map((i) => `${i.check}: ${i.detail}`).join('; ')
    : 'none';
  const lines = [
    `Evidence type: ${input.evidence}`,
    `User query pattern: ${untrusted(input.userQuestion, 200)}`,
    `Matched playbooks: ${input.matchedPlaybooks?.join(', ') || 'none'}`,
    `Steps: ${input.stepsCount}/${input.maxSteps}`,
    `Tool outcomes: ${tools}`,
    `Verification issues: ${issues}`,
  ];
  if (input.feedbackTags && input.feedbackTags.length > 0) {
    lines.push(`User feedback tags: ${input.feedbackTags.join(', ')}`);
  }
  if (input.feedbackNote) {
    lines.push(`User feedback note: ${untrusted(input.feedbackNote, 200)}`);
  }
  if (input.priorAttemptSummary) {
    lines.push(`Prior failed/retried turn contrast: ${untrusted(input.priorAttemptSummary, 220)}`);
  }
  return lines.join('\n');
}

/**
 * Runs a single gated contrastive reflection call and stores a validated operational rule.
 * Never throws; caller treats it as fire-and-forget.
 */
export async function reflectContrastiveTurn(
  input: ReflectTurnInput,
  deps: { readonly store: ExperienceStore; readonly generate?: ReflectorGenerator }
): Promise<ReflectOutcome> {
  try {
    const usedWebFetch = input.toolCalls.some((t) => t.name === 'fetch_page' && t.count > 0);
    const toolErrorCount = input.toolCalls.reduce((s, t) => s + t.failed, 0);
    const isStructuralToolError = toolErrorCount > 0 || input.stepsCount >= input.maxSteps;
    const hasContrastiveSignal =
      input.evidence === 'thumbs_down' ||
      input.evidence === 'retry_contrast' ||
      toolErrorCount > 0 ||
      input.stepsCount >= input.maxSteps;

    const now = input.now ?? new Date();
    const day = utcDay(now);
    const reflectionsToday = await deps.store.countToday(input.userId, day);

    const gate = canRunReflection({
      adaptiveLearningEnabled: input.adaptiveLearningEnabled,
      advisorToolsOnly: input.advisorToolsOnly,
      hasAttachments: input.hasAttachments,
      usedWebFetch,
      reflectionsToday,
      hasContrastiveSignal,
      isStructuralToolError,
    });
    if (!gate.allowed) {
      return { saved: false, skippedReason: gate.reason };
    }

    const claimed = await deps.store.claimDailySlot(input.userId, day);
    if (!claimed) {
      return { saved: false, skippedReason: 'daily_cap_reached' };
    }

    const gen = await (deps.generate ?? defaultGenerator)(input.aiConfig, REFLECTOR_SYSTEM, formatTrace(input));
    if (!gen.ok || !gen.object.shouldSave || !gen.object.rule || !gen.object.trigger || !gen.object.scope) {
      return { saved: false, skippedReason: gen.ok ? 'no_generalizable_lesson' : 'model_failed' };
    }

    const existing = await deps.store.list(input.userId);
    const check = checkNewExperienceRule({ trigger: gen.object.trigger, rule: gen.object.rule }, existing);
    if (!check.ok) {
      return { saved: false, skippedReason: check.reason };
    }

    const persisted = check.duplicateOf
      ? await deps.store.update(input.userId, check.duplicateOf, {
          trigger: check.trigger,
          rule: check.rule,
          scope: gen.object.scope,
        })
      : await deps.store.add(input.userId, {
          scope: gen.object.scope,
          trigger: check.trigger,
          rule: check.rule,
          evidence: input.evidence,
        });

    if (!persisted) {
      return { saved: false, skippedReason: 'store_full_or_failed' };
    }
    return { saved: true, updated: check.duplicateOf !== null, ruleId: persisted.id };
  } catch {
    return { saved: false, skippedReason: 'unexpected_error' };
  }
}
