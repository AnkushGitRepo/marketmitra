import { describe, expect, it } from 'vitest';
import { INLINE_KEY_PROVIDER, INLINE_KEY_STEPS, checkPastedKey, saveErrorText } from './inlineKeySetup';
import { PROVIDERS } from './providerCatalog';

describe('checkPastedKey', () => {
  it('trims the paste and accepts a plausible key', () => {
    expect(checkPastedKey('  AIzaSyExampleExampleExample123  ')).toEqual({ ok: true, key: 'AIzaSyExampleExampleExample123' });
  });

  it('asks for a key when the box is empty', () => {
    const r = checkPastedKey('   ');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/paste/i);
  });

  it('rejects something too short to be a key', () => {
    expect(checkPastedKey('abc').ok).toBe(false);
  });

  it('rejects a paste with spaces or line breaks inside, which is usually the wrong text copied', () => {
    expect(checkPastedKey('AIzaSy Example Example 123').ok).toBe(false);
    expect(checkPastedKey('AIzaSyExample\nExample123').ok).toBe(false);
  });

  it('rejects a paste longer than the route accepts', () => {
    expect(checkPastedKey('a'.repeat(401)).ok).toBe(false);
  });
});

describe('saveErrorText', () => {
  it('shows the server reason when there is one', () => {
    expect(saveErrorText('API key not valid')).toBe('API key not valid');
  });

  it('falls back to a plain sentence', () => {
    expect(saveErrorText(undefined)).toMatch(/could not save/i);
    expect(saveErrorText('')).toMatch(/could not save/i);
  });
});

describe('the setup guide', () => {
  it('uses a provider in the catalogue, with the key page the catalogue holds', () => {
    expect(PROVIDERS[INLINE_KEY_PROVIDER].keyUrl).toMatch(/^https:\/\//);
  });

  it('has three short steps', () => {
    expect(INLINE_KEY_STEPS).toHaveLength(3);
  });
});
