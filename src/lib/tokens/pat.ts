// Personal access tokens (ADR 0053, 0119): pure logic only — format, hashing and the proxy's decision.
// Storage is in ./store.ts; the request-time wiring is in src/proxy.ts and src/lib/currentUserId.ts.

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isPatReadRoute } from './patPolicy';

/** `write` is no longer issued (ADR 0119). Tokens made before keep their `mm_pat_w_` prefix and behave as `read`. */
export type TokenScope = 'read' | 'write';
export type ExpiryChoice = 'never' | '30d' | '90d' | '365d';

export const TOKEN_PREFIX = 'mm_pat_';
export const MAX_ACTIVE_TOKENS = 10;

const SCOPE_TAG: Readonly<Record<TokenScope, string>> = { read: 'r', write: 'w' };
const TOKEN_RE = /^mm_pat_([rw])_[A-Za-z0-9_-]{43}$/;
const DAY_MS = 86_400_000;
const EXPIRY_DAYS: Readonly<Record<Exclude<ExpiryChoice, 'never'>, number>> = { '30d': 30, '90d': 90, '365d': 365 };

/** `randomBytes` is injected so this stays pure; pass 32 bytes from a CSPRNG. */
export function generateToken(scope: TokenScope, randomBytes: Uint8Array): string {
  if (randomBytes.length < 32) throw new Error('Token entropy must be at least 32 bytes');
  const body = Buffer.from(randomBytes.slice(0, 32)).toString('base64url');
  return `${TOKEN_PREFIX}${SCOPE_TAG[scope]}_${body}`;
}

/** SHA-256 is enough here: tokens are 256-bit random, so there is nothing to brute-force. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A well-formed PAT from an `Authorization: Bearer …` header, else null. */
export function parseBearer(header: string | null): string | null {
  if (!header) return null;
  const m = /^bearer\s+(\S+)$/i.exec(header.trim());
  if (!m) return null;
  return TOKEN_RE.test(m[1]) ? m[1] : null;
}

export function expiryFor(choice: ExpiryChoice, now: Date): Date | null {
  if (choice === 'never') return null;
  return new Date(now.getTime() + EXPIRY_DAYS[choice] * DAY_MS);
}

export function isUsable(t: { revokedAt: Date | null; expiresAt: Date | null }, now: Date): boolean {
  if (t.revokedAt) return false;
  return t.expiresAt === null || t.expiresAt.getTime() > now.getTime();
}

export const createTokenSchema = z.object({
  name: z.string().trim().min(1).max(60),
  scope: z.literal('read', { message: 'Access tokens are read-only' }).default('read'),
  expiry: z.enum(['never', '30d', '90d', '365d']).default('90d'),
});
export type CreateTokenInput = z.infer<typeof createTokenSchema>;

export type PatDecision =
  | { kind: 'none' }
  | { kind: 'allow'; rateKey: string }
  | { kind: 'deny'; status: 403; error: string };

/** Cheap, database-free gate for the proxy. The database lookup (revoked / expired / owner) happens in getCurrentUserId. */
export function checkPatRequest(req: { method: string; path: string; authorization: string | null }): PatDecision {
  const token = parseBearer(req.authorization);
  if (!token) return { kind: 'none' };
  if (!req.path.startsWith('/api/')) {
    return { kind: 'deny', status: 403, error: 'Access tokens only work on /api endpoints' };
  }
  if (!isPatReadRoute(req.method, req.path)) {
    return { kind: 'deny', status: 403, error: 'This endpoint is not available to access tokens, which can only read a listed set of data routes' };
  }
  return { kind: 'allow', rateKey: `pat:${hashToken(token).slice(0, 16)}` };
}
