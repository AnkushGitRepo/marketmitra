import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// AES-256-GCM for secrets at rest (the user's AI keys and notification channels), with key rotation (ADR 0118).
// SETTINGS_ENC_KEY is 32 bytes, base64-encoded, and is the only key used to encrypt. Generate one with:
//   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
// SETTINGS_ENC_KEY_PREVIOUS (comma separated) holds retired keys, which can still decrypt.
//
// Written format: `v1.<key id>.<iv>.<ciphertext>.<tag>`, bound to the user and field as additional data. Values written
// before this are `iv.ciphertext.tag` with no binding and are still read.

const VERSION = 'v1';

function parseKey(raw: string, name: string): Buffer {
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== 32) {
    throw new Error(`${name} must decode to 32 bytes (base64 of crypto.randomBytes(32))`);
  }
  return buf;
}

function currentKey(): Buffer {
  const raw = process.env.SETTINGS_ENC_KEY;
  if (!raw) throw new Error('SETTINGS_ENC_KEY is not set');
  return parseKey(raw, 'SETTINGS_ENC_KEY');
}

let badPreviousReported = false;

/** A mistyped retired key is skipped and logged: throwing would make values under the good keys unreadable too. */
function previousKey(entry: string): readonly Buffer[] {
  try {
    return [parseKey(entry, 'SETTINGS_ENC_KEY_PREVIOUS')];
  } catch (err) {
    if (!badPreviousReported) {
      badPreviousReported = true;
      console.error(`[crypto] ignoring an entry: ${err instanceof Error ? err.message : 'SETTINGS_ENC_KEY_PREVIOUS is invalid'}`);
    }
    return [];
  }
}

function allKeys(): readonly Buffer[] {
  const previous = (process.env.SETTINGS_ENC_KEY_PREVIOUS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap(previousKey);
  return [currentKey(), ...previous];
}

/** Names a key without revealing anything usable about it. */
const keyId = (key: Buffer): string => createHash('sha256').update(key).digest('hex').slice(0, 8);

/** The additional data that ties a ciphertext to one user's field. */
export const secretContext = (userId: string, field: string): string => `${userId}\n${field}`;

export function encrypt(plaintext: string, context: string): string {
  const key = currentKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const sealed = [iv, ct, cipher.getAuthTag()].map((b) => b.toString('base64url'));
  return [VERSION, keyId(key), ...sealed].join('.');
}

function open(key: Buffer, sealed: readonly string[], aad: string | null): string {
  const [iv, ct, tag] = sealed.map((p) => Buffer.from(p, 'base64url'));
  if (iv.length !== 12 || tag.length !== 16) throw new Error('malformed ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  if (aad !== null) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/** Inverse of `encrypt`. Throws on a tampered or malformed value, a wrong context, or a key that is no longer configured. */
export function decrypt(payload: string, context: string): string {
  const parts = payload.split('.');
  if (parts.length === 5 && parts[0] === VERSION) {
    const key = allKeys().find((candidate) => keyId(candidate) === parts[1]);
    if (!key) throw new Error('no configured key can read this value');
    return open(key, parts.slice(2), context);
  }
  if (parts.length !== 3) throw new Error('malformed ciphertext');
  // No key id on the old format, so try each.
  let failure: unknown;
  for (const key of allKeys()) {
    try {
      return open(key, parts, null);
    } catch (err) {
      failure = err;
    }
  }
  throw failure;
}

/** True when a stored value was written with the current key in the current format. */
export function isCurrentCiphertext(payload: string): boolean {
  return payload.startsWith(`${VERSION}.${keyId(currentKey())}.`);
}

const reported = new Set<string>();

/**
 * `decrypt` for stored secrets: null when the value cannot be read, so one bad record does not break the page. The
 * first failure per field is logged, without the user or the value.
 */
export function openSecret(payload: string, userId: string, field: string): string | null {
  try {
    return decrypt(payload, secretContext(userId, field));
  } catch (err) {
    if (!reported.has(field)) {
      reported.add(field);
      const reason = err instanceof Error ? err.message : 'unknown error';
      console.error(`[crypto] a stored ${field} could not be decrypted (${reason}); check SETTINGS_ENC_KEY`);
    }
    return null;
  }
}

export function isEncKeyConfigured(): boolean {
  try {
    currentKey();
    return true;
  } catch {
    return false;
  }
}
