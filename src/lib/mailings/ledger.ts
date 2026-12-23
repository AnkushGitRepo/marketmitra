import { getDb } from '@/lib/mongodb';
import type { MailingCategory } from './categories';

// Who has been mailed what. A unique (user, category, key) is what makes a claim atomic across instances and a re-run harmless:
// the key is the day for a digest, the week for the summary, the version for "what's new" (ADR 0115).

interface LedgerRecord {
  readonly userId: string;
  readonly category: MailingCategory;
  readonly key: string;
  readonly claimedAt: Date;
}

const DUPLICATE_KEY = 11000;

async function collection() {
  const col = (await getDb()).collection<LedgerRecord>('mailingLog');
  await col.createIndex({ userId: 1, category: 1, key: 1 }, { unique: true }).catch(() => undefined);
  return col;
}

/** True when this call reserved the slot, false when someone already had. */
export async function claimMailing(userId: string, category: MailingCategory, key: string): Promise<boolean> {
  try {
    await (await collection()).insertOne({ userId, category, key, claimedAt: new Date() });
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === DUPLICATE_KEY) return false;
    throw e;
  }
}

export async function releaseMailing(userId: string, category: MailingCategory, key: string): Promise<void> {
  await (await collection()).deleteOne({ userId, category, key });
}
