import { getDb } from '@/lib/mongodb';
import { RECEIPT_TTL_SECONDS, type ErasureReceipt } from './receipt';

const COLLECTION = 'erasureReceipts';

let indexesReady: Promise<void> | null = null;

function ensureIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      const col = (await getDb()).collection<ErasureReceipt>(COLLECTION);
      await col.createIndex({ completedAt: 1 }, { expireAfterSeconds: RECEIPT_TTL_SECONDS, name: 'completedAt_ttl' });
    })().catch((err: unknown) => {
      indexesReady = null;
      throw err;
    });
  }
  return indexesReady;
}

/** Records a hashed-id erasure receipt (1-year TTL, #1168). Best-effort by callers so it never blocks deletion. */
export async function recordErasureReceipt(receipt: ErasureReceipt): Promise<void> {
  await ensureIndexes();
  await (await getDb()).collection<ErasureReceipt>(COLLECTION).insertOne(receipt);
}
