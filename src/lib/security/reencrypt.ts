// What the key-rotation script rewrites in one document (ADR 0118). No imports, so `scripts/reencrypt-secrets.mjs`
// can load it with Node alone; the cipher is passed in.

export interface SecretCipher {
  readonly isCurrent: (payload: string) => boolean;
  /** Null when no configured key can read the value. */
  readonly open: (payload: string, userId: string, field: string) => string | null;
  readonly seal: (plaintext: string, userId: string, field: string) => string;
}

export interface SecretField {
  /** Property of the stored document. */
  readonly key: string;
  /** Name the value is bound to. */
  readonly field: string;
}

export interface ReencryptionPlan {
  readonly set: Readonly<Record<string, string>>;
  /** The values read, to use as the update filter so a change made meanwhile is not overwritten. */
  readonly match: Readonly<Record<string, string>>;
  readonly unreadable: readonly string[];
}

export function planReencryption(
  doc: Readonly<Record<string, unknown>>,
  fields: readonly SecretField[],
  cipher: SecretCipher
): ReencryptionPlan {
  const userId = String(doc.userId);
  const stale = fields.flatMap(({ key, field }) => {
    const payload = doc[key];
    if (typeof payload !== 'string' || !payload || cipher.isCurrent(payload)) return [];
    return [{ key, field, payload, plaintext: cipher.open(payload, userId, field) }];
  });
  const readable = stale.flatMap((s) => (s.plaintext === null ? [] : [{ ...s, plaintext: s.plaintext }]));
  return {
    set: Object.fromEntries(readable.map((s) => [s.key, cipher.seal(s.plaintext, userId, s.field)])),
    match: Object.fromEntries(readable.map((s) => [s.key, s.payload])),
    unreadable: stale.filter((s) => s.plaintext === null).map((s) => s.field),
  };
}
