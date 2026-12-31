import { ObjectId } from 'mongodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const col = vi.hoisted(() => ({
  createIndexes: vi.fn(async () => []),
  findOne: vi.fn(),
  find: vi.fn(),
  countDocuments: vi.fn(async () => 2),
  insertOne: vi.fn(async () => ({})),
  findOneAndUpdate: vi.fn(),
  findOneAndDelete: vi.fn(),
}));
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => col }) }));
const saveLots = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/tax/lotStore', () => ({ saveLots }));
const setPurchaseDate = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/tax/dates', () => ({ setPurchaseDate }));

const { addHolding, deleteHolding, getHolding, listHoldings, updateHolding } = await import('./holdings');

const _id = new ObjectId();
const id = _id.toString();
const doc = { _id, userId: 'u1', symbol: 'TCS', quantity: 10, avgPrice: 100, createdAt: new Date(0), updatedAt: new Date(0) };

beforeEach(() => {
  vi.clearAllMocks();
  saveLots.mockResolvedValue(undefined);
  setPurchaseDate.mockResolvedValue(undefined);
  col.findOne.mockResolvedValue(doc);
  col.findOneAndUpdate.mockResolvedValue(doc);
  col.findOneAndDelete.mockResolvedValue(doc);
  col.find.mockReturnValue({ sort: () => ({ toArray: async () => [doc] }) });
});

describe('reading holdings', () => {
  it('gets one holding, scoped to the user', async () => {
    expect(await getHolding('u1', id)).toMatchObject({ id, symbol: 'TCS', quantity: 10 });
    expect(col.findOne).toHaveBeenCalledWith({ _id, userId: 'u1' });
  });

  it('answers null for another user’s holding and for an id that is not an ObjectId', async () => {
    col.findOne.mockResolvedValue(null);
    expect(await getHolding('u2', id)).toBeNull();
    col.findOne.mockClear();
    expect(await getHolding('u1', 'nope')).toBeNull();
    expect(col.findOne).not.toHaveBeenCalled();
  });

  it('lists the user’s holdings', async () => {
    expect(await listHoldings('u1')).toEqual([expect.objectContaining({ id, symbol: 'TCS' })]);
    expect(col.find).toHaveBeenCalledWith({ userId: 'u1' });
  });
});

describe('writing holdings', () => {
  it('adds with the symbol upper-cased', async () => {
    expect(await addHolding('u1', { symbol: 'infy', quantity: 2, avgPrice: 5 })).toMatchObject({ symbol: 'INFY', quantity: 2 });
    expect(col.insertOne).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', symbol: 'INFY' }));
  });

  it('says the symbol is already held when the unique index refuses a second row', async () => {
    col.insertOne.mockRejectedValueOnce(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }));
    await expect(addHolding('u1', { symbol: 'infy', quantity: 2, avgPrice: 5 })).rejects.toMatchObject({ name: 'DuplicateHoldingError', symbol: 'INFY' });
    col.insertOne.mockRejectedValueOnce(new Error('down'));
    await expect(addHolding('u1', { symbol: 'infy', quantity: 2, avgPrice: 5 })).rejects.toThrow('down');
  });

  it('updates and returns what was there before, leaving lots and the purchase date alone', async () => {
    const result = await updateHolding('u1', id, { quantity: 12, avgPrice: 110 });
    expect(result?.holding).toMatchObject({ quantity: 12, avgPrice: 110 });
    expect(result?.previous).toMatchObject({ quantity: 10, avgPrice: 100 });
    expect(saveLots).not.toHaveBeenCalled();
    expect(setPurchaseDate).not.toHaveBeenCalled();
  });

  it('answers null when there is nothing to update', async () => {
    col.findOneAndUpdate.mockResolvedValue(null);
    expect(await updateHolding('u1', id, { quantity: 1, avgPrice: 1 })).toBeNull();
    expect(await updateHolding('u1', 'nope', { quantity: 1, avgPrice: 1 })).toBeNull();
  });

  it('deletes the holding with its lots and purchase date', async () => {
    expect(await deleteHolding('u1', id)).toMatchObject({ symbol: 'TCS' });
    expect(saveLots).toHaveBeenCalledWith('u1', id, []);
    expect(setPurchaseDate).toHaveBeenCalledWith('u1', id, null);
  });

  it('still reports the delete when the clean-up fails, and logs it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    saveLots.mockRejectedValue(new Error('down'));
    setPurchaseDate.mockRejectedValue(new Error('down'));
    expect(await deleteHolding('u1', id)).toMatchObject({ symbol: 'TCS' });
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('touches nothing else when the holding is not the user’s', async () => {
    col.findOneAndDelete.mockResolvedValue(null);
    expect(await deleteHolding('u2', id)).toBeNull();
    expect(saveLots).not.toHaveBeenCalled();
    expect(setPurchaseDate).not.toHaveBeenCalled();
  });
});
