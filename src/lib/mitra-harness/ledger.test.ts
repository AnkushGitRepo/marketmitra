import { describe, expect, it, vi } from 'vitest';
import { buildTurnLedgerEntry, extractToolOutcomes, recordTurnLedger, summarizeTurnLedger } from './ledger';

describe('extractToolOutcomes', () => {
  it('groups repeated tool calls and counts both hard and soft failures across all tool parts', () => {
    const outcomes = extractToolOutcomes([
      { type: 'text', text: 'Checking…' },
      { type: 'tool-get_quote', state: 'output-available', output: { count: 1 } },
      { type: 'tool-get_quote', state: 'output-error' },
      { type: 'tool-call_platform_api', state: 'output-available', output: { ok: false, error: 'not found' } },
      { type: 'tool-remember', state: 'output-available', output: { saved: false, reason: 'policy' } },
    ]);
    expect(outcomes).toEqual([
      { name: 'get_quote', count: 2, failed: 1 },
      { name: 'call_platform_api', count: 1, failed: 1 },
      { name: 'remember', count: 1, failed: 0 },
    ]);
  });
});

describe('buildTurnLedgerEntry', () => {
  it('computes maxStepsReached, toolErrorCount, and omits PII', () => {
    const now = new Date('2026-12-08T09:00:00Z');
    const entry = buildTurnLedgerEntry({
      userId: 'u1',
      surface: 'workspace',
      conversationId: 'c1',
      messageId: 'm1',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      promptMode: 'guarded',
      hasAttachments: false,
      matchedPlaybooks: ['screener@1.0.0'],
      enabledToolGroups: ['market_data', 'screener'],
      stepsCount: 9,
      maxSteps: 9,
      toolCalls: [
        { name: 'run_screener', count: 2, failed: 1 },
        { name: 'open_screener', count: 1, failed: 0 },
      ],
      retried: false,
      aborted: false,
      finishReason: 'stop',
      latencyMs: 1420.6,
      verification: { passed: true, issues: [] },
      now,
    });
    expect(entry).toMatchObject({
      maxStepsReached: true,
      toolErrorCount: 1,
      latencyMs: 1421,
      createdAt: now,
    });
    expect('prompt' in entry).toBe(false);
    expect('text' in entry).toBe(false);
  });
});

describe('summarizeTurnLedger', () => {
  it('returns zeroed metrics for empty history and aggregates counts accurately', () => {
    expect(summarizeTurnLedger([])).toEqual({
      totalTurns: 0,
      failedToolTurns: 0,
      maxStepsHits: 0,
      verificationFailures: 0,
      retriedTurns: 0,
      abortedTurns: 0,
      avgLatencyMs: 0,
    });
    expect(
      summarizeTurnLedger([
        { toolErrorCount: 1, maxStepsReached: false, verification: { passed: true, issues: [] }, retried: true, aborted: false, latencyMs: 1000 },
        { toolErrorCount: 0, maxStepsReached: true, verification: { passed: false, issues: [] }, retried: false, aborted: true, latencyMs: 2000 },
      ])
    ).toEqual({
      totalTurns: 2,
      failedToolTurns: 1,
      maxStepsHits: 1,
      verificationFailures: 1,
      retriedTurns: 1,
      abortedTurns: 1,
      avgLatencyMs: 1500,
    });
  });
});

describe('recordTurnLedger', () => {
  it('swallows store errors so telemetry never breaks chat streaming', async () => {
    const failing = {
      record: vi.fn(async () => {
        throw new Error('db down');
      }),
      list: vi.fn(async () => []),
      deleteByConversation: vi.fn(async () => 0),
    };
    const entry = buildTurnLedgerEntry({
      userId: 'u1',
      surface: 'drawer',
      provider: 'gemini',
      model: 'default',
      promptMode: 'guarded',
      hasAttachments: false,
      matchedPlaybooks: [],
      enabledToolGroups: [],
      stepsCount: 1,
      maxSteps: 9,
      toolCalls: [],
      retried: false,
      aborted: false,
      finishReason: 'stop',
      latencyMs: 250,
      verification: { passed: true, issues: [] },
    });
    await expect(recordTurnLedger(entry, failing)).resolves.toBeUndefined();
    expect(failing.record).toHaveBeenCalledTimes(1);
  });
});
