import { beforeEach, describe, expect, it, vi } from 'vitest';

const toArray = vi.fn(async () => []);
const find = vi.fn(() => ({ toArray }));
const createIndexes = vi.fn(async () => []);
const pausedUsersExcluded = vi.fn<() => Promise<{ userId?: { $nin: string[] } }>>(async () => ({}));
const isHosted = vi.fn(() => true);

vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ find, createIndexes }) }) }));
vi.mock('@/lib/account/lifecycleStore', () => ({ pausedUsersExcluded }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted }));

const { activeAlertsFilter, listActiveAlerts, listPendingDeliveries } = await import('./store');

beforeEach(() => {
  vi.clearAllMocks();
  pausedUsersExcluded.mockResolvedValue({});
  isHosted.mockReturnValue(true);
});

describe('activeAlertsFilter (#659)', () => {
  it('excludes local user when hosted with no paused users', () => {
    expect(activeAlertsFilter(true, {})).toEqual({ status: 'active', userId: { $ne: 'local' } });
  });

  it('merges paused users with local exclusion when hosted', () => {
    expect(activeAlertsFilter(true, { userId: { $nin: ['u_paused', 'local'] } })).toEqual({
      status: 'active',
      userId: { $nin: ['local', 'u_paused'] },
    });
  });

  it('scopes to local user when self-hosted', () => {
    expect(activeAlertsFilter(false, {})).toEqual({ status: 'active', userId: 'local' });
  });

  it('returns null when self-hosted and local user is paused', () => {
    expect(activeAlertsFilter(false, { userId: { $nin: ['local'] } })).toBeNull();
  });
});

describe('listActiveAlerts (#659)', () => {
  it('pushes user scoping into Mongo and excludes pendingDelivery', async () => {
    isHosted.mockReturnValue(true);
    pausedUsersExcluded.mockResolvedValue({ userId: { $nin: ['u_paused'] } });

    await listActiveAlerts();

    expect(find).toHaveBeenCalledWith(
      { status: 'active', userId: { $nin: ['local', 'u_paused'] } },
      { projection: { pendingDelivery: 0 } }
    );
  });

  it('skips querying Mongo when self-hosted local user is paused', async () => {
    isHosted.mockReturnValue(false);
    pausedUsersExcluded.mockResolvedValue({ userId: { $nin: ['local'] } });

    expect(await listActiveAlerts()).toEqual([]);
    expect(find).not.toHaveBeenCalled();
  });
});

describe('listPendingDeliveries on a shared database (#1046)', () => {
  it('returns only the local user’s unsent messages on a self-host', async () => {
    isHosted.mockReturnValue(false);
    const delivery = { id: 'd1', payload: {}, claimedAt: new Date(0), attempts: 1 };
    const docs = ['user_hosted', 'local'].map((userId) => ({ _id: `id-${userId}`, userId, pendingDelivery: [delivery] }));
    toArray.mockResolvedValueOnce(docs as never);

    const due = await listPendingDeliveries(new Date(1000));

    expect(due.map((d) => d.userId)).toEqual(['local']);
  });
});
