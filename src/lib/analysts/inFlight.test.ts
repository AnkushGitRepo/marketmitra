import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ claimAnalyst: vi.fn(), releaseAnalyst: vi.fn() }));
vi.mock('./store', () => store);

const { tryClaimAnalyst } = await import('./inFlight');

beforeEach(() => {
  store.claimAnalyst.mockReset();
  store.releaseAnalyst.mockReset().mockResolvedValue(undefined);
});

describe('analyst claim', () => {
  it('gives nothing when another run holds the lease', async () => {
    store.claimAnalyst.mockResolvedValue(null);
    expect(await tryClaimAnalyst('u1', 'ACC')).toBeNull();
  });

  it('releases exactly the lease it took, and survives a failed release', async () => {
    const until = new Date('2026-11-11T11:06:00Z');
    store.claimAnalyst.mockResolvedValue(until);
    store.releaseAnalyst.mockRejectedValue(new Error('db'));
    const release = await tryClaimAnalyst('u1', 'ACC');
    await expect(release!()).resolves.toBeUndefined();
    expect(store.releaseAnalyst).toHaveBeenCalledWith('u1', 'ACC', until);
  });
});
