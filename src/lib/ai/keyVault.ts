import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { encrypt, openSecret, secretContext } from '@/lib/crypto';
import { clearAiSettings, getAiSettings } from '@/lib/userSettings';
import {
  MAX_KEYS_PER_USER,
  defaultKeyLabel,
  deriveKeyStatus,
  maskApiKey,
  normalizeKeyLabel,
  selectPrimaryKey,
  toKeyView,
  utcDayKey,
  type AddUserAiKeyInput,
  type UpdateUserAiKeyPatch,
  type UserAiKeyDoc,
  type UserAiKeySecret,
  type UserAiKeyView,
} from './keyVaultLogic';

export * from './keyVaultLogic';

let indexPromise: Promise<unknown> | null = null;

async function collection() {
  const db = await getDb();
  const col = db.collection<UserAiKeyDoc>('userAiKeys');
  indexPromise ??= col.createIndex({ userId: 1, priority: 1, createdAt: 1 }).catch(() => {
    indexPromise = null;
  });
  await indexPromise;
  return col;
}

function toObjectId(id: string): ObjectId | null {
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

const KEY_FIELD = 'aiKey';

const seal = (apiKey: string, userId: string) => encrypt(apiKey, secretContext(userId, KEY_FIELD));
const unseal = (doc: UserAiKeyDoc) => openSecret(doc.encryptedKey, doc.userId, KEY_FIELD);

/** The client view, flagged when the stored key can no longer be decrypted. */
const viewOf = (doc: UserAiKeyDoc, now: Date) => toKeyView(doc, now, unseal(doc) !== null);

function toSecret(doc: UserAiKeyDoc, now: Date): UserAiKeySecret | null {
  const apiKey = unseal(doc);
  if (apiKey === null) return null;
  const today = utcDayKey(now);
  return {
    id: doc._id ? doc._id.toHexString() : '',
    provider: doc.provider,
    label: doc.label,
    apiKey,
    model: doc.model ?? null,
    priority: doc.priority,
    isEnabled: doc.isEnabled,
    status: deriveKeyStatus(doc, now),
    cooldownUntil: doc.cooldownUntil ?? null,
    lastError: doc.lastError ?? null,
    requestCountToday: doc.requestDateUtc === today ? doc.requestCountToday : 0,
    lastUsedAt: doc.lastUsedAt ?? null,
  };
}

/**
 * Migrates a legacy single key stored on `userSettings` into `userAiKeys` once,
 * atomically using `source: 'legacy_migration'` so concurrent reads never duplicate it.
 */
export async function ensureMigratedLegacyKey(userId: string, now: Date = new Date()): Promise<void> {
  const col = await collection();
  const existingCount = await col.countDocuments({ userId });
  if (existingCount > 0) return;

  const legacy = await getAiSettings(userId).catch(() => null);
  if (!legacy) return;

  await col.updateOne(
    { userId, source: 'legacy_migration' },
    {
      $setOnInsert: {
        userId,
        provider: legacy.provider,
        label: defaultKeyLabel(legacy.provider, 0),
        encryptedKey: seal(legacy.apiKey, userId),
        maskedKey: maskApiKey(legacy.apiKey),
        model: legacy.model ?? null,
        priority: 1,
        isEnabled: true,
        cooldownUntil: null,
        lastError: null,
        requestCountToday: 0,
        requestDateUtc: utcDayKey(now),
        lastUsedAt: null,
        source: 'legacy_migration',
        createdAt: legacy.updatedAt ?? now,
        updatedAt: now,
      },
    },
    { upsert: true }
  );
  await clearAiSettings(userId).catch(() => undefined);
}

/** Lists all stored AI credentials for a user (safe client views, ordered by priority). */
export async function listUserAiKeys(userId: string, now: Date = new Date()): Promise<UserAiKeyView[]> {
  await ensureMigratedLegacyKey(userId, now);
  const col = await collection();
  const docs = await col.find({ userId }).sort({ priority: 1, createdAt: 1 }).toArray();
  return docs.map((d) => viewOf(d, now));
}

/** Server-only listing of decrypted credentials ordered by priority. */
export async function listUserAiKeySecrets(userId: string, now: Date = new Date()): Promise<UserAiKeySecret[]> {
  await ensureMigratedLegacyKey(userId, now);
  const col = await collection();
  const docs = await col.find({ userId }).sort({ priority: 1, createdAt: 1 }).toArray();
  return docs.flatMap((d) => {
    const s = toSecret(d, now);
    return s ? [s] : [];
  });
}

/** Returns the single highest-priority active key for `userId`. */
export async function getPrimaryActiveKey(userId: string, now: Date = new Date()): Promise<UserAiKeySecret | null> {
  const secrets = await listUserAiKeySecrets(userId, now);
  return selectPrimaryKey(secrets, now);
}

/** Server-only lookup for a single credential owned by `userId`. */
export async function getUserAiKeySecretById(
  userId: string,
  keyId: string,
  now: Date = new Date()
): Promise<UserAiKeySecret | null> {
  const _id = toObjectId(keyId);
  if (!_id) return null;
  const col = await collection();
  const doc = await col.findOne({ _id, userId });
  return doc ? toSecret(doc, now) : null;
}

/** What replacing a key needs to know, available even when the stored key cannot be decrypted. */
export async function findUserAiKey(
  userId: string,
  keyId: string
): Promise<Pick<UserAiKeyDoc, 'provider' | 'model'> | null> {
  const _id = toObjectId(keyId);
  if (!_id) return null;
  const col = await collection();
  const doc = await col.findOne({ _id, userId });
  return doc ? { provider: doc.provider, model: doc.model ?? null } : null;
}

/** Adds a new encrypted AI credential to the user's vault. */
export async function addUserAiKey(
  userId: string,
  input: AddUserAiKeyInput,
  now: Date = new Date()
): Promise<UserAiKeyView> {
  await ensureMigratedLegacyKey(userId, now);
  const col = await collection();
  const existing = await col.find({ userId }).sort({ priority: 1, createdAt: 1 }).toArray();
  if (existing.length >= MAX_KEYS_PER_USER) {
    throw new Error(`You can store at most ${MAX_KEYS_PER_USER} AI keys.`);
  }

  const sameProviderCount = existing.filter((d) => d.provider === input.provider).length;
  const maxPriority = existing.reduce((max, d) => Math.max(max, d.priority), 0);
  const trimmedKey = input.apiKey.trim();

  const doc: UserAiKeyDoc = {
    userId,
    provider: input.provider,
    label: normalizeKeyLabel(input.label, input.provider, sameProviderCount),
    encryptedKey: seal(trimmedKey, userId),
    maskedKey: maskApiKey(trimmedKey),
    model: input.model?.trim() || null,
    priority: maxPriority + 1,
    isEnabled: input.isEnabled ?? true,
    cooldownUntil: null,
    lastError: null,
    requestCountToday: 0,
    requestDateUtc: utcDayKey(now),
    lastUsedAt: null,
    source: 'vault',
    createdAt: now,
    updatedAt: now,
  };

  const res = await col.insertOne(doc);
  return viewOf({ ...doc, _id: res.insertedId }, now);
}

/** Updates a stored credential's metadata, priority, status, or key material. */
export async function updateUserAiKey(
  userId: string,
  keyId: string,
  patch: UpdateUserAiKeyPatch,
  now: Date = new Date()
): Promise<UserAiKeyView | null> {
  const _id = toObjectId(keyId);
  if (!_id) return null;
  const col = await collection();
  const existing = await col.findOne({ _id, userId });
  if (!existing) return null;

  const set: Partial<UserAiKeyDoc> = { updatedAt: now };
  if (patch.label !== undefined) {
    const cleaned = patch.label.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (cleaned) set.label = cleaned;
  }
  if (patch.model !== undefined) {
    set.model = patch.model?.trim() || null;
  }
  if (patch.isEnabled !== undefined) {
    set.isEnabled = patch.isEnabled;
  }
  if (patch.priority !== undefined && Number.isFinite(patch.priority)) {
    set.priority = Math.max(1, Math.round(patch.priority));
  }
  if (patch.apiKey !== undefined && patch.apiKey.trim()) {
    const trimmed = patch.apiKey.trim();
    set.encryptedKey = seal(trimmed, userId);
    set.maskedKey = maskApiKey(trimmed);
    set.cooldownUntil = null;
    set.lastError = null;
  }
  if (patch.clearCooldown) {
    set.cooldownUntil = null;
    set.lastError = null;
  }

  const updated = await col.findOneAndUpdate(
    { _id, userId },
    { $set: set },
    { returnDocument: 'after' }
  );
  return updated ? viewOf(updated, now) : null;
}

/** Reorders all keys owned by `userId` to match `orderedIds` priority `1..N`. */
export async function reorderUserAiKeys(
  userId: string,
  orderedIds: readonly string[],
  now: Date = new Date()
): Promise<UserAiKeyView[]> {
  const col = await collection();
  const docs = await col.find({ userId }).sort({ priority: 1, createdAt: 1 }).toArray();
  const rank = new Map<string, number>();
  orderedIds.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx + 1);
  });

  let tail = orderedIds.length + 1;
  const ops = docs.map((d) => {
    const id = d._id?.toHexString() ?? '';
    const nextPriority = rank.get(id) ?? tail++;
    return {
      updateOne: {
        filter: { _id: d._id, userId },
        update: { $set: { priority: nextPriority, updatedAt: now } },
      },
    };
  });
  if (ops.length > 0) await col.bulkWrite(ops);

  const refreshed = await col.find({ userId }).sort({ priority: 1, createdAt: 1 }).toArray();
  return refreshed.map((d) => viewOf(d, now));
}

/** Deletes a single credential owned by `userId`. Returns true if a key was deleted. */
export async function removeUserAiKey(userId: string, keyId: string): Promise<boolean> {
  const _id = toObjectId(keyId);
  if (!_id) return false;
  const col = await collection();
  const res = await col.deleteOne({ _id, userId });
  return res.deletedCount > 0;
}

/** Removes every credential owned by `userId` (used by legacy `DELETE /api/settings/ai`). */
export async function clearAllUserAiKeys(userId: string): Promise<void> {
  const col = await collection();
  await col.deleteMany({ userId });
  await clearAiSettings(userId).catch(() => undefined);
}

/** Marks a credential as temporarily rate-limited until `until`. */
export async function markKeyCooldown(
  userId: string,
  keyId: string,
  until: Date,
  errorCode: string = 'rate_limited',
  now: Date = new Date()
): Promise<void> {
  const _id = toObjectId(keyId);
  if (!_id) return;
  const col = await collection();
  await col.updateOne(
    { _id, userId },
    { $set: { cooldownUntil: until, lastError: errorCode, updatedAt: now } }
  );
}

/** Marks a credential as invalid (e.g. HTTP 401/403 from provider). */
export async function markKeyInvalid(
  userId: string,
  keyId: string,
  errorCode: string = 'invalid_key',
  now: Date = new Date()
): Promise<void> {
  const _id = toObjectId(keyId);
  if (!_id) return;
  const col = await collection();
  await col.updateOne(
    { _id, userId },
    { $set: { lastError: errorCode, cooldownUntil: null, updatedAt: now } }
  );
}

/** Clears cooldown/error flags after a successful request or test. */
export async function markKeyHealthy(
  userId: string,
  keyId: string,
  now: Date = new Date()
): Promise<void> {
  const _id = toObjectId(keyId);
  if (!_id) return;
  const col = await collection();
  await col.updateOne(
    { _id, userId },
    { $set: { cooldownUntil: null, lastError: null, updatedAt: now } }
  );
}

/** Atomically increments today's UTC request counter and updates `lastUsedAt`. */
export async function recordKeyUsage(
  userId: string,
  keyId: string,
  now: Date = new Date()
): Promise<void> {
  const _id = toObjectId(keyId);
  if (!_id) return;
  const col = await collection();
  const today = utcDayKey(now);
  await col.updateOne(
    { _id, userId },
    [
      {
        $set: {
          requestCountToday: {
            $cond: [{ $eq: ['$requestDateUtc', today] }, { $add: [{ $ifNull: ['$requestCountToday', 0] }, 1] }, 1],
          },
          requestDateUtc: today,
          lastUsedAt: now,
          updatedAt: now,
        },
      },
    ]
  );
}
