// Pure prompt/learning helpers for Mitra Redo (regenerate) turns.
// Keeps rejected response text untrusted-fenced and provides zero-cost session signals
// alongside rich contrast summaries for opt-in contrastive reflection.

import { untrusted } from '@/lib/ai/untrusted';
import { splitFollowUps } from '@/lib/mitra-chat/followUps';
import type { ToolOutcome } from './types';

export const REDO_TEMPERATURE = 0.7;
const MAX_REJECTED_EXCERPT_CHARS = 1200;
const MAX_REFLECTION_EXCERPT_CHARS = 120;

export interface RedoPromptContextInput {
  readonly previousReplyText: string;
  readonly previousToolNames?: readonly string[];
}

/**
 * Builds an anti-repetition prompt block when the user clicks Redo on a reply.
 * Ensures Mitra knows the user disliked the prior response and writes a genuinely different one.
 */
export function buildRedoPromptContext(input: RedoPromptContextInput): string {
  const cleaned = splitFollowUps(input.previousReplyText).body.trim();
  const lines = [
    '--- REDO INSTRUCTION (USER DISLIKED PREVIOUS REPLY) ---',
    'The user clicked Redo on your previous answer because they were not satisfied with it.',
    'Do NOT repeat the same opening, phrasing, structure, or generic summary from your rejected attempt.',
    'Write a genuinely fresh, noticeably improved response: take a different framing or angle, verify live facts with tools if you relied on memory or skipped data, and make the explanation sharper and more directly useful.',
    'Keep all factual grounding and compliance guardrails intact.',
  ];
  if (input.previousToolNames && input.previousToolNames.length > 0) {
    lines.push(`Tools used in the rejected attempt: ${input.previousToolNames.join(', ')}.`);
  }
  const safeExcerpt = untrusted(cleaned, MAX_REJECTED_EXCERPT_CHARS);
  if (safeExcerpt) {
    lines.push(`Rejected previous reply (do NOT repeat this wording or structure):\n<rejected_reply>${safeExcerpt}</rejected_reply>`);
  }
  return lines.join('\n');
}

/**
 * Deterministic zero-cost session learning hint when earlier replies in this conversation
 * received thumbs-down or Redo signals.
 */
export function buildSessionDislikeHint(dislikeCount: number): string {
  if (dislikeCount <= 0) return '';
  return [
    '--- SESSION FEEDBACK SIGNAL ---',
    `In this conversation, the user rejected or regenerated ${dislikeCount === 1 ? 'an earlier reply' : `${dislikeCount} earlier replies`}.`,
    'Adapt immediately: lead with the direct answer, cite verified tool figures, avoid repetitive filler, and keep formatting crisp.',
  ].join('\n');
}

/**
 * Formats a compact, injection-safe contrast summary for `reflectContrastiveTurn`
 * when the user clicks Redo with adaptive learning enabled.
 */
export function formatRedoReflectionSummary(input: {
  readonly previousReplyText: string;
  readonly toolCalls: readonly ToolOutcome[];
  readonly verificationIssues: readonly string[];
}): string {
  const parts: string[] = ['User clicked Redo (disliked previous response).'];
  if (input.toolCalls.length > 0) {
    parts.push(`Prior tools: ${input.toolCalls.map((t) => `${t.name}(${t.count}/${t.failed}err)`).join(', ')}.`);
  } else {
    parts.push('Prior reply called 0 tools.');
  }
  if (input.verificationIssues.length > 0) {
    parts.push(`Issues: ${input.verificationIssues.slice(0, 2).join('; ')}.`);
  }
  const excerpt = splitFollowUps(input.previousReplyText).body.replace(/\s+/g, ' ').trim();
  if (excerpt) {
    parts.push(`Rejected excerpt: ${untrusted(excerpt, MAX_REFLECTION_EXCERPT_CHARS)}`);
  }
  return parts.join(' ').slice(0, 320);
}
