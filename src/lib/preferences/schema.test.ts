import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, applyPatch, preferencesPatchSchema, resolvePreferences } from './schema';

describe('resolvePreferences', () => {
  it('keeps automatic stock analysts on by default, and honours an explicit off', () => {
    expect(resolvePreferences(undefined).agents.auto).toBe(true);
    expect(resolvePreferences({ agents: { auto: false } }).agents.auto).toBe(false);
    expect(resolvePreferences({ agents: { auto: 'no' } }).agents.auto).toBe(true);
  });

  it('keeps unrestricted Mitra off unless explicitly stored as true', () => {
    expect(resolvePreferences(undefined).chat.unrestricted).toBe(false);
    expect(resolvePreferences({ chat: { unrestricted: 'yes' } }).chat.unrestricted).toBe(false);
    expect(resolvePreferences({ chat: { unrestricted: true } }).chat.unrestricted).toBe(true);
  });

  it('gives sensible defaults for nothing stored', () => {
    expect(resolvePreferences(undefined)).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.chat).toEqual({
      platformAccess: true,
      sendOnEnter: true,
      showToolActivity: true,
      dictationLanguage: 'auto',
      replyLanguage: 'auto',
      decisionChecks: false,
      speechProvider: 'auto',
      speechVoice: '',
      memory: true,
      webSearch: true,
      richReplies: false,
      unrestricted: false,
      adaptiveLearning: false,
    });
    expect(DEFAULT_PREFERENCES.display.hideValuesByDefault).toBe(false);
    expect(DEFAULT_PREFERENCES.shortcuts.enabled).toBe(true);
  });

  it('keeps a stored reply language and falls back to auto for an unknown one (#559)', () => {
    expect(resolvePreferences({ chat: { replyLanguage: 'hinglish' } }).chat.replyLanguage).toBe('hinglish');
    expect(resolvePreferences({ chat: { replyLanguage: 'ta' } }).chat.replyLanguage).toBe('ta');
    expect(resolvePreferences({ chat: { replyLanguage: 'klingon' } }).chat).toEqual(DEFAULT_PREFERENCES.chat);
    expect(preferencesPatchSchema.safeParse({ chat: { replyLanguage: 'xx' } }).success).toBe(false);
    expect(preferencesPatchSchema.parse({ chat: { replyLanguage: 'hi' } })).toEqual({ chat: { replyLanguage: 'hi' } });
  });

  it('keeps a stored voice choice and rejects an unknown provider (#560)', () => {
    const r = resolvePreferences({ chat: { speechProvider: 'sarvam', speechVoice: 'priya' } });
    expect(r.chat.speechProvider).toBe('sarvam');
    expect(r.chat.speechVoice).toBe('priya');
    expect(preferencesPatchSchema.safeParse({ chat: { speechProvider: 'festival' } }).success).toBe(false);
    expect(preferencesPatchSchema.parse({ chat: { speechProvider: 'browser' } })).toEqual({ chat: { speechProvider: 'browser' } });
  });

  it('keeps Gemini Decision checks off unless explicitly stored as true (#561)', () => {
    expect(resolvePreferences(undefined).chat.decisionChecks).toBe(false);
    expect(resolvePreferences({ chat: { decisionChecks: 'yes' } }).chat.decisionChecks).toBe(false);
    expect(resolvePreferences({ chat: { decisionChecks: true } }).chat.decisionChecks).toBe(true);
  });

  it('accepts the Indian dictation languages (#559)', () => {
    expect(resolvePreferences({ chat: { dictationLanguage: 'ta-IN' } }).chat.dictationLanguage).toBe('ta-IN');
  });

  it('keeps a stored choice to turn web search off', () => {
    expect(resolvePreferences({ chat: { webSearch: false } }).chat.webSearch).toBe(false);
    expect(resolvePreferences({ chat: {} }).chat.webSearch).toBe(true);
  });

  it('fills missing fields and keeps stored ones', () => {
    const r = resolvePreferences({ chat: { sendOnEnter: false } });
    expect(r.chat.sendOnEnter).toBe(false);
    expect(r.chat.platformAccess).toBe(true);
  });

  it('keeps good groups when one field is invalid', () => {
    const r = resolvePreferences({ chat: { dictationLanguage: 'klingon' }, display: { hideValuesByDefault: true } });
    expect(r.display.hideValuesByDefault).toBe(true);
    expect(r.chat).toEqual(DEFAULT_PREFERENCES.chat);
  });

  it('ignores non-object junk', () => {
    expect(resolvePreferences('nope')).toEqual(DEFAULT_PREFERENCES);
    expect(resolvePreferences(42)).toEqual(DEFAULT_PREFERENCES);
  });
});

describe('preferencesPatchSchema', () => {
  it('keeps only the fields the patch names (#335)', () => {
    expect(preferencesPatchSchema.parse({ chat: { richReplies: true } })).toEqual({ chat: { richReplies: true } });
    expect(preferencesPatchSchema.parse({ onboarding: { completed: true } })).toEqual({ onboarding: { completed: true } });
  });

  it('does not switch off Unrestricted Mitra when another setting changes (#335)', () => {
    const current = { ...DEFAULT_PREFERENCES, chat: { ...DEFAULT_PREFERENCES.chat, unrestricted: true, platformAccess: false } };
    const next = applyPatch(current, preferencesPatchSchema.parse({ chat: { richReplies: true } }));
    expect(next.chat).toMatchObject({ richReplies: true, unrestricted: true, platformAccess: false });
  });

  it('accepts a partial patch', () => {
    expect(preferencesPatchSchema.safeParse({ chat: { platformAccess: false } }).success).toBe(true);
    expect(preferencesPatchSchema.safeParse({}).success).toBe(true);
  });

  it('rejects unknown groups, unknown fields and wrong types', () => {
    expect(preferencesPatchSchema.safeParse({ admin: { enabled: true } }).success).toBe(false);
    expect(preferencesPatchSchema.safeParse({ chat: { nope: true } }).success).toBe(false);
    expect(preferencesPatchSchema.safeParse({ chat: { sendOnEnter: 'yes' } }).success).toBe(false);
    expect(preferencesPatchSchema.safeParse({ chat: { dictationLanguage: 'xx' } }).success).toBe(false);
  });
});

describe('applyPatch', () => {
  it('merges per group without mutating the inputs', () => {
    const current = resolvePreferences({});
    const frozen = JSON.stringify(current);
    const next = applyPatch(current, { chat: { sendOnEnter: false }, shortcuts: { enabled: false } });
    expect(next.chat.sendOnEnter).toBe(false);
    expect(next.chat.platformAccess).toBe(true);
    expect(next.shortcuts.enabled).toBe(false);
    expect(JSON.stringify(current)).toBe(frozen);
    expect(next).not.toBe(current);
  });
});

describe('onboarding preferences', () => {
  it('defaults to no chosen profile, not completed, not dismissed', () => {
    expect(resolvePreferences(undefined).onboarding).toEqual({ riskProfile: null, completed: false, dismissed: false });
  });
  it('falls back to no profile for an unknown one and keeps the rest', () => {
    const p = resolvePreferences({ onboarding: { riskProfile: 'yolo', completed: true } });
    expect(p.onboarding).toEqual({ riskProfile: null, completed: true, dismissed: false });
  });
  it('accepts a patch and rejects unknown keys', () => {
    expect(preferencesPatchSchema.safeParse({ onboarding: { dismissed: true } }).success).toBe(true);
    expect(preferencesPatchSchema.safeParse({ onboarding: { nope: 1 } }).success).toBe(false);
    expect(applyPatch(DEFAULT_PREFERENCES, { onboarding: { riskProfile: 'aggressive' } }).onboarding.riskProfile).toBe('aggressive');
  });
});

describe('shortcut bindings', () => {
  it('defaults to no overrides, and a bad stored value falls back without losing the master switch', () => {
    expect(DEFAULT_PREFERENCES.shortcuts).toEqual({ enabled: true, bindings: {} });
    const r = resolvePreferences({ shortcuts: { enabled: false, bindings: 'nope' } });
    expect(r.shortcuts).toEqual({ enabled: false, bindings: {} });
  });

  it('keeps stored overrides that are valid, and drops unknown or clashing ones when read', () => {
    expect(resolvePreferences({ shortcuts: { bindings: { 'goto.news': 'w' } } }).shortcuts.bindings).toEqual({ 'goto.news': 'w' });
    expect(resolvePreferences({ shortcuts: { bindings: { 'goto.news': 'd' } } }).shortcuts.bindings).toEqual({});
    expect(resolvePreferences({ shortcuts: { bindings: { 'goto.nope': 'w' } } }).shortcuts.bindings).toEqual({});
  });

  it('accepts a patch that sets overrides without touching the master switch', () => {
    const p = preferencesPatchSchema.safeParse({ shortcuts: { bindings: { 'goto.news': 'w' } } });
    expect(p.success).toBe(true);
    const next = applyPatch(DEFAULT_PREFERENCES, p.success ? p.data : {});
    expect(next.shortcuts).toEqual({ enabled: true, bindings: { 'goto.news': 'w' } });
  });

  it('rejects a patch with a clashing, reserved or unknown binding', () => {
    expect(preferencesPatchSchema.safeParse({ shortcuts: { bindings: { 'goto.news': 'd' } } }).success).toBe(false);
    expect(preferencesPatchSchema.safeParse({ shortcuts: { bindings: { 'goto.news': 'g' } } }).success).toBe(false);
    expect(preferencesPatchSchema.safeParse({ shortcuts: { bindings: { 'goto.nope': 'w' } } }).success).toBe(false);
    expect(preferencesPatchSchema.safeParse({ shortcuts: { bindings: { 'goto.news': 'ww' } } }).success).toBe(false);
  });
});
