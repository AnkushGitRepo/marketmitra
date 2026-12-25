import type { ObjectId } from 'mongodb';
import { PROVIDERS, type AiProvider } from './providerCatalog';

export const MAX_KEYS_PER_USER = 25;
export const MAX_KEY_LABEL_LENGTH = 60;
export const RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;

export type KeyHealthStatus = 'active' | 'cooldown' | 'invalid' | 'disabled' | 'undecryptable';

export interface UserAiKeyDoc {
  _id?: ObjectId;
  userId: string;
  provider: AiProvider;
  label: string;
  encryptedKey: string;
  maskedKey: string;
  model: string | null;
  priority: number;
  isEnabled: boolean;
  cooldownUntil: Date | null;
  lastError: string | null;
  requestCountToday: number;
  requestDateUtc: string | null;
  lastUsedAt: Date | null;
  source?: 'legacy_migration' | 'vault';
  createdAt: Date;
  updatedAt: Date;
}

/** Client-safe view of a stored credential — never includes `encryptedKey` or the raw key. */
export interface UserAiKeyView {
  readonly id: string;
  readonly provider: AiProvider;
  readonly label: string;
  readonly maskedKey: string;
  readonly model: string | null;
  readonly priority: number;
  readonly isEnabled: boolean;
  readonly status: KeyHealthStatus;
  readonly cooldownUntil: string | null;
  readonly lastError: string | null;
  readonly requestCountToday: number;
  readonly lastUsedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Server-only credential including the decrypted API key. */
export interface UserAiKeySecret {
  readonly id: string;
  readonly provider: AiProvider;
  readonly label: string;
  readonly apiKey: string;
  readonly model: string | null;
  readonly priority: number;
  readonly isEnabled: boolean;
  readonly status: KeyHealthStatus;
  readonly cooldownUntil: Date | null;
  readonly lastError: string | null;
  readonly requestCountToday: number;
  readonly lastUsedAt: Date | null;
}

export interface AddUserAiKeyInput {
  readonly provider: AiProvider;
  readonly label?: string | null;
  readonly apiKey: string;
  readonly model?: string | null;
  readonly isEnabled?: boolean;
}

export interface UpdateUserAiKeyPatch {
  readonly label?: string;
  readonly model?: string | null;
  readonly isEnabled?: boolean;
  readonly priority?: number;
  readonly apiKey?: string;
  readonly clearCooldown?: boolean;
}

/** Masks an API key so only its last 4 characters are exposed to the client. */
export function maskApiKey(apiKey: string): string {
  return `••••${apiKey.trim().slice(-4)}`;
}

/** UTC YYYY-MM-DD key used to reset `requestCountToday` cleanly at UTC midnight. */
export function utcDayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Computes the live health status for a stored credential. */
export function deriveKeyStatus(
  doc: Pick<UserAiKeyDoc, 'isEnabled' | 'lastError' | 'cooldownUntil'>,
  now: Date = new Date()
): KeyHealthStatus {
  if (!doc.isEnabled) return 'disabled';
  if (doc.lastError === 'invalid_key') return 'invalid';
  if (doc.cooldownUntil && doc.cooldownUntil.getTime() > now.getTime()) return 'cooldown';
  return 'active';
}

/** Projects a stored credential document to a safe client DTO. `readable` is false when it cannot be decrypted. */
export function toKeyView(doc: UserAiKeyDoc, now: Date = new Date(), readable = true): UserAiKeyView {
  const today = utcDayKey(now);
  return {
    id: doc._id ? doc._id.toHexString() : '',
    provider: doc.provider,
    label: doc.label,
    // Masks stored before only the last 4 were shown also carry a prefix.
    maskedKey: maskApiKey(doc.maskedKey),
    model: doc.model ?? null,
    priority: doc.priority,
    isEnabled: doc.isEnabled,
    status: readable ? deriveKeyStatus(doc, now) : 'undecryptable',
    cooldownUntil: doc.cooldownUntil ? doc.cooldownUntil.toISOString() : null,
    lastError: doc.lastError ?? null,
    requestCountToday: doc.requestDateUtc === today ? doc.requestCountToday : 0,
    lastUsedAt: doc.lastUsedAt ? doc.lastUsedAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** Generates a human-friendly default label when the user omits one. */
export function defaultKeyLabel(provider: AiProvider, existingForProvider: number): string {
  const base = PROVIDERS[provider].label;
  return existingForProvider === 0 ? `${base} — Primary` : `${base} — Key ${existingForProvider + 1}`;
}

/** Sanitizes a label string into a bounded single-line name. */
export function normalizeKeyLabel(raw: string | null | undefined, provider: AiProvider, existingForProvider: number): string {
  const cleaned = raw?.replace(/\s+/g, ' ').trim().slice(0, MAX_KEY_LABEL_LENGTH) ?? '';
  return cleaned || defaultKeyLabel(provider, existingForProvider);
}

/**
 * Picks the highest-priority enabled key for legacy/single-key callers (`getUserAiConfig`).
 * Prefers `active` keys, then non-invalid cooling-down keys, then any enabled key.
 */
export function selectPrimaryKey(keys: readonly UserAiKeySecret[], now: Date = new Date()): UserAiKeySecret | null {
  const enabled = [...keys].filter((k) => k.isEnabled).sort((a, b) => a.priority - b.priority);
  if (enabled.length === 0) return null;
  const active = enabled.find((k) => deriveKeyStatus(k, now) === 'active');
  if (active) return active;
  const cooling = enabled
    .filter((k) => k.lastError !== 'invalid_key')
    .sort((a, b) => (a.cooldownUntil?.getTime() ?? 0) - (b.cooldownUntil?.getTime() ?? 0));
  return cooling[0] ?? enabled[0] ?? null;
}

/** Human-readable health pill label shared by Settings and Onboarding key lists. */
export function formatKeyStatus(k: Pick<UserAiKeyView, 'status' | 'cooldownUntil'>, nowMs: number = Date.now()): string {
  if (k.status === 'disabled') return 'Disabled';
  if (k.status === 'undecryptable') return 'Re-enter key';
  if (k.status === 'invalid') return 'Invalid key';
  if (k.status === 'cooldown' && k.cooldownUntil) {
    const mins = Math.max(1, Math.ceil((Date.parse(k.cooldownUntil) - nowMs) / 60_000));
    return `Rate-limited · resets in ${mins}m`;
  }
  return 'Active';
}
