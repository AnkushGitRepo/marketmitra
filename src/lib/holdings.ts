import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { setPurchaseDate } from '@/lib/tax/dates';
import { saveLots } from '@/lib/tax/lotStore';
import { recordHoldingEvent } from '@/lib/tradeJournal/record';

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

/** One holding of this user's, or null when it does not exist or is someone else's. */
export async function getHolding(userId: string, id: string): Promise<Holding | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await collection();
  const doc = await col.findOne({ _id: new ObjectId(id), userId });
  return doc ? toHolding(doc) : null;
}

export async function addHolding(
  userId: string,
  input: { symbol: string; quantity: number; avgPrice: number },
  options: {
    reason?: string | null;
    /** Runs (and is awaited) before the journal snapshot, so the snapshot sees what it creates, e.g. the default guardrail alerts. Must not throw. */
    beforeSnapshot?: (symbol: string) => Promise<unknown>;
  } = {}
): Promise<Holding> {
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
  await col.insertOne(doc);
  const holding = toHolding(doc);
  // Trade journal (#412): fire-and-forget, the holding is already saved.
  void (options.beforeSnapshot?.(holding.symbol) ?? Promise.resolve()).then(() =>
    recordHoldingEvent(userId, holding.symbol, null, { quantity: holding.quantity, avgPrice: holding.avgPrice }, options.reason)
  );
  return holding;
}

export async function updateHolding(
  userId: string,
  id: string,
  input: { quantity: number; avgPrice: number },
  options: { reason?: string | null; salePrice?: number | null } = {}
): Promise<Holding | null> {
  if (!ObjectId.isValid(id)) return null;
  const col = await collection();
  const previous = await col.findOneAndUpdate(
    { _id: new ObjectId(id), userId },
    { $set: { quantity: input.quantity, avgPrice: input.avgPrice, updatedAt: new Date() } },
    { returnDocument: 'before' }
  );
  if (!previous) return null;
  const holding = toHolding({ ...previous, quantity: input.quantity, avgPrice: input.avgPrice, updatedAt: new Date() });
  void recordHoldingEvent(
    userId,
    holding.symbol,
    { quantity: previous.quantity, avgPrice: previous.avgPrice },
    { quantity: holding.quantity, avgPrice: holding.avgPrice },
    options.reason,
    options.salePrice
  );
  return holding;
}

export async function deleteHolding(
  userId: string,
  id: string,
  options: { reason?: string | null; salePrice?: number | null } = {}
): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const col = await collection();
  const removed = await col.findOneAndDelete({ _id: new ObjectId(id), userId });
  if (!removed) return false;
  // Purchase lots and the purchase date belong to the holding (#414). A failure leaves unused rows, which nothing reads.
  await Promise.all([
    saveLots(userId, id, []).catch((err) => console.error('[holdings] could not remove lots', err)),
    setPurchaseDate(userId, id, null).catch((err) => console.error('[holdings] could not remove the purchase date', err)),
  ]);
  void recordHoldingEvent(userId, removed.symbol, { quantity: removed.quantity, avgPrice: removed.avgPrice }, null, options.reason, options.salePrice);
  return true;
}
