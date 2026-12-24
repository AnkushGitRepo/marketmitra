import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/mongodb', () => ({ getDb: vi.fn() }));

const { lifecycleByUser } = await import('./userStatsLoad');

describe('lifecycleByUser', () => {
  it('keys each status by the document _id, which is the user id', () => {
    const map = lifecycleByUser([
      { _id: 'user_a', status: 'deactivated' },
      { _id: 'user_b', status: 'pending_deletion' },
    ]);
    expect(map.get('user_a')).toBe('deactivated');
    expect(map.get('user_b')).toBe('pending_deletion');
    expect(map.get('undefined')).toBeUndefined();
  });
});
