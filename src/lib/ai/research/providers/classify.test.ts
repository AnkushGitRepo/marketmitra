import { describe, expect, it } from 'vitest';
import { classifyStatus, parseRetryAfter } from './classify';

const NOW = Date.parse('2026-12-20T10:00:00Z');

describe('classifyStatus', () => {
  it('passes a 2xx answer', () => {
    expect(classifyStatus(200, null, '{}', NOW)).toBeNull();
    expect(classifyStatus(204, null, '', NOW)).toBeNull();
  });
  it.each([401, 403])('treats %i as our key being refused', (status) => {
    expect(classifyStatus(status, null, 'nope', NOW)).toEqual({ kind: 'bad_key' });
  });
  it.each([402, 432, 433])('treats %i as the credits being spent', (status) => {
    expect(classifyStatus(status, null, 'plan limit exceeded', NOW)).toEqual({ kind: 'exhausted' });
  });
  it('treats a plain 429 as a short rate limit and keeps Retry-After', () => {
    expect(classifyStatus(429, '30', 'Too many requests', NOW)).toEqual({ kind: 'rate_limited', retryAfterMs: 30_000 });
    expect(classifyStatus(429, null, '', NOW)).toEqual({ kind: 'rate_limited' });
  });
  it('treats a 429 that talks about credits or a month as exhausted', () => {
    expect(classifyStatus(429, null, 'You have run out of credits', NOW)?.kind).toBe('exhausted');
    expect(classifyStatus(429, null, 'Monthly quota reached', NOW)?.kind).toBe('exhausted');
  });
  it('treats a 429 asking us to wait an hour or more as exhausted', () => {
    expect(classifyStatus(429, '86400', '', NOW)).toEqual({ kind: 'exhausted', retryAfterMs: 86_400_000 });
  });
  it.each([400, 404, 408, 500, 502, 503, 504])('moves on without remembering anything for %i', (status) => {
    expect(classifyStatus(status, null, 'x', NOW)).toEqual({ kind: 'transient' });
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds and dates', () => {
    expect(parseRetryAfter('12', NOW)).toBe(12_000);
    expect(parseRetryAfter('Sun, 20 Dec 2026 10:01:00 GMT', NOW)).toBe(60_000);
    expect(parseRetryAfter('Sun, 20 Dec 2026 09:00:00 GMT', NOW)).toBe(0);
  });
  it('is null when there is nothing usable', () => {
    expect(parseRetryAfter(null, NOW)).toBeNull();
    expect(parseRetryAfter('soon', NOW)).toBeNull();
  });
});
