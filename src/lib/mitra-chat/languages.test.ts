import { describe, expect, it } from 'vitest';
import {
  REPLY_LANGUAGES,
  REPLY_LANGUAGE_IDS,
  dictationCodeFor,
  effectiveDictationLanguage,
  languageInstruction,
  speechCodeFor,
} from './languages';

describe('reply languages', () => {
  it('offers auto, English, Hindi, Hinglish and eight major Indian languages', () => {
    expect([...REPLY_LANGUAGE_IDS]).toEqual(['auto', 'en', 'hi', 'hinglish', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml', 'pa']);
    expect(REPLY_LANGUAGES.map((l) => l.id)).toEqual([...REPLY_LANGUAGE_IDS]);
  });

  it('labels every language in English and in its own script', () => {
    const hindi = REPLY_LANGUAGES.find((l) => l.id === 'hi');
    expect(hindi?.label).toBe('Hindi');
    expect(hindi?.native).toBe('हिन्दी');
    for (const l of REPLY_LANGUAGES) {
      expect(l.label.length).toBeGreaterThan(0);
      expect(l.native.length).toBeGreaterThan(0);
    }
  });
});

describe('languageInstruction', () => {
  it('auto mirrors the language and script the user writes in', () => {
    const text = languageInstruction('auto');
    expect(text).toMatch(/mirror/i);
    expect(text).toMatch(/Hinglish/);
  });

  it('a fixed language is always used and keeps tickers and figures exact', () => {
    const text = languageInstruction('ta');
    expect(text).toContain('Tamil');
    expect(text).toMatch(/ticker/i);
    expect(text).toMatch(/never giving investment advice/i);
  });

  it('Hinglish means Hindi written in Roman letters', () => {
    expect(languageInstruction('hinglish')).toMatch(/Roman/);
  });

  it('English still states the rule so a remembered Hindi chat switches back', () => {
    expect(languageInstruction('en')).toContain('English');
  });
});

describe('language codes', () => {
  it('maps each language to the BCP-47 code speech services expect', () => {
    expect(speechCodeFor('hi')).toBe('hi-IN');
    expect(speechCodeFor('hinglish')).toBe('hi-IN');
    expect(speechCodeFor('en')).toBe('en-IN');
    expect(speechCodeFor('ta')).toBe('ta-IN');
    expect(speechCodeFor('pa')).toBe('pa-IN');
    expect(speechCodeFor('auto')).toBeNull();
  });

  it('dictation of Hinglish uses en-IN so the transcript comes out in Roman letters', () => {
    expect(dictationCodeFor('hinglish')).toBe('en-IN');
    expect(dictationCodeFor('hi')).toBe('hi-IN');
    expect(dictationCodeFor('auto')).toBeNull();
  });

  it('dictation follows the reply language only when it is left on auto', () => {
    expect(effectiveDictationLanguage('auto', 'ta')).toBe('ta-IN');
    expect(effectiveDictationLanguage('auto', 'auto')).toBe('auto');
    expect(effectiveDictationLanguage('en-GB', 'ta')).toBe('en-GB');
  });
});
