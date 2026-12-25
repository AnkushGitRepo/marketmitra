import { createCipheriv, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');

const OTHER = Buffer.from(new Uint8Array(32).fill(9)).toString('base64');
const CTX = 'user-1:aiKey';

/** The format written before key ids: `iv.ciphertext.tag`, no additional data. */
function legacy(plaintext: string, keyB64: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, ct, cipher.getAuthTag()].map((b) => b.toString('base64url')).join('.');
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SETTINGS_ENC_KEY', KEY);
});
afterEach(() => vi.unstubAllEnvs());

describe('crypto (AES-256-GCM)', () => {
  it('round-trips a value', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const secret = 'sk-ant-abc123-super-secret-key';
    const enc = encrypt(secret, CTX);
    expect(enc).not.toContain(secret);
    expect(enc.split('.').slice(0, 1)).toEqual(['v1']);
    expect(enc.split('.')).toHaveLength(5);
    expect(decrypt(enc, CTX)).toBe(secret);
  });

  it('produces a different ciphertext each time (random IV)', async () => {
    const { encrypt } = await import('./crypto');
    expect(encrypt('same', CTX)).not.toBe(encrypt('same', CTX));
  });

  it('rejects a tampered ciphertext', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const [v, kid, iv, ct, tag] = encrypt('hello', CTX).split('.');
    const badCt = Buffer.from(ct, 'base64url');
    badCt[0] ^= 0xff;
    expect(() => decrypt([v, kid, iv, badCt.toString('base64url'), tag].join('.'), CTX)).toThrow();
  });

  it('throws without a valid key', async () => {
    vi.stubEnv('SETTINGS_ENC_KEY', '');
    const { encrypt, isEncKeyConfigured } = await import('./crypto');
    expect(isEncKeyConfigured()).toBe(false);
    expect(() => encrypt('x', CTX)).toThrow(/SETTINGS_ENC_KEY/);
  });

  it('throws when the key is the wrong length', async () => {
    vi.stubEnv('SETTINGS_ENC_KEY', Buffer.from('short').toString('base64'));
    const { encrypt } = await import('./crypto');
    expect(() => encrypt('x', CTX)).toThrow(/32 bytes/);
  });
});

describe('decrypt with a shortened tag or iv', () => {
  it('rejects a truncated authentication tag', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const [v, kid, iv, ct, tag] = encrypt('secret', CTX).split('.');
    const short = Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => decrypt([v, kid, iv, ct, short].join('.'), CTX)).toThrow('malformed ciphertext');
  });
  it('rejects a wrong-length iv', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const [v, kid, iv, ct, tag] = encrypt('secret', CTX).split('.');
    const bad = Buffer.from(iv, 'base64url').subarray(0, 8).toString('base64url');
    expect(() => decrypt([v, kid, bad, ct, tag].join('.'), CTX)).toThrow('malformed ciphertext');
  });
});

describe('key rotation and binding', () => {
  it('reads a value saved under the previous key after the key changes', async () => {
    const { encrypt, decrypt, isCurrentCiphertext } = await import('./crypto');
    const enc = encrypt('secret', CTX);
    vi.stubEnv('SETTINGS_ENC_KEY', OTHER);
    vi.stubEnv('SETTINGS_ENC_KEY_PREVIOUS', ` ${KEY} ,`);
    expect(decrypt(enc, CTX)).toBe('secret');
    expect(isCurrentCiphertext(enc)).toBe(false);
    expect(isCurrentCiphertext(encrypt('secret', CTX))).toBe(true);
  });

  it('cannot read it once the previous key is gone', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const enc = encrypt('secret', CTX);
    vi.stubEnv('SETTINGS_ENC_KEY', OTHER);
    expect(() => decrypt(enc, CTX)).toThrow(/no configured key/);
  });

  it('reads values written before key ids, under the current or a previous key', async () => {
    const { decrypt, isCurrentCiphertext } = await import('./crypto');
    expect(decrypt(legacy('old', KEY), CTX)).toBe('old');
    expect(isCurrentCiphertext(legacy('old', KEY))).toBe(false);
    vi.stubEnv('SETTINGS_ENC_KEY', OTHER);
    vi.stubEnv('SETTINGS_ENC_KEY_PREVIOUS', KEY);
    expect(decrypt(legacy('old', KEY), CTX)).toBe('old');
  });

  it('refuses a value copied to another user or field', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const enc = encrypt('secret', CTX);
    expect(() => decrypt(enc, 'user-2:aiKey')).toThrow();
    expect(() => decrypt(enc, 'user-1:slackWebhook')).toThrow();
  });

  it('skips a mistyped retired key instead of making everything unreadable', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { encrypt, decrypt } = await import('./crypto');
    const enc = encrypt('secret', CTX);
    vi.stubEnv('SETTINGS_ENC_KEY', OTHER);
    vi.stubEnv('SETTINGS_ENC_KEY_PREVIOUS', `typo,${KEY}`);
    expect(decrypt(enc, CTX)).toBe('secret');
    expect(log.mock.calls.join(' ')).toContain('SETTINGS_ENC_KEY_PREVIOUS');
    log.mockRestore();
  });

  it('openSecret answers null and logs once per field instead of throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { openSecret } = await import('./crypto');
    expect(openSecret('broken', 'user-1', 'aiKey')).toBeNull();
    expect(openSecret('broken', 'user-2', 'aiKey')).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.join(' ')).not.toContain('user-1');
    log.mockRestore();
  });
});
