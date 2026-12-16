import { describe, expect, it } from 'vitest';
import { pickSpeechProvider, resolveVoice, SPEECH_VOICES } from './select';

const all = new Set(['gemini', 'sarvam', 'openai'] as const);

describe('pickSpeechProvider', () => {
  it('prefers Sarvam for Indian languages and Gemini for English when both exist', () => {
    expect(pickSpeechProvider({ choice: 'auto', language: 'hi', available: all })).toBe('sarvam');
    expect(pickSpeechProvider({ choice: 'auto', language: 'hinglish', available: all })).toBe('sarvam');
    expect(pickSpeechProvider({ choice: 'auto', language: 'en', available: all })).toBe('gemini');
  });

  it('falls through the order to what the user actually has a key for', () => {
    expect(pickSpeechProvider({ choice: 'auto', language: 'hi', available: new Set(['openai']) })).toBe('openai');
    expect(pickSpeechProvider({ choice: 'auto', language: 'ta', available: new Set(['gemini']) })).toBe('gemini');
  });

  it('honours an explicit provider when a key exists, otherwise falls back to auto', () => {
    expect(pickSpeechProvider({ choice: 'openai', language: 'hi', available: all })).toBe('openai');
    expect(pickSpeechProvider({ choice: 'sarvam', language: 'en', available: new Set(['gemini']) })).toBe('gemini');
  });

  it('returns null for the browser voice or when no key can speak', () => {
    expect(pickSpeechProvider({ choice: 'browser', language: 'en', available: all })).toBeNull();
    expect(pickSpeechProvider({ choice: 'auto', language: 'en', available: new Set() })).toBeNull();
  });
});

describe('resolveVoice', () => {
  it('keeps a known voice and falls back to the provider default for an unknown or empty one', () => {
    expect(resolveVoice('gemini', 'Puck')).toBe('Puck');
    expect(resolveVoice('gemini', 'nope')).toBe(SPEECH_VOICES.gemini.default);
    expect(resolveVoice('sarvam', '')).toBe(SPEECH_VOICES.sarvam.default);
    expect(resolveVoice('openai', 'nova')).toBe('nova');
  });
});
