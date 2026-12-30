import { describe, expect, it } from 'vitest';
import { servesUser, statusHistoryWriter } from './sharedData';

describe('shared database rules', () => {
  it('writes the shared history only from the hosted production deployment (#895)', () => {
    expect(statusHistoryWriter(true, { NODE_ENV: 'production', VERCEL_ENV: 'production' })).toBe('hosted');
    expect(statusHistoryWriter(true, { NODE_ENV: 'production' })).toBe('none');
    expect(statusHistoryWriter(true, { NODE_ENV: 'production', VERCEL_ENV: 'preview' })).toBe('none');
    expect(statusHistoryWriter(true, { NODE_ENV: 'development', VERCEL_ENV: 'production' })).toBe('none');
  });

  it('lets a self-hosted install keep its own history, but not from dev or a preview', () => {
    expect(statusHistoryWriter(false, { NODE_ENV: 'production' })).toBe('own');
    expect(statusHistoryWriter(false, { NODE_ENV: 'production', VERCEL_ENV: 'production' })).toBe('own');
    expect(statusHistoryWriter(false, { NODE_ENV: 'development' })).toBe('none');
    expect(statusHistoryWriter(false, { NODE_ENV: 'production', VERCEL_ENV: 'preview' })).toBe('none');
    expect(statusHistoryWriter(false, { NODE_ENV: 'production', VERCEL_ENV: 'development' })).toBe('none');
  });

  it('keeps hosted and local alerts apart', () => {
    expect(servesUser('local', true)).toBe(false);
    expect(servesUser('user_1', true)).toBe(true);
    expect(servesUser('local', false)).toBe(true);
    expect(servesUser('user_1', false)).toBe(false);
  });
});
