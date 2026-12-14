// Deterministic post-turn verifier for Mitra chat (#478, ADR 0089).
// Runs in <1ms across all 11 AI providers with zero extra LLM calls.

import { scanForTradeActions } from '@/lib/agents/tradeActionCheck';
import { UNRESTRICTED_DISCLAIMER, type PromptMode } from '@/lib/ai/promptMode';
import { splitFollowUps } from '@/lib/mitra-chat/followUps';
import { ASK_USER_TOOL } from '@/lib/mitra-chat/askUser';
import { MAX_TOOL_STEPS } from '@/lib/mitra-chat/limits';
import { HOLDING_PROPOSAL_TOOL } from '@/lib/mitra-chat/holdingProposal';
import { toolName, type PartLike } from '@/lib/mitra-chat/toolActivity';
import { isToolPartFailed, type ToolPartLike } from './ledger';
import type { ToolOutcome, TurnVerification, VerificationIssue } from './types';

const GUARDED_DISCLAIMER = 'This is a synthesis of public data, not investment advice.';
const MIN_SUBSTANTIVE_CHARS = 120;
const MIN_CITATION_CHECK_CHARS = 80;

const WEB_TOOLS = new Set(['web_search', 'fetch_page']);

export interface VerifyMitraTurnInput {
  readonly promptMode: PromptMode;
  readonly rawText: string;
  readonly toolCalls: readonly ToolOutcome[];
  readonly stepsCount: number;
  readonly maxSteps: number;
  readonly askUserCalled: boolean;
  readonly holdingProposalCalled: boolean;
  readonly aborted: boolean;
}

function hasWebCitation(bodyText: string): boolean {
  if (/sources?\s*:/i.test(bodyText)) return true;
  if (/https?:\/\/\S+/i.test(bodyText)) return true;
  // Bracket/parenthetical outlet + date e.g. "(Economic Times, 12 Nov 2026)"
  return /\([A-Za-z][^()\n]{2,45},\s*(?:\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{4}|\d{4}-\d{2}-\d{2})\)/.test(
    bodyText
  );
}

/**
 * Audits a finished Mitra reply for compliance, citations, tag integrity, tool failures,
 * and step-budget exhaustion without altering or stalling the stream.
 */
export function verifyMitraTurn(input: VerifyMitraTurnInput): TurnVerification {
  const issues: VerificationIssue[] = [];
  const raw = input.rawText.trim();
  const { body } = splitFollowUps(raw);
  const bodyText = body.trim();

  if (input.promptMode === 'guarded' && bodyText.length > 0) {
    const scan = scanForTradeActions(bodyText);
    if (!scan.ok) {
      issues.push({
        check: 'guarded_trade_actions',
        severity: 'fail',
        detail: `Guarded reply matched trade-action pattern (${scan.hits[0]}).`,
      });
    }
  }

  const expectsDisclaimer =
    !input.aborted &&
    !input.askUserCalled &&
    !input.holdingProposalCalled &&
    bodyText.length >= MIN_SUBSTANTIVE_CHARS;

  if (expectsDisclaimer) {
    const expected = input.promptMode === 'unrestricted' ? UNRESTRICTED_DISCLAIMER : GUARDED_DISCLAIMER;
    if (!bodyText.toLowerCase().includes(expected.toLowerCase())) {
      issues.push({
        check: 'disclaimer_present',
        severity: 'warn',
        detail: 'Reply omitted the required closing non-advice disclaimer.',
      });
    }
  }

  const usedWebSuccessfully = input.toolCalls.some((t) => WEB_TOOLS.has(t.name) && t.count > t.failed);
  if (usedWebSuccessfully && !input.aborted && bodyText.length >= MIN_CITATION_CHECK_CHARS && !hasWebCitation(bodyText)) {
    issues.push({
      check: 'web_sources_cited',
      severity: 'warn',
      detail: 'Web search was used without an inline source/date or Sources line.',
    });
  }

  if (raw.includes('<follow_ups>') && !raw.includes('</follow_ups>')) {
    issues.push({
      check: 'follow_ups_closed',
      severity: 'warn',
      detail: 'Reply left an unclosed <follow_ups> block.',
    });
  }

  const toolErrorCount = input.toolCalls.reduce((sum, t) => sum + t.failed, 0);
  if (toolErrorCount > 0) {
    issues.push({
      check: 'tool_reliability',
      severity: 'warn',
      detail: `${toolErrorCount} tool call${toolErrorCount === 1 ? '' : 's'} failed during this turn.`,
    });
  }

  if (input.maxSteps > 0 && input.stepsCount >= input.maxSteps) {
    issues.push({
      check: 'step_budget',
      severity: 'warn',
      detail: 'Reached the maximum tool step limit before completing.',
    });
  }

  return {
    passed: issues.every((i) => i.severity !== 'fail'),
    issues,
  };
}

/** Extracts text + tool flags from UIMessage parts so routes can run `verifyMitraTurn` directly. */
export function verifyFromParts(
  parts: readonly PartLike[],
  opts: {
    readonly promptMode: PromptMode;
    readonly toolCalls: readonly ToolOutcome[];
    readonly stepsCount: number;
    readonly maxSteps: number;
    readonly aborted: boolean;
  }
): TurnVerification {
  const rawText = parts
    .filter((p): p is PartLike & { text: string } => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n');
  const askUserCalled = parts.some((p) => p.type === `tool-${ASK_USER_TOOL}`);
  const holdingProposalCalled = parts.some((p) => p.type === `tool-${HOLDING_PROPOSAL_TOOL}`);
  return verifyMitraTurn({
    ...opts,
    rawText,
    askUserCalled,
    holdingProposalCalled,
  });
}

/**
 * Lightweight notice shown in MessageView ONLY when a completed reply ended with unrecovered
 * tool errors or hit the step budget — keeps clean (and self-corrected) turns clutter-free.
 */
export function clientVerifyNotice(parts: readonly ToolPartLike[], streaming: boolean, maxSteps = MAX_TOOL_STEPS): string | null {
  if (streaming) return null;
  const toolParts = parts.filter((p) => p.type.startsWith('tool-'));
  const lastFailedByTool = new Map<string, boolean>();
  for (const part of toolParts) {
    lastFailedByTool.set(toolName(part.type), isToolPartFailed(part));
  }
  const unrecovered = [...lastFailedByTool.entries()].filter(([, failed]) => failed).map(([name]) => name);
  if (unrecovered.length > 0) {
    const names = unrecovered.map((n) => n.replace(/_/g, ' ')).slice(0, 2).join(', ');
    return `Verification note: ${unrecovered.length} data lookup${unrecovered.length === 1 ? '' : 's'} (${names}) failed — double-check figures below.`;
  }
  if (toolParts.length >= maxSteps) {
    return 'Verification note: this reply reached the tool-step limit; ask a narrower follow-up if anything looks incomplete.';
  }
  return null;
}
