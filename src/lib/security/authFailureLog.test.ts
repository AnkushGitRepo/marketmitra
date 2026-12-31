import { describe, expect, it, vi } from 'vitest';
import { createAuthFailureLog } from './authFailureLog';

const setup = () => {
  const lines: string[] = [];
  let time = 1_000_000;
  const log = createAuthFailureLog({ now: () => time, warn: (line) => lines.push(line) });
  return { lines, log, advance: (ms: number) => (time += ms) };
};

describe('auth failure log', () => {
  it('writes the reason, method and API area, and nothing that names a record or a token', () => {
    const { lines, log } = setup();
    log('token-route', { method: 'POST', path: '/api/holdings/65f1c0ffee' });
    expect(lines).toEqual(['[auth] refused: token-route POST /api/holdings']);
  });

  it('leaves out a method or area that is not an ordinary one, so a caller cannot write lines of its own', () => {
    const { lines, log } = setup();
    log('cross-site', { method: 'BREW\nfake', path: '/api/a%0Ab' });
    expect(lines).toEqual(['[auth] refused: cross-site']);
  });

  it('writes each reason at most once a minute and then says how many it left out', () => {
    const { lines, log, advance } = setup();
    log('token-invalid');
    log('token-invalid');
    log('token-invalid');
    log('cross-site');
    advance(59_999);
    log('token-invalid');
    expect(lines).toEqual(['[auth] refused: token-invalid', '[auth] refused: cross-site']);
    advance(1);
    log('token-invalid');
    expect(lines.at(-1)).toBe('[auth] refused: token-invalid (3 more since the last line)');
  });

  it('writes to the server log by default', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { logAuthFailure } = await import('./authFailureLog');
    logAuthFailure('token-invalid');
    expect(warn).toHaveBeenCalledWith('[auth] refused: token-invalid');
    warn.mockRestore();
  });
});
