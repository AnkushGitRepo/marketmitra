import { beforeEach, describe, expect, it, vi } from 'vitest';

const col = vi.hoisted(() => ({ updateOne: vi.fn(), deleteOne: vi.fn() }));
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => col }) }));

import { releaseCoverLock, takeCoverLock } from './coverLock';

const NOW = new Date('2026-12-31T06:00:00.000Z');

beforeEach(() => vi.clearAllMocks());

describe('cover lock', () => {
  it('takes a free or expired lock', async () => {
    col.updateOne.mockResolvedValue({});
    expect(await takeCoverLock('u1', NOW)).toBe(true);
    expect(col.updateOne).toHaveBeenCalledWith(
      { _id: 'u1', expiresAt: { $lte: NOW } },
      { $set: { userId: 'u1', expiresAt: new Date(NOW.getTime() + 60_000) } },
      { upsert: true }
    );
  });

  it('is refused while another request holds it', async () => {
    col.updateOne.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    expect(await takeCoverLock('u1', NOW)).toBe(false);
  });

  it('passes on any other failure', async () => {
    col.updateOne.mockRejectedValue(new Error('down'));
    await expect(takeCoverLock('u1', NOW)).rejects.toThrow('down');
  });

  it('releases', async () => {
    await releaseCoverLock('u1');
    expect(col.deleteOne).toHaveBeenCalledWith({ _id: 'u1' });
  });
});
