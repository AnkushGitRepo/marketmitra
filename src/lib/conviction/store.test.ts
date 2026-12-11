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
  getDb: async () => ({ collection: () => ({ findOne, findOneAndUpdate, findOneAndDelete, countDocuments: async () => 1 }) }),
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
