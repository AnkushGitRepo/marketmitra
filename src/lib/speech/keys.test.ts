import { describe, expect, it } from 'vitest';
import { speechKeysFrom } from './keys';

const secret = (provider: string, apiKey: string, over: Record<string, unknown> = {}) => ({
  provider,
  apiKey,
  isEnabled: true,
  lastError: null,
  priority: 1,
  ...over,
});

describe('speechKeysFrom', () => {
  it('keeps the first usable key for each voice provider and ignores providers that cannot speak', () => {
    const keys = speechKeysFrom(
      [secret('anthropic', 'a'), secret('gemini', 'g1', { priority: 2 }), secret('gemini', 'g0', { priority: 1 }), secret('sarvam', 's'), secret('openrouter', 'o')],
      null,
    );
    expect(keys.get('gemini')).toBe('g0');
    expect(keys.get('sarvam')).toBe('s');
    expect([...keys.keys()].sort()).toEqual(['gemini', 'sarvam']);
  });

  it('skips disabled and invalid keys', () => {
    const keys = speechKeysFrom([secret('openai', 'x', { isEnabled: false }), secret('gemini', 'y', { lastError: 'invalid_key' })], null);
    expect(keys.size).toBe(0);
  });

  it('adds the self-host environment key only for a provider with no stored key', () => {
    expect(speechKeysFrom([], { provider: 'gemini', apiKey: 'env' }).get('gemini')).toBe('env');
    expect(speechKeysFrom([secret('gemini', 'stored')], { provider: 'gemini', apiKey: 'env' }).get('gemini')).toBe('stored');
    expect(speechKeysFrom([], { provider: 'anthropic', apiKey: 'env' }).size).toBe(0);
  });
});
