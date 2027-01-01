import { describe, expect, it } from 'vitest';
import { signUnsubscribeToken, unsubscribeHeaders, unsubscribeSecret, unsubscribeUrlFor, unsubscribeVerifySecrets, verifyUnsubscribeToken } from './token';

const SECRET = 'test-secret-value';

describe('unsubscribe token', () => {
  it('round-trips the user and the category', () => {
    const token = signUnsubscribeToken('user_1', 'digest', SECRET);
    expect(verifyUnsubscribeToken(token, SECRET)).toEqual({ userId: 'user_1', category: 'digest' });
  });

  it('is url-safe', () => {
    expect(signUnsubscribeToken('user/with+odd=chars', 'promo', SECRET)).toMatch(/^[A-Za-z0-9_.-]+$/);
  });

  it('rejects a token signed with another secret', () => {
    expect(verifyUnsubscribeToken(signUnsubscribeToken('user_1', 'digest', 'other'), SECRET)).toBeNull();
  });

  it('rejects a token whose user or category was altered', () => {
    const [body, sig] = signUnsubscribeToken('user_1', 'digest', SECRET).split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'user_2', c: 'digest' })).toString('base64url');
    expect(verifyUnsubscribeToken(`${forged}.${sig}`, SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(`${body}.${sig.slice(0, -2)}xx`, SECRET)).toBeNull();
  });

  it('rejects garbage, an unknown category and an empty secret', () => {
    for (const bad of ['', 'x', 'a.b', '..', 'not a token']) expect(verifyUnsubscribeToken(bad, SECRET)).toBeNull();
    const unknown = signUnsubscribeToken('u', 'nope' as never, SECRET);
    expect(verifyUnsubscribeToken(unknown, SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(signUnsubscribeToken('u', 'digest', SECRET), '')).toBeNull();
  });
});

describe('unsubscribe keys (#661)', () => {
  const env = { EMAIL_UNSUBSCRIBE_SECRET: 'own-key', CRON_SECRET: 'cron-key' };

  it('signs with the dedicated key, refuses CRON_SECRET fallback when hosted, and falls back in self-host', () => {
    expect(unsubscribeSecret(env)).toBe('own-key');
    expect(unsubscribeSecret({ CRON_SECRET: 'cron-key' })).toBe('cron-key');
    expect(unsubscribeSecret({ CRON_SECRET: 'cron-key', NEXT_PUBLIC_DEPLOYMENT_MODE: 'hosted' })).toBe('');
    expect(unsubscribeSecret({ ...env, NEXT_PUBLIC_DEPLOYMENT_MODE: 'hosted' })).toBe('own-key');
    expect(unsubscribeSecret({})).toBe('');
  });

  it('keeps links already sent with CRON_SECRET working once the dedicated key is set', () => {
    const sentBefore = signUnsubscribeToken('user_1', 'digest', 'cron-key');
    expect(verifyUnsubscribeToken(sentBefore, unsubscribeVerifySecrets(env))).toEqual({ userId: 'user_1', category: 'digest' });
  });

  it('refuses a token signed with any other key, and everything when no key is set', () => {
    const forged = signUnsubscribeToken('user_1', 'digest', 'other');
    expect(verifyUnsubscribeToken(forged, unsubscribeVerifySecrets(env))).toBeNull();
    expect(verifyUnsubscribeToken(forged, unsubscribeVerifySecrets({}))).toBeNull();
  });
});

describe('unsubscribe link and headers', () => {
  it('builds the public confirm-page link', () => {
    const url = unsubscribeUrlFor('https://app.example', 'user_1', 'whats_new', SECRET);
    expect(url.startsWith('https://app.example/unsubscribe?t=')).toBe(true);
  });

  it('sets the one-click headers of RFC 8058', () => {
    expect(unsubscribeHeaders('https://app.example/unsubscribe?t=abc')).toEqual({
      'List-Unsubscribe': '<https://app.example/unsubscribe?t=abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });
});
