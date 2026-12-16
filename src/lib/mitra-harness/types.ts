import type { PromptMode } from '@/lib/ai/promptMode';

export type MitraSurface = 'workspace' | 'drawer';

export interface ToolOutcome {
  readonly name: string;
  readonly count: number;
  readonly failed: number;
}

export type VerificationCheckId =
  | 'guarded_trade_actions'
  | 'disclaimer_present'
  | 'web_sources_cited'
  | 'follow_ups_closed'
  | 'tool_reliability'
  | 'step_budget';

export interface VerificationIssue {
  readonly check: VerificationCheckId;
  readonly severity: 'warn' | 'fail';
  readonly detail: string;
}

export interface TurnVerification {
  readonly passed: boolean;
  readonly issues: readonly VerificationIssue[];
}

export interface TurnLedgerEntry {
  readonly id: string;
  readonly userId: string;
  readonly surface: MitraSurface;
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly provider: string;
  readonly model: string;
  readonly promptMode: PromptMode;
  readonly hasAttachments: boolean;
  readonly matchedPlaybooks: readonly string[];
  readonly enabledToolGroups: readonly string[];
  readonly stepsCount: number;
  readonly maxStepsReached: boolean;
  readonly toolCalls: readonly ToolOutcome[];
  readonly toolErrorCount: number;
  readonly retried: boolean;
  readonly aborted: boolean;
  readonly finishReason: string | null;
  readonly latencyMs: number;
  readonly verification: TurnVerification;
  readonly createdAt: Date;
}

export const FEEDBACK_RATINGS = ['up', 'down'] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

export const FEEDBACK_TAGS = [
  'helpful',
  'accurate_data',
  'wrong_data',
  'missed_notes',
  'tool_error',
  'too_verbose',
  'off_topic',
] as const;
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

export interface MessageFeedback {
  readonly id: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly rating: FeedbackRating;
  readonly tags: readonly FeedbackTag[];
  readonly note: string | null;
  readonly updatedAt: Date;
}
