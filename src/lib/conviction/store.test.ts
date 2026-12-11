import { ObjectId } from 'mongodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAlert = vi.fn(async () => ({ id: 'new-alert' }));
const updateAlert = vi.fn<(userId: string, id: string, input: object) => Promise<{ id: string } | null>>();
const deleteAlert = vi.fn(async () => true);
vi.mock('@/lib/alerts/store', () => ({ createAlert, updateAlert, deleteAlert }));

const findOne = vi.fn();
const findOneAndUpdate = vi.fn();
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({ collection: () => ({ findOne, findOneAndUpdate, countDocuments: async () => 1 }) }),
}));

const { upsertEntry } = await import('./store');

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
