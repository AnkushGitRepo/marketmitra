// One document per holding, holding all of its lots, so a save replaces them in one write.

import { getDb } from '@/lib/mongodb';
import { byDate, type PurchaseLot } from './lots';

interface LotDoc {
  userId: string;
  holdingId: string;
  lots: PurchaseLot[];
  updatedAt: Date;
}

async function collection() {
  return (await getDb()).collection<LotDoc>('holdingLots');
}

/** holdingId -> that holding's lots, oldest first. */
export async function listLots(userId: string): Promise<Record<string, readonly PurchaseLot[]>> {
  const docs = await (await collection()).find({ userId }).toArray();
  return Object.fromEntries(docs.map((d) => [d.holdingId, d.lots]));
}

/** Replaces a holding's lots; an empty list removes them. */
export async function saveLots(userId: string, holdingId: string, lots: readonly PurchaseLot[]): Promise<void> {
  const col = await collection();
  if (lots.length === 0) {
    await col.deleteOne({ userId, holdingId });
    return;
  }
  await col.updateOne({ userId, holdingId }, { $set: { lots: byDate(lots), updatedAt: new Date() } }, { upsert: true });
}
