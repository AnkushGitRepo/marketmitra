import { describe, expect, it, vi } from 'vitest';
import { synthesizeSpeech } from './synthesize';

const input = { provider: 'sarvam' as const, apiKey: 'KEY', text: 'Hello', voice: 'shubh', language: 'en' as const };
const okBody = JSON.stringify({ audios: [Buffer.from('AUDIO').toString('base64')] });

describe('synthesizeSpeech', () => {
  it('returns the decoded audio on success and sends one POST', async () => {
    const fetchFn = vi.fn(async () => new Response(okBody, { status: 200 }));
    const out = await synthesizeSpeech(input, fetchFn as unknown as typeof fetch);
    expect(out).toEqual({ ok: true, bytes: new TextEncoder().encode('AUDIO'), mime: 'audio/mpeg' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
  });

  it.each([
    [401, 'invalid_key'],
    [403, 'invalid_key'],
    [429, 'rate_limited'],
    [500, 'provider_error'],
    [400, 'provider_error'],
  ])('maps HTTP %i to %s', async (status, error) => {
    const fetchFn = vi.fn(async () => new Response('{}', { status }));
    expect(await synthesizeSpeech(input, fetchFn as unknown as typeof fetch)).toEqual({ ok: false, error });
  });

  it('turns a network failure into provider_error without throwing or leaking the key', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('socket hang up KEY');
    });
    const out = await synthesizeSpeech(input, fetchFn as unknown as typeof fetch);
    expect(out).toEqual({ ok: false, error: 'provider_error' });
  });

  it('refuses empty text without calling the provider', async () => {
    const fetchFn = vi.fn();
    expect(await synthesizeSpeech({ ...input, text: '  ' }, fetchFn as unknown as typeof fetch)).toEqual({ ok: false, error: 'empty_text' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
