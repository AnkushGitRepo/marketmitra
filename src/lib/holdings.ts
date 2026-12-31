import { ObjectId } from 'mongodb';
import { DuplicateHoldingError } from '@/lib/holdingErrors';
import { getDb } from '@/lib/mongodb';
import { setPurchaseDate } from '@/lib/tax/dates';
import { saveLots } from '@/lib/tax/lotStore';

export interface Holding {
  id: string;
  userId: string;
  symbol: string;
  quantity: number;
  avgPrice: number;
  createdAt: Date;
  updatedAt: Date;
}

interface HoldingDocument {
  _id: ObjectId;
  userId: string;
  symbol: string;
  quantity: number;
  avgPrice: number;
  createdAt: Date;
  updatedAt: Date;
}

function toHolding(doc: HoldingDocument): Holding {
  return {
    id: doc._id.toString(),
    userId: doc.userId,
    symbol: doc.symbol,
    quantity: doc.quantity,
    avgPrice: doc.avgPrice,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

let indexPromise: Promise<unknown> | undefined;

/** Holdings are listed oldest-first per user; non-unique index built once per process (#716). */
async function collection() {
  const db = await getDb();
  const col = db.collection<HoldingDocument>('holdings');
  indexPromise ??= col
    .createIndexes([{ key: { userId: 1, createdAt: 1 }, name: 'user_created' }])
    .catch(() => {
      indexPromise = undefined;
    });
  await indexPromise;
  return col;
}

export async function countHoldings(userId: string): Promise<number> {
  const col = await collection();
  return col.countDocuments({ userId });
}

export async function listHoldings(userId: string): Promise<Holding[]> {
  const col = await collection();
  const docs = await col.find({ userId }).sort({ createdAt: 1 }).toArray();
  return docs.map(toHolding);
}

/** Each ticker held by the users `filter` matches, once, with nothing about who holds it. */
export async function listHeldSymbols(filter: { userId?: string | { $nin: string[] } }): Promise<string[]> {
  const col = await collection();
  return col.distinct('symbol', filter);
}

/** One holding of this user's, or null when it does not exist or is someone else's. */
export async function getHolding(userId: string, id: string): Promise<Holding | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await collection();
  const doc = await col.findOne({ _id: new ObjectId(id), userId });
  return doc ? toHolding(doc) : null;
}

/** Store only: callers that change holdings go through holdingCommands.ts, which adds the side effects. */
export async function addHolding(userId: string, input: { symbol: string; quantity: number; avgPrice: number }): Promise<Holding> {
  const col = await collection();
  const now = new Date();
  const doc: HoldingDocument = {
    _id: new ObjectId(),
    userId,
    symbol: input.symbol.toUpperCase(),
    quantity: input.quantity,
    avgPrice: input.avgPrice,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await col.insertOne(doc);
  } catch (err) {
    if ((err as { code?: unknown }).code === 11000) throw new DuplicateHoldingError(doc.symbol);
    throw err;
  }
  return toHolding(doc);
}

/** The holding as it now is and as it was, or null when it is not this user's. Lots are never touched here. */
export async function updateHolding(
  userId: string,
  id: string,
  input: { quantity: number; avgPrice: number }
): Promise<{ holding: Holding; previous: Holding } | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await collection();
  const updatedAt = new Date();
  const previous = await col.findOneAndUpdate(
    { _id: new ObjectId(id), userId },
    { $set: { quantity: input.quantity, avgPrice: input.avgPrice, updatedAt } },
    { returnDocument: 'before' }
  );
  if (!previous) return null;
  return { holding: toHolding({ ...previous, quantity: input.quantity, avgPrice: input.avgPrice, updatedAt }), previous: toHolding(previous) };
}

/** Removes the holding with its lots and purchase date, and returns what was removed. */
export async function deleteHolding(userId: string, id: string): Promise<Holding | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await collection();
  const removed = await col.findOneAndDelete({ _id: new ObjectId(id), userId });
  if (!removed) return null;
  // Purchase lots and the purchase date belong to the holding (#414). A failure leaves unused rows, which nothing reads.
  await Promise.all([
    saveLots(userId, id, []).catch((err) => console.error('[holdings] could not remove lots', err)),
    setPurchaseDate(userId, id, null).catch((err) => console.error('[holdings] could not remove the purchase date', err)),
  ]);
  return toHolding(removed);
}
