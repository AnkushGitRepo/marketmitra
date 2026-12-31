import { beforeEach, describe, expect, it, vi } from 'vitest';

const toArray = vi.fn(async () => []);
const find = vi.fn(() => ({ toArray }));
const createIndexes = vi.fn(async () => []);
const pausedUsersExcluded = vi.fn<() => Promise<{ userId?: { $nin: string[] } }>>(async () => ({}));
const isHosted = vi.fn(() => true);

const findOne = vi.fn();
const findOneAndUpdate = vi.fn();
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({ collection: () => ({ find, findOne, findOneAndUpdate, createIndexes }) }),
}));
vi.mock('@/lib/account/lifecycleStore', () => ({ pausedUsersExcluded }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted }));

const { activeAlertsFilter, listActiveAlerts, listPendingDeliveries, updateAlert, upsertIpoWatch } = await import('./store');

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

describe('editing an IPO alert (#696)', () => {
  const params = {
    triggers: { opens: true, lastDay: true, allotmentListing: false },
    gmpThresholdPct: 20,
    ipoType: 'all' as const,
  };
  const stored = { _id: { toString: () => 'a'.repeat(24) }, type: 'ipo_watch', status: 'active', params };
  const update = () => findOneAndUpdate.mock.calls[0][1];
  const dropGmpKeys = { sentKeys: /:gmp$/ };

  beforeEach(() => {
    findOne.mockResolvedValue(stored);
    findOneAndUpdate.mockResolvedValue(stored);
  });

  it('keeps sentKeys on a save, so an edit does not re-announce', async () => {
    await upsertIpoWatch('u1', { ...params, triggers: { ...params.triggers, allotmentListing: true } });

    expect(update().$set).not.toHaveProperty('sentKeys');
    expect(update().$setOnInsert).not.toHaveProperty('sentKeys');
    expect(update()).not.toHaveProperty('$pull');
    expect(update().$set.paramsChangedAt).toBeInstanceOf(Date);
  });

  it('starts a new watch with no sentKeys', async () => {
    findOne.mockResolvedValue(null);

    await upsertIpoWatch('u1', params);

    expect(update().$setOnInsert.sentKeys).toEqual([]);
    expect(update().$set.paramsChangedAt).toBeInstanceOf(Date);
  });

  it('forgets only the grey-market keys when the threshold changes', async () => {
    await upsertIpoWatch('u1', { ...params, gmpThresholdPct: 40 });

    expect(update().$pull).toEqual(dropGmpKeys);
  });

  it('does not move paramsChangedAt when nothing changed', async () => {
    await upsertIpoWatch('u1', { ...params });

    expect(update().$set).not.toHaveProperty('paramsChangedAt');
  });

  it('applies the same rules to an edit by id', async () => {
    await updateAlert('u1', 'a'.repeat(24), { params: { ...params, gmpThresholdPct: undefined } });

    expect(update().$pull).toEqual(dropGmpKeys);
    expect(update().$set.paramsChangedAt).toBeInstanceOf(Date);

    findOneAndUpdate.mockClear();
    await updateAlert('u1', 'a'.repeat(24), { note: 'x' });
    expect(update()).not.toHaveProperty('$pull');
    expect(update().$set).not.toHaveProperty('paramsChangedAt');
  });
});
