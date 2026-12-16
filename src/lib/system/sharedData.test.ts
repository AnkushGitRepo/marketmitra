import { describe, expect, it } from 'vitest';
import { recordsStatusHistory, servesUser } from './sharedData';

describe('shared database rules', () => {
  it('records status history only from a real deployment', () => {
    expect(recordsStatusHistory({ NODE_ENV: 'production', VERCEL_ENV: 'production' })).toBe(true);
    expect(recordsStatusHistory({ NODE_ENV: 'production' })).toBe(true);
    expect(recordsStatusHistory({ NODE_ENV: 'development' })).toBe(false);
    expect(recordsStatusHistory({ NODE_ENV: 'production', VERCEL_ENV: 'preview' })).toBe(false);
  });

  it('keeps hosted and local alerts apart', () => {
    expect(servesUser('local', true)).toBe(false);
    expect(servesUser('user_1', true)).toBe(true);
    expect(servesUser('local', false)).toBe(true);
    expect(servesUser('user_1', false)).toBe(false);
  });
});
