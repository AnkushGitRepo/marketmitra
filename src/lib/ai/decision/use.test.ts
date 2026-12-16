import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/ai/keyVault', () => ({ listUserAiKeySecrets: vi.fn() }));
vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: vi.fn() }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: vi.fn() }));

import type { DecisionResult } from './client';
import { checkReplyForAdvice, refineTaskIntent, scoreHeadlines, type DecisionDeps } from './use';

const answers = (a: Record<string, unknown>): DecisionResult => ({ ok: true, answers: a as never });
const deps = (over: Partial<DecisionDeps> = {}): DecisionDeps => ({
  getKey: vi.fn(async () => 'KEY'),
  ask: vi.fn(async () => answers({ intent: { type: 'choice', choice: 'deep_research', confidence: 0.95 } })),
  log: vi.fn(async () => {}),
  ...over,
});

describe('refineTaskIntent', () => {
  it('keeps the rule-based intent when the setting is off, without any call', async () => {
    const d = deps();
    expect(await refineTaskIntent({ userId: 'u', enabled: false, prompt: 'hi', heuristic: 'quick_lookup' }, d)).toBe('quick_lookup');
    expect(d.getKey).not.toHaveBeenCalled();
    expect(d.ask).not.toHaveBeenCalled();
  });

  it('keeps the intent from a slash command, which is explicit', async () => {
    const d = deps();
    expect(await refineTaskIntent({ userId: 'u', enabled: true, prompt: 'x', heuristic: 'portfolio_math', slashCommand: '/tax-harvest' }, d)).toBe('portfolio_math');
    expect(d.ask).not.toHaveBeenCalled();
  });

  it('keeps the rule-based intent when there is no Gemini key', async () => {
    const d = deps({ getKey: vi.fn(async () => null) });
    expect(await refineTaskIntent({ userId: 'u', enabled: true, prompt: 'x', heuristic: 'quick_lookup' }, d)).toBe('quick_lookup');
    expect(d.ask).not.toHaveBeenCalled();
  });

  it("uses the model's confident answer", async () => {
    expect(await refineTaskIntent({ userId: 'u', enabled: true, prompt: 'compare TCS and Infosys', heuristic: 'quick_lookup' }, deps())).toBe('deep_research');
  });

  it('falls back on a low-confidence answer or any failure', async () => {
    const weak = deps({ ask: vi.fn(async () => answers({ intent: { type: 'choice', choice: 'deep_research', confidence: 0.3 } })) });
    expect(await refineTaskIntent({ userId: 'u', enabled: true, prompt: 'x', heuristic: 'quick_lookup' }, weak)).toBe('quick_lookup');
    const failed = deps({ ask: vi.fn(async () => ({ ok: false, error: 'provider_error' }) as DecisionResult) });
    expect(await refineTaskIntent({ userId: 'u', enabled: true, prompt: 'x', heuristic: 'quick_lookup' }, failed)).toBe('quick_lookup');
    const thrown = deps({ getKey: vi.fn(async () => { throw new Error('db'); }) });
    expect(await refineTaskIntent({ userId: 'u', enabled: true, prompt: 'x', heuristic: 'quick_lookup' }, thrown)).toBe('quick_lookup');
  });
});

describe('checkReplyForAdvice', () => {
  const reply = 'You should buy TCS now, it will double in a year and is a sure thing for your portfolio.';
  const flagged = () => deps({ ask: vi.fn(async () => answers({ gives_advice: { type: 'noul', noul: 0.98, confidence: 0.98 } })) });

  it('logs a warning, with the probability and without the reply text, when a guarded reply reads as advice', async () => {
    const d = flagged();
    const out = await checkReplyForAdvice({ userId: 'u', enabled: true, promptMode: 'guarded', reply }, d);
    expect(out).toEqual({ flagged: true, probability: 0.98 });
    expect(d.log).toHaveBeenCalledTimes(1);
    const event = (d.log as ReturnType<typeof vi.fn>).mock.calls[0][0] as { level: string; source: string; message: string };
    expect(event).toMatchObject({ level: 'warn', source: 'mitra:advice-check' });
    expect(event.message).toContain('0.98');
    expect(event.message).not.toContain('TCS');
  });

  it('does not log a clean reply', async () => {
    const d = deps({ ask: vi.fn(async () => answers({ gives_advice: { type: 'noul', noul: 0.01, confidence: 0.99 } })) });
    expect(await checkReplyForAdvice({ userId: 'u', enabled: true, promptMode: 'guarded', reply }, d)).toEqual({ flagged: false, probability: 0.01 });
    expect(d.log).not.toHaveBeenCalled();
  });

  it('does nothing when off, in unrestricted mode (advice is the point), without a key, or for a very short reply', async () => {
    for (const input of [
      { enabled: false, promptMode: 'guarded' as const, reply },
      { enabled: true, promptMode: 'unrestricted' as const, reply },
      { enabled: true, promptMode: 'guarded' as const, reply: 'Okay.' },
    ]) {
      const d = flagged();
      expect(await checkReplyForAdvice({ userId: 'u', ...input }, d)).toBeNull();
      expect(d.ask).not.toHaveBeenCalled();
    }
    const noKey = deps({
      getKey: vi.fn(async () => null),
      ask: vi.fn(async () => answers({ gives_advice: { type: 'noul', noul: 0.98, confidence: 0.98 } })),
    });
    expect(await checkReplyForAdvice({ userId: 'u', enabled: true, promptMode: 'guarded', reply }, noKey)).toBeNull();
  });

  it('never throws', async () => {
    const d = deps({ ask: vi.fn(async () => { throw new Error('x'); }) });
    expect(await checkReplyForAdvice({ userId: 'u', enabled: true, promptMode: 'guarded', reply }, d)).toBeNull();
  });
});

describe('scoreHeadlines', () => {
  const items = [
    { id: 'a', title: 'TCS wins a deal', summary: null },
    { id: 'b', title: 'XYZ under probe', summary: null },
  ];

  it('returns the confident tones, keyed by item id', async () => {
    const d = deps({
      ask: vi.fn(async () =>
        answers({ i1: { type: 'choice', choice: 'positive', confidence: 0.9 }, i2: { type: 'choice', choice: 'negative', confidence: 0.2 } }),
      ),
    });
    expect(await scoreHeadlines('u', items, d)).toEqual({ ok: true, tones: [{ id: 'a', sentiment: 'positive', confidence: 0.9 }] });
  });

  it('says no_key without a Gemini key, passes a provider error through, and skips an empty list', async () => {
    expect(await scoreHeadlines('u', items, deps({ getKey: vi.fn(async () => null) }))).toEqual({ ok: false, error: 'no_key' });
    expect(await scoreHeadlines('u', items, deps({ ask: vi.fn(async () => ({ ok: false, error: 'rate_limited' }) as DecisionResult) }))).toEqual({
      ok: false,
      error: 'rate_limited',
    });
    const d = deps();
    expect(await scoreHeadlines('u', [], d)).toEqual({ ok: true, tones: [] });
    expect(d.ask).not.toHaveBeenCalled();
  });
});
