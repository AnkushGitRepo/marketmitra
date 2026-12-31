// Filings the data service could not get text from, so the indexer does not ask for them on every run (#996). Public
// document URLs only, shared by all users.

import { getDb } from '@/lib/mongodb';

/** Asked again after this long: a refusal can be a passing fault at the host. */
export const RETRY_UNREADABLE_AFTER_DAYS = 7;

interface UnreadableFiling {
  /** The document's URL. */
  _id: string;
  failedAt: Date;
}

async function unreadableCollection() {
  return (await getDb()).collection<UnreadableFiling>('unreadableFilings');
}

export async function wasUnreadable(url: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - RETRY_UNREADABLE_AFTER_DAYS * 86_400_000);
  const col = await unreadableCollection();
  return (await col.findOne({ _id: url, failedAt: { $gt: since } }, { projection: { _id: 1 } })) !== null;
}

export async function rememberUnreadable(url: string, now: Date): Promise<void> {
  const col = await unreadableCollection();
  await col.updateOne({ _id: url }, { $set: { failedAt: now } }, { upsert: true });
}
