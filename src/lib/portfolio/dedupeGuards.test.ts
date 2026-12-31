import { describe, expect, it } from 'vitest';
import { describeError, hostProblem, sourceProblem } from './dedupeGuards';

describe('hostProblem', () => {
  it('accepts only the exact host of the database about to be written', () => {
    expect(hostProblem('a.example.net', 'a.example.net')).toBeNull();
    for (const confirm of [undefined, '', 'b.example.net', 'A.example.net', 'a.example']) {
      expect(hostProblem(confirm, 'a.example.net')).toMatch(/--confirm-host/);
    }
  });
});

describe('sourceProblem', () => {
  const here = { host: 'a.example.net', database: 'app' };
  it('accepts a backup taken from this database', () => {
    expect(sourceProblem({ ...here }, here)).toBeNull();
  });

  it('refuses another host, another database, or a backup that does not say', () => {
    for (const source of [{ ...here, host: 'b' }, { ...here, database: 'other' }, undefined, {}]) {
      expect(sourceProblem(source, here)).not.toBeNull();
    }
  });
});

describe('describeError', () => {
  it('names the kind of error and its code, never its message or values', () => {
    const error = Object.assign(new Error('E11000 dup key: { userId: "user_secret", symbol: "TCS" }'), { name: 'MongoServerError', code: 11000 });
    expect(describeError(error)).toBe('MongoServerError (code 11000)');
    expect(describeError(new TypeError('user_secret'))).toBe('TypeError');
    expect(describeError('user_secret')).toBe('unknown error');
  });
});
