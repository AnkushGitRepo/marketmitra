import { getDb } from '@/lib/mongodb';

interface BehaviourDocument {
  userId: string;
  lastDipAt: Date;
}

let indexPromise: Promise<unknown> | undefined;

async function col() {
  const c = (await getDb()).collection<BehaviourDocument>('advisor_behaviour');
  indexPromise ??= c.createIndexes([{ key: { userId: 1 }, name: 'user_id' }]).catch(() => {
    indexPromise = undefined;
  });
  await indexPromise;
  return c;
}

export async function getLastDipAt(userId: string): Promise<string | null> {
  const doc = await (await col()).findOne({ userId });
  return doc ? doc.lastDipAt.toISOString() : null;
}

export async function markDipServed(userId: string, at: Date): Promise<void> {
  await (await col()).updateOne({ userId }, { $set: { lastDipAt: at } }, { upsert: true });
}
