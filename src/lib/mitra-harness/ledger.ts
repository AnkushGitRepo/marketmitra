// Pure trajectory ledger builders and diagnostics for Mitra chat turns (#478, ADR 0089).
// Keeps MongoDB I/O out of this module (see ledgerStore.ts) so pure logic tests without a DB.

import type { PromptMode } from '@/lib/ai/promptMode';
import { toolName, type PartLike } from '@/lib/mitra-chat/toolActivity';
import type { MitraSurface, ToolOutcome, TurnLedgerEntry, TurnVerification } from './types';

export const TURN_LEDGER_RETENTION_DAYS = 90;

export interface BuildTurnLedgerInput {
  readonly userId: string;
  readonly surface: MitraSurface;
  readonly conversationId?: string | null;
  readonly messageId?: string | null;
  readonly provider: string;
  readonly model: string;
  readonly promptMode: PromptMode;
  readonly hasAttachments: boolean;
  readonly matchedPlaybooks: readonly string[];
  readonly enabledToolGroups: readonly string[];
  readonly stepsCount: number;
  readonly maxSteps: number;
  readonly toolCalls: readonly ToolOutcome[];
  readonly retried: boolean;
  readonly aborted: boolean;
  readonly finishReason: string | null;
  readonly latencyMs: number;
  readonly verification: TurnVerification;
  readonly now?: Date;
}

export type NewTurnLedgerEntry = Omit<TurnLedgerEntry, 'id'>;

export interface TurnLedgerStore {
  readonly record: (entry: NewTurnLedgerEntry) => Promise<void>;
  readonly list: (userId: string, limit?: number) => Promise<TurnLedgerEntry[]>;
  /** Removes a deleted chat's rows; returns how many. */
  readonly deleteByConversation: (userId: string, conversationId: string) => Promise<number>;
}

export interface ToolPartLike extends PartLike {
  readonly output?: unknown;
}

/** True when a tool result object represents a handled soft failure (`{ error }` or `{ ok: false }`). */
export function isToolOutputFailure(output: unknown): boolean {
  if (!output || typeof output !== 'object') return false;
  const o = output as { error?: unknown; ok?: unknown };
  if (typeof o.error === 'string' && o.error.trim().length > 0) return true;
  return o.ok === false;
}

/** True when a UIMessage tool part failed either via AI SDK `output-error` or a soft error payload. */
export function isToolPartFailed(part: ToolPartLike): boolean {
  if (part.state === 'output-error') return true;
  return part.state === 'output-available' && isToolOutputFailure(part.output);
}

/** Extracts per-tool invocation and failure counts from UIMessage parts (all tools, including memory/ask/cards). */
export function extractToolOutcomes(parts: readonly ToolPartLike[]): ToolOutcome[] {
  const counts = new Map<string, { count: number; failed: number }>();
  for (const part of parts) {
    if (!part.type.startsWith('tool-')) continue;
    const name = toolName(part.type);
    const prev = counts.get(name) ?? { count: 0, failed: 0 };
    counts.set(name, {
      count: prev.count + 1,
      failed: prev.failed + (isToolPartFailed(part) ? 1 : 0),
    });
  }
  return [...counts.entries()].map(([name, stats]) => ({ name, count: stats.count, failed: stats.failed }));
}

/** Pure builder for a PII-free turn ledger record. */
export function buildTurnLedgerEntry(input: BuildTurnLedgerInput): NewTurnLedgerEntry {
  const stepsCount = Math.max(0, Math.round(input.stepsCount));
  const toolCalls = input.toolCalls.map((t) => ({ name: t.name, count: t.count, failed: t.failed }));
  const toolErrorCount = toolCalls.reduce((sum, t) => sum + t.failed, 0);
  return {
    userId: input.userId,
    surface: input.surface,
    conversationId: input.conversationId ?? null,
    messageId: input.messageId ?? null,
    provider: input.provider,
    model: input.model,
    promptMode: input.promptMode,
    hasAttachments: input.hasAttachments,
    matchedPlaybooks: [...input.matchedPlaybooks],
    enabledToolGroups: [...input.enabledToolGroups],
    stepsCount,
    maxStepsReached: input.maxSteps > 0 && stepsCount >= input.maxSteps,
    toolCalls,
    toolErrorCount,
    retried: input.retried,
    aborted: input.aborted,
    finishReason: input.finishReason ?? null,
    latencyMs: Math.max(0, Math.round(input.latencyMs)),
    verification: {
      passed: input.verification.passed,
      issues: input.verification.issues.map((i) => ({ ...i })),
    },
    createdAt: input.now ?? new Date(),
  };
}

export interface LedgerSummary {
  readonly totalTurns: number;
  readonly failedToolTurns: number;
  readonly maxStepsHits: number;
  readonly verificationFailures: number;
  readonly retriedTurns: number;
  readonly abortedTurns: number;
  readonly avgLatencyMs: number;
}

/** Aggregates structural turn metrics cleanly for diagnostics. */
export function summarizeTurnLedger(
  entries: readonly Pick<TurnLedgerEntry, 'toolErrorCount' | 'maxStepsReached' | 'verification' | 'retried' | 'aborted' | 'latencyMs'>[]
): LedgerSummary {
  const totalTurns = entries.length;
  if (totalTurns === 0) {
    return { totalTurns: 0, failedToolTurns: 0, maxStepsHits: 0, verificationFailures: 0, retriedTurns: 0, abortedTurns: 0, avgLatencyMs: 0 };
  }
  let failedToolTurns = 0;
  let maxStepsHits = 0;
  let verificationFailures = 0;
  let retriedTurns = 0;
  let abortedTurns = 0;
  let totalLatency = 0;
  for (const e of entries) {
    if (e.toolErrorCount > 0) failedToolTurns += 1;
    if (e.maxStepsReached) maxStepsHits += 1;
    if (!e.verification.passed) verificationFailures += 1;
    if (e.retried) retriedTurns += 1;
    if (e.aborted) abortedTurns += 1;
    totalLatency += e.latencyMs;
  }
  return {
    totalTurns,
    failedToolTurns,
    maxStepsHits,
    verificationFailures,
    retriedTurns,
    abortedTurns,
    avgLatencyMs: Math.round(totalLatency / totalTurns),
  };
}

/** Best-effort write: telemetry failures must never interrupt or fail a streamed reply. */
export async function recordTurnLedger(entry: NewTurnLedgerEntry, store: TurnLedgerStore): Promise<void> {
  try {
    await store.record(entry);
  } catch {
    /* best-effort only */
  }
}
