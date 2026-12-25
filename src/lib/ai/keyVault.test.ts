import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import {
  defaultKeyLabel,
  deriveKeyStatus,
  maskApiKey,
  normalizeKeyLabel,
  selectPrimaryKey,
  toKeyView,
  utcDayKey,
  type UserAiKeyDoc,
  type UserAiKeySecret,
} from './keyVaultLogic';

const baseNow = new Date('2026-12-09T10:00:00.000Z');

function makeDoc(overrides: Partial<UserAiKeyDoc> = {}): UserAiKeyDoc {
  return {
    _id: new ObjectId('675600000000000000000001'),
    userId: 'u1',
    provider: 'gemini',
    label: 'Google Gemini — Primary',
    encryptedKey: 'enc',
    maskedKey: 'AIza••••9xQ2',
    model: 'gemini-3.8-flash',
    priority: 1,
    isEnabled: true,
    cooldownUntil: null,
    lastError: null,
    requestCountToday: 7,
    requestDateUtc: utcDayKey(baseNow),
    lastUsedAt: new Date('2026-12-09T09:57:00.000Z'),
    createdAt: new Date('2026-12-08T10:00:00.000Z'),
    updatedAt: baseNow,
    ...overrides,
  };
}

function makeSecret(overrides: Partial<UserAiKeySecret> = {}): UserAiKeySecret {
  return {
    id: 'k1',
    provider: 'gemini',
    label: 'Gemini 1',
    apiKey: 'AIzaTestKey123456',
    model: null,
    priority: 1,
    isEnabled: true,
    status: 'active',
    cooldownUntil: null,
    lastError: null,
    requestCountToday: 0,
    lastUsedAt: null,
    ...overrides,
  };
}

describe('maskApiKey', () => {
  it('shows only the last 4 characters', () => {
    expect(maskApiKey('AIzaSyD123456789xQ2')).toBe('••••9xQ2');
  });

  it('does the same for shorter strings', () => {
    expect(maskApiKey('12345678')).toBe('••••5678');
  });
});

describe('deriveKeyStatus', () => {
  it('returns disabled when isEnabled is false', () => {
    expect(deriveKeyStatus({ isEnabled: false, lastError: null, cooldownUntil: null }, baseNow)).toBe('disabled');
  });

  it('returns invalid when lastError is invalid_key', () => {
    expect(deriveKeyStatus({ isEnabled: true, lastError: 'invalid_key', cooldownUntil: null }, baseNow)).toBe('invalid');
  });

  it('returns cooldown when cooldownUntil is in the future', () => {
    const until = new Date(baseNow.getTime() + 60_000);
    expect(deriveKeyStatus({ isEnabled: true, lastError: 'rate_limited', cooldownUntil: until }, baseNow)).toBe('cooldown');
  });

  it('returns active once cooldownUntil has passed', () => {
    const past = new Date(baseNow.getTime() - 1000);
    expect(deriveKeyStatus({ isEnabled: true, lastError: 'rate_limited', cooldownUntil: past }, baseNow)).toBe('active');
  });
});

describe('toKeyView', () => {
  it('projects safe fields without encryptedKey and resets count across UTC days', () => {
    const sameDay = toKeyView(makeDoc(), baseNow);
    expect(sameDay.requestCountToday).toBe(7);
    // A mask stored before only the last 4 were shown is trimmed on the way out.
    expect(sameDay.maskedKey).toBe('••••9xQ2');
    expect(toKeyView(makeDoc(), baseNow, false).status).toBe('undecryptable');
    expect('encryptedKey' in sameDay).toBe(false);

    const nextDay = toKeyView(makeDoc(), new Date('2026-12-10T00:05:00.000Z'));
    expect(nextDay.requestCountToday).toBe(0);
  });
});

describe('normalizeKeyLabel', () => {
  it('falls back to numbered default labels', () => {
    expect(defaultKeyLabel('gemini', 0)).toBe('Google Gemini — Primary');
    expect(defaultKeyLabel('gemini', 1)).toBe('Google Gemini — Key 2');
    expect(normalizeKeyLabel('   ', 'anthropic', 0)).toBe('Anthropic Claude — Primary');
  });

  it('collapses whitespace and bounds length', () => {
    expect(normalizeKeyLabel('  Gemini   Pro   Work ', 'gemini', 0)).toBe('Gemini Pro Work');
  });
});

describe('selectPrimaryKey', () => {
  it('picks highest-priority active enabled key', () => {
    const disabled = makeSecret({ id: 'd', priority: 1, isEnabled: false });
    const cooling = makeSecret({ id: 'c', priority: 2, cooldownUntil: new Date(baseNow.getTime() + 60_000) });
    const active = makeSecret({ id: 'a', priority: 3 });
    expect(selectPrimaryKey([disabled, cooling, active], baseNow)?.id).toBe('a');
  });

  it('falls back to earliest-expiring cooldown key when all enabled keys are cooling', () => {
    const later = makeSecret({ id: 'later', priority: 1, cooldownUntil: new Date(baseNow.getTime() + 120_000) });
    const sooner = makeSecret({ id: 'sooner', priority: 2, cooldownUntil: new Date(baseNow.getTime() + 30_000) });
    expect(selectPrimaryKey([later, sooner], baseNow)?.id).toBe('sooner');
  });

  it('returns null when every key is disabled', () => {
    expect(selectPrimaryKey([makeSecret({ isEnabled: false })], baseNow)).toBeNull();
  });
});
