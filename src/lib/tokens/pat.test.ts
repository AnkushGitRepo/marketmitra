import { describe, expect, it } from 'vitest';
import {
  MAX_ACTIVE_TOKENS,
  checkPatRequest,
  createTokenSchema,
  expiryFor,
  generateToken,
  hashToken,
  isUsable,
  parseBearer,
} from './pat';

const bytes = (n: number) => Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n) % 256);

describe('generateToken', () => {
  it('encodes the scope in a readable prefix and is url-safe', () => {
    const r = generateToken('read', bytes(1));
    const w = generateToken('write', bytes(1));
    expect(r.startsWith('mm_pat_r_')).toBe(true);
    expect(w.startsWith('mm_pat_w_')).toBe(true);
    expect(r).toMatch(/^mm_pat_[rw]_[A-Za-z0-9_-]{43}$/);
  });
  it('differs by randomness and rejects short entropy', () => {
    expect(generateToken('read', bytes(1))).not.toBe(generateToken('read', bytes(2)));
    expect(() => generateToken('read', new Uint8Array(8))).toThrow();
  });
});

describe('hashToken', () => {
  it('is a stable 64-char hex sha256 and never contains the token', () => {
    const t = generateToken('read', bytes(3));
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toContain(t.slice(9, 20));
  });
});

describe('parseBearer', () => {
  const t = generateToken('write', bytes(5));
  it('extracts a PAT from a Bearer header, case-insensitively', () => {
    expect(parseBearer(`Bearer ${t}`)).toBe(t);
    expect(parseBearer(`bearer ${t}`)).toBe(t);
  });
  it('ignores missing, non-bearer and non-PAT credentials', () => {
    expect(parseBearer(null)).toBeNull();
    expect(parseBearer(`Basic ${t}`)).toBeNull();
    expect(parseBearer('Bearer eyJhbGciOi.clerk.jwt')).toBeNull();
    expect(parseBearer(`Bearer ${t} extra`)).toBeNull();
  });
});

describe('expiryFor / isUsable', () => {
  const now = new Date('2026-11-11T00:00:00.000Z');
  it('maps choices to dates, never to null for a finite choice', () => {
    expect(expiryFor('never', now)).toBeNull();
    expect(expiryFor('30d', now)?.toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect(expiryFor('90d', now)?.toISOString()).toBe('2027-02-09T00:00:00.000Z');
    expect(expiryFor('365d', now)?.toISOString()).toBe('2027-11-11T00:00:00.000Z');
  });
  it('rejects revoked and expired tokens, accepts the rest', () => {
    expect(isUsable({ revokedAt: null, expiresAt: null }, now)).toBe(true);
    expect(isUsable({ revokedAt: null, expiresAt: new Date('2026-11-12') }, now)).toBe(true);
    expect(isUsable({ revokedAt: null, expiresAt: new Date('2026-11-10') }, now)).toBe(false);
    expect(isUsable({ revokedAt: new Date('2026-11-01'), expiresAt: null }, now)).toBe(false);
  });
});

describe('createTokenSchema', () => {
  it('accepts a named token and defaults to read', () => {
    expect(createTokenSchema.parse({ name: ' cron ' })).toEqual({ name: 'cron', scope: 'read', expiry: '90d' });
    expect(createTokenSchema.parse({ name: 'cron', scope: 'read' }).scope).toBe('read');
  });
  it('no longer issues write tokens', () => {
    expect(createTokenSchema.safeParse({ name: 'x', scope: 'write' }).success).toBe(false);
  });
  it('rejects empty names, unknown scopes and unknown expiry', () => {
    expect(createTokenSchema.safeParse({ name: '' }).success).toBe(false);
    expect(createTokenSchema.safeParse({ name: 'x', scope: 'admin' }).success).toBe(false);
    expect(createTokenSchema.safeParse({ name: 'x', expiry: '1d' }).success).toBe(false);
  });
  it('caps active tokens at 10', () => expect(MAX_ACTIVE_TOKENS).toBe(10));
});

describe('checkPatRequest (proxy pre-check, no database)', () => {
  const read = generateToken('read', bytes(6));
  const oldWrite = generateToken('write', bytes(7));
  const req = (method: string, path: string, authorization: string | null) => ({ method, path, authorization });

  it('passes through requests with no PAT', () => {
    expect(checkPatRequest(req('GET', '/api/holdings', null)).kind).toBe('none');
    expect(checkPatRequest(req('POST', '/api/ai/chat', 'Bearer other.jwt')).kind).toBe('none');
  });
  it('allows a token on a listed read and keys rate limiting by token hash, not by the token', () => {
    const d = checkPatRequest(req('GET', '/api/holdings', `Bearer ${read}`));
    expect(d.kind).toBe('allow');
    if (d.kind === 'allow') {
      expect(d.rateKey).toMatch(/^pat:[0-9a-f]{16}$/);
      expect(d.rateKey).not.toContain(read.slice(9, 20));
    }
  });
  it('treats an existing write token exactly like a read token', () => {
    expect(checkPatRequest(req('GET', '/api/holdings', `Bearer ${oldWrite}`)).kind).toBe('allow');
    expect(checkPatRequest(req('POST', '/api/holdings', `Bearer ${oldWrite}`))).toMatchObject({ kind: 'deny', status: 403 });
  });
  it('denies every write with 403', () => {
    expect(checkPatRequest(req('POST', '/api/watchlists', `Bearer ${read}`))).toMatchObject({ kind: 'deny', status: 403 });
  });
  it('denies AI, chat, MCP, settings and unknown routes', () => {
    for (const p of ['/api/ai/chat', '/api/mitra/conversations', '/api/mcp', '/api/settings/tokens', '/api/%73ettings/tokens', '/api/new-route'])
      expect(checkPatRequest(req('GET', p, `Bearer ${oldWrite}`)), p).toMatchObject({ kind: 'deny', status: 403 });
  });
  it('denies tokens on non-API paths such as pages', () => {
    expect(checkPatRequest(req('GET', '/settings', `Bearer ${read}`))).toMatchObject({ kind: 'deny', status: 403 });
    expect(checkPatRequest(req('GET', '/api', `Bearer ${read}`))).toMatchObject({ kind: 'deny', status: 403 });
  });
});
