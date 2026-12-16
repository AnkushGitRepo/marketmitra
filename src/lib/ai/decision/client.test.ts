import { describe, expect, it, vi } from 'vitest';
import { askDecision, DECISION_MODEL } from './client';

const questions = { q: { type: 'noul' as const, instructions: 'Is it damaged?' } };
const ok = (answers: unknown) => new Response(JSON.stringify({ answers, usage: { total_input_tokens: 5, total_output_tokens: 0 } }), { status: 200 });

describe('askDecision', () => {
  it('posts the model, input and questions with the key in a header', async () => {
    const fetchFn = vi.fn(async () => ok({ q: { type: 'noul', noul: 0.99, confidence: 0.99 } }));
    const out = await askDecision({ apiKey: 'KEY', input: 'The mug arrived cracked.', questions }, fetchFn as unknown as typeof fetch);
    expect(out).toEqual({ ok: true, answers: { q: { type: 'noul', noul: 0.99, confidence: 0.99 } } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/decisions');
    expect(url).not.toContain('KEY');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY');
    expect(JSON.parse(init.body as string)).toEqual({ model: DECISION_MODEL, input: 'The mug arrived cracked.', questions });
  });

  it('parses choice and score answers', async () => {
    const fetchFn = vi.fn(async () =>
      ok({
        c: { type: 'choice', choice: 'billing', probabilities: { billing: 0.9, other: 0.1 }, confidence: 0.9 },
        s: { type: 'score', score: 1.2, confidence: 0.7, legend: { '0': 'low' } },
      }),
    );
    const out = await askDecision({ apiKey: 'k', input: 'x', questions }, fetchFn as unknown as typeof fetch);
    expect(out.ok && out.answers.c).toMatchObject({ type: 'choice', choice: 'billing' });
    expect(out.ok && out.answers.s).toMatchObject({ type: 'score', score: 1.2 });
  });

  it.each([
    [401, 'invalid_key'],
    [403, 'invalid_key'],
    [404, 'unavailable'],
    [429, 'rate_limited'],
    [400, 'provider_error'],
    [500, 'provider_error'],
  ])('maps HTTP %i to %s', async (status, error) => {
    const fetchFn = vi.fn(async () => new Response('{}', { status }));
    expect(await askDecision({ apiKey: 'k', input: 'x', questions }, fetchFn as unknown as typeof fetch)).toEqual({ ok: false, error });
  });

  it('rejects a response that is not the documented shape', async () => {
    const bad = vi.fn(async () => new Response(JSON.stringify({ answers: { q: { type: 'noul', noul: 'high' } } }), { status: 200 }));
    expect(await askDecision({ apiKey: 'k', input: 'x', questions }, bad as unknown as typeof fetch)).toEqual({ ok: false, error: 'bad_response' });
    const html = vi.fn(async () => new Response('<html>', { status: 200 }));
    expect(await askDecision({ apiKey: 'k', input: 'x', questions }, html as unknown as typeof fetch)).toEqual({ ok: false, error: 'bad_response' });
  });

  it('never throws on a network failure and never leaks the key', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('boom KEY');
    });
    expect(await askDecision({ apiKey: 'KEY', input: 'x', questions }, fetchFn as unknown as typeof fetch)).toEqual({ ok: false, error: 'provider_error' });
  });

  it('refuses empty input without calling the API', async () => {
    const fetchFn = vi.fn();
    expect(await askDecision({ apiKey: 'k', input: '  ', questions }, fetchFn as unknown as typeof fetch)).toEqual({ ok: false, error: 'empty_input' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
