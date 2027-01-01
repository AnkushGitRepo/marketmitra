import { describe, expect, it } from 'vitest';
import { BRIEF_REQUEST_TIMEOUT_MS, generationError, generationFetchError } from './generationError';

describe('generationError', () => {
  it('keeps the API\'s own message and turns known codes into plain hints', () => {
    expect(generationError(502, 'The model returned an unreadable reply.')).toBe('The model returned an unreadable reply.');
    expect(generationError(400, 'no_ai_key')).toBe('Add your AI key in Settings first.');
    expect(generationError(400, 'no_holdings')).toBe('Add holdings to your portfolio first.');
  });
  it('explains a timeout in plain words when the body was not JSON', () => {
    for (const s of [408, 502, 504, 524]) expect(generationError(s, undefined)).toMatch(/took too long/i);
  });
  it('says a session problem is a session problem, and falls back to a generic line otherwise', () => {
    expect(generationError(401, undefined)).toMatch(/session/i);
    expect(generationError(500, undefined)).toBe('Could not generate the brief right now. Try again in a moment.');
    expect(generationError(500, '  ', 'the read')).toBe('Could not generate the read right now. Try again in a moment.');
  });
  it('never returns a parser error message', () => {
    for (const s of [200, 401, 500, 504]) expect(generationError(s, undefined)).not.toMatch(/expected pattern|JSON|Unexpected token/i);
  });
});

describe('generationFetchError (#715)', () => {
  it('sets the brief client timeout just past the 300s server limit', () => {
    expect(BRIEF_REQUEST_TIMEOUT_MS).toBeGreaterThan(300_000);
  });
  it('explains TimeoutError and AbortError in plain words', () => {
    const timeout = new DOMException('timed out', 'TimeoutError');
    const abort = new DOMException('aborted', 'AbortError');
    expect(generationFetchError(timeout)).toMatch(/took too long/i);
    expect(generationFetchError(abort)).toMatch(/took too long/i);
  });
  it('returns the connection fallback for other fetch errors', () => {
    expect(generationFetchError(new TypeError('Failed to fetch'))).toBe('Could not reach Mitra. Check your connection and try again.');
    expect(generationFetchError('boom', 'Custom fallback.')).toBe('Custom fallback.');
  });
});
