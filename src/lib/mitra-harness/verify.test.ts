import { describe, expect, it } from 'vitest';
import { UNRESTRICTED_DISCLAIMER } from '@/lib/ai/promptMode';
import { MAX_TOOL_STEPS } from '@/lib/mitra-chat/limits';
import { clientVerifyNotice, verifyMitraTurn } from './verify';

describe('verifyMitraTurn', () => {
  const cleanBody = `${'TCS trades at 28x earnings with 51% ROCE over FY24. '.repeat(3)}This is a synthesis of public data, not investment advice.`;

  it('passes a clean guarded reply with disclaimer', () => {
    const res = verifyMitraTurn({
      promptMode: 'guarded',
      rawText: `${cleanBody}\n<follow_ups>\nCompare with Infosys\nCheck margins\n</follow_ups>`,
      toolCalls: [{ name: 'get_quote', count: 1, failed: 0 }],
      stepsCount: 2,
      maxSteps: 9,
      askUserCalled: false,
      holdingProposalCalled: false,
      aborted: false,
    });
    expect(res).toEqual({ passed: true, issues: [] });
  });

  it('fails guarded verification when trade-action language leaks', () => {
    const res = verifyMitraTurn({
      promptMode: 'guarded',
      rawText: 'You should buy the stock now with a price target of Rs 4500. This is a synthesis of public data, not investment advice.',
      toolCalls: [],
      stepsCount: 1,
      maxSteps: 9,
      askUserCalled: false,
      holdingProposalCalled: false,
      aborted: false,
    });
    expect(res.passed).toBe(false);
    expect(res.issues.map((i) => i.check)).toContain('guarded_trade_actions');
  });

  it('warns on missing web citations, missing disclaimer, unclosed follow_ups, tool failures, and step cap', () => {
    const res = verifyMitraTurn({
      promptMode: 'guarded',
      rawText: `${'TRAI issued new telecom rules affecting operators across circles this quarter. '.repeat(3)}\n<follow_ups>\nUnclosed`,
      toolCalls: [{ name: 'web_search', count: 2, failed: 1 }],
      stepsCount: 9,
      maxSteps: 9,
      askUserCalled: false,
      holdingProposalCalled: false,
      aborted: false,
    });
    expect(res.passed).toBe(true);
    expect(res.issues.map((i) => i.check)).toEqual([
      'disclaimer_present',
      'web_sources_cited',
      'follow_ups_closed',
      'tool_reliability',
      'step_budget',
    ]);
  });

  it('accepts unrestricted disclaimer in unrestricted mode and skips disclaimer check for ask_user turns', () => {
    const u = verifyMitraTurn({
      promptMode: 'unrestricted',
      rawText: `${'Valuation is elevated relative to peers on trailing multiples. '.repeat(3)}${UNRESTRICTED_DISCLAIMER}`,
      toolCalls: [],
      stepsCount: 1,
      maxSteps: 9,
      askUserCalled: false,
      holdingProposalCalled: false,
      aborted: false,
    });
    expect(u.issues).toEqual([]);

    const q = verifyMitraTurn({
      promptMode: 'guarded',
      rawText: 'Which horizon applies?',
      toolCalls: [],
      stepsCount: 1,
      maxSteps: 9,
      askUserCalled: true,
      holdingProposalCalled: false,
      aborted: false,
    });
    expect(q.issues).toEqual([]);
  });
});

describe('clientVerifyNotice', () => {
  it('flags the tool-step limit only at the shared cap, so a long research reply is not mislabelled (#542)', () => {
    const parts = (n: number) => Array.from({ length: n }, () => ({ type: 'tool-web_search', state: 'output-available' }));
    expect(MAX_TOOL_STEPS).toBeGreaterThanOrEqual(30);
    expect(clientVerifyNotice(parts(16), false)).toBeNull();
    expect(clientVerifyNotice(parts(MAX_TOOL_STEPS), false)).toMatch(/tool-step limit/);
  });

  it('stays hidden while streaming, on clean turns, and when a failed tool self-corrects', () => {
    expect(clientVerifyNotice([{ type: 'tool-get_quote', state: 'output-error' }], true)).toBeNull();
    expect(clientVerifyNotice([{ type: 'tool-get_quote', state: 'output-available' }], false)).toBeNull();
    expect(
      clientVerifyNotice(
        [
          { type: 'tool-call_platform_api', state: 'output-available', output: { ok: false, error: '404' } },
          { type: 'tool-call_platform_api', state: 'output-available', output: { ok: true, body: '{}' } },
        ],
        false
      )
    ).toBeNull();
  });

  it('surfaces unrecovered hard and soft tool failures', () => {
    expect(clientVerifyNotice([{ type: 'tool-get_quote', state: 'output-error' }], false)).toMatch(/1 data lookup.*get quote/i);
    expect(
      clientVerifyNotice([{ type: 'tool-call_platform_api', state: 'output-available', output: { ok: false, error: 'bad path' } }], false)
    ).toMatch(/1 data lookup.*call platform api/i);
  });
});
