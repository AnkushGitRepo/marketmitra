// One "add the default alerts" request per user at a time (#1075): a double click or a second tab must not add the
// pair twice. The unique `_id` is the lock; it expires, so a request that died does not block the next one for long.

import { getDb } from '@/lib/mongodb';

const LOCK_MS = 60_000;
const DUPLICATE_KEY = 11000;

interface LockDocument {
  _id: string;
  userId: string;
  expiresAt: Date;
}

async function collection() {
  return (await getDb()).collection<LockDocument>('alertCoverLocks');
}

/** False when another request holds it. */
export async function takeCoverLock(userId: string, now: Date = new Date()): Promise<boolean> {
  const col = await collection();
  try {
    // A live lock does not match the filter, so the upsert tries to insert the same `_id` and is refused.
    await col.updateOne(
      { _id: userId, expiresAt: { $lte: now } },
      { $set: { userId, expiresAt: new Date(now.getTime() + LOCK_MS) } },
      { upsert: true }
    );
    return true;
  } catch (error) {
    if ((error as { code?: unknown }).code === DUPLICATE_KEY) return false;
    throw error;
  }
}

export async function releaseCoverLock(userId: string): Promise<void> {
  await (await collection()).deleteOne({ _id: userId });
}
