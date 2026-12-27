import { ObjectId } from 'mongodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAlert = vi.fn(async () => ({ id: 'new-alert' }));
const updateAlert = vi.fn<(userId: string, id: string, input: object) => Promise<{ id: string } | null>>();
const deleteAlert = vi.fn(async () => true);
vi.mock('@/lib/alerts/store', () => ({ createAlert, updateAlert, deleteAlert }));

const findOne = vi.fn();
const findOneAndUpdate = vi.fn();
const findOneAndDelete = vi.fn();
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({
    collection: () => ({ findOne, findOneAndUpdate, findOneAndDelete, countDocuments: async () => 1, createIndexes: async () => [] }),
  }),
}));

const { upsertEntry, deleteEntry } = await import('./store');

const existing = {
  _id: new ObjectId(),
  userId: 'u1',
  symbol: 'TCS',
  tag: 'tracking',
  waitFor: null,
  targetPrice: 3000,
  targetDirection: 'at_or_below',
  noteId: null,
  alertId: 'a1',
};

beforeEach(() => {
  vi.clearAllMocks();
  findOne.mockResolvedValue(existing);
  findOneAndUpdate.mockResolvedValue(existing);
  updateAlert.mockResolvedValue({ id: 'a1' });
});

const sentToAlert = () => updateAlert.mock.calls[0][2];

describe('upsertEntry and the price alert', () => {
  it('does not re-arm the alert when only other fields change', async () => {
    await upsertEntry('u1', { symbol: 'TCS', tag: 'high', targetPrice: 3000, targetDirection: 'at_or_below' });
    expect(sentToAlert()).not.toHaveProperty('params');
    expect(createAlert).not.toHaveBeenCalled();
  });

  it.each([
    ['price', { targetPrice: 2800 }],
    ['direction', { targetDirection: 'at_or_above' as const }],
  ])('re-arms it when the target %s changes', async (_what, change) => {
    await upsertEntry('u1', { symbol: 'TCS', ...change });
    expect(sentToAlert()).toHaveProperty('params');
  });

  it('creates the alert again, with the target, if it was deleted', async () => {
    updateAlert.mockResolvedValue(null);
    await upsertEntry('u1', { symbol: 'TCS', tag: 'high' });
    expect(createAlert).toHaveBeenCalledWith('u1', expect.objectContaining({ symbol: 'TCS', params: expect.anything() }));
  });
});

describe('upsertEntry and the P/E alert', () => {
  const watched = { ...existing, targetPrice: null, alertId: null, maxPe: 20, valuationAlertId: 'v1' };
  const saved = () => findOneAndUpdate.mock.calls[0][1].$set;

  it('creates one when a level is first set', async () => {
    findOne.mockResolvedValue({ ...watched, maxPe: undefined, valuationAlertId: undefined });
    await upsertEntry('u1', { symbol: 'TCS', maxPe: 18 });
    expect(createAlert).toHaveBeenCalledWith('u1', expect.objectContaining({ type: 'valuation_pe', symbol: 'TCS', params: { maxPe: 18 } }));
    expect(saved()).toMatchObject({ maxPe: 18, valuationAlertId: 'new-alert', alertId: null });
  });

  it('re-arms it only when the level changes', async () => {
    findOne.mockResolvedValue(watched);
    await upsertEntry('u1', { symbol: 'TCS', tag: 'high' });
    expect(sentToAlert()).not.toHaveProperty('params');
    updateAlert.mockClear();
    await upsertEntry('u1', { symbol: 'TCS', maxPe: 15 });
    expect(sentToAlert()).toMatchObject({ params: { maxPe: 15 } });
  });

  it('removes it when the level is cleared, and with the entry', async () => {
    findOne.mockResolvedValue(watched);
    await upsertEntry('u1', { symbol: 'TCS', maxPe: null });
    expect(deleteAlert).toHaveBeenCalledWith('u1', 'v1');
    expect(saved()).toMatchObject({ maxPe: null, valuationAlertId: null });

    deleteAlert.mockClear();
    findOneAndDelete.mockResolvedValue({ ...watched, alertId: 'a1' });
    await deleteEntry('u1', 'TCS');
    expect(deleteAlert.mock.calls.map((c) => (c as unknown[])[1])).toEqual(['a1', 'v1']);
  });
});

describe('fund entries', () => {
  const saved = () => findOneAndUpdate.mock.calls[0][1].$set;

  it('matches old entries, which have no kind, when saving a stock', async () => {
    await upsertEntry('u1', { symbol: 'TCS', tag: 'high' });
    expect(findOne).toHaveBeenCalledWith({ userId: 'u1', symbol: 'TCS', kind: { $in: [null, 'stock'] } });
    expect(findOneAndUpdate.mock.calls[0][0]).toEqual({ userId: 'u1', symbol: 'TCS', kind: { $in: [null, 'stock'] } });
    expect(saved()).toMatchObject({ kind: 'stock' });
  });

  it('keeps a NAV target as a nav_threshold alert with no symbol', async () => {
    findOne.mockResolvedValue(null);
    await upsertEntry('u1', { kind: 'fund', symbol: '120503', name: 'Axis ELSS', targetPrice: 100 });
    expect(createAlert).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ type: 'nav_threshold', symbol: null, params: { schemeCode: 120503, fundName: 'Axis ELSS', direction: 'below', threshold: 100 } })
    );
    expect(findOneAndUpdate.mock.calls[0][0]).toEqual({ userId: 'u1', symbol: '120503', kind: 'fund' });
    expect(saved()).toMatchObject({ kind: 'fund', name: 'Axis ELSS' });
  });

  it('removes a fund entry by its kind', async () => {
    findOneAndDelete.mockResolvedValue({ ...existing, kind: 'fund', alertId: 'a9' });
    await deleteEntry('u1', '120503', 'fund');
    expect(findOneAndDelete).toHaveBeenCalledWith({ userId: 'u1', symbol: '120503', kind: 'fund' });
  });
});

describe('an IPO entry', () => {
  const slug = 'acme-ipo';

  it('creates an IPO alert with no symbol and keeps it on later saves', async () => {
    findOne.mockResolvedValue(null);
    await upsertEntry('u1', { kind: 'ipo', symbol: slug, name: 'Acme Ltd', ipoTrigger: 'opens' });
    expect(createAlert).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ type: 'ipo', symbol: null, params: { ipoSlug: slug, trigger: 'opens' } })
    );
    // No valuation alert, and no price alert.
    expect(createAlert).toHaveBeenCalledTimes(1);
  });

  it('does not touch the alert when only the tag changes', async () => {
    findOne.mockResolvedValue({ ...existing, kind: 'ipo', symbol: slug, targetPrice: null, alertId: 'ipo-alert' });
    updateAlert.mockResolvedValue({ id: 'ipo-alert' });
    await upsertEntry('u1', { kind: 'ipo', symbol: slug, tag: 'high', name: 'Acme Ltd', ipoTrigger: 'last_day' });
    expect(createAlert).not.toHaveBeenCalled();
    expect(updateAlert.mock.calls.every((c) => !('params' in (c[2] as object)))).toBe(true);
  });

  it('keeps the alert as it is when the IPO could not be looked up', async () => {
    findOne.mockResolvedValue({ ...existing, kind: 'ipo', symbol: slug, targetPrice: null, alertId: 'ipo-alert' });
    await upsertEntry('u1', { kind: 'ipo', symbol: slug, tag: 'wait' });
    expect(createAlert).not.toHaveBeenCalled();
    expect(updateAlert).not.toHaveBeenCalled();
    expect(deleteAlert).not.toHaveBeenCalled();
  });

  it('creates no alert for an IPO that has listed', async () => {
    findOne.mockResolvedValue(null);
    await upsertEntry('u1', { kind: 'ipo', symbol: slug, name: 'Acme Ltd', ipoTrigger: null });
    expect(createAlert).not.toHaveBeenCalled();
  });

  it('looks the entry up by the slug as typed, not upper-cased', async () => {
    findOne.mockResolvedValue(null);
    await upsertEntry('u1', { kind: 'ipo', symbol: slug, name: 'Acme Ltd', ipoTrigger: 'opens' });
    expect(findOne).toHaveBeenCalledWith({ userId: 'u1', symbol: slug, kind: 'ipo' });
  });

  it('deletes by the slug as stored and removes its alert', async () => {
    findOneAndDelete.mockResolvedValue({ ...existing, kind: 'ipo', symbol: slug, alertId: 'ipo-alert' });
    expect(await deleteEntry('u1', slug, 'ipo')).toBe(true);
    expect(findOneAndDelete).toHaveBeenCalledWith({ userId: 'u1', symbol: slug, kind: 'ipo' });
    expect(deleteAlert).toHaveBeenCalledWith('u1', 'ipo-alert');
  });
});
