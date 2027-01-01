import type { Db } from 'mongodb';
import { GRIDFS_USER_DATA, USER_DATA, type UserDataEntry } from './userDataRegistry';

// Erasing a user's data (#535, ADR 0097). `userDataRegistry.ts` says which MongoDB collections hold per-user documents
// (every one is keyed by `userId`, ADR 0123) and the list below says which do not. A test scans the source for
// collection names and fails when a new one is in neither, so a feature cannot quietly leave personal data behind.

/** Per-user collections that no code opens any more (`retired` in the registry). Stored documents must still be erased. */
export const RETIRED_COLLECTIONS: readonly string[] = Object.entries<UserDataEntry>(USER_DATA)
  .filter(([, entry]) => entry.retired)
  .map(([name]) => name);

/** Collections whose documents belong to a user and are removed with `deleteMany({ userId })`. */
export const ERASABLE_COLLECTIONS: readonly string[] = Object.keys(USER_DATA);

/** Collections that hold no per-user documents, each with the reason it is left alone. */
export const NOT_PER_USER_COLLECTIONS: Readonly<Record<string, string>> = {
  costControls: 'One document of deployment-wide kill switches, limits and token rates.',
  systemEvents: 'Operational event log (30-day TTL); lines carry counts and source names, never user content. Operator actions also record the operator\'s user id in meta.by.',
  adminAudit: 'Operator/admin action audit log (90-day TTL, #733); records which operator ran an admin action, never end-user content.',
  systemUptimeDays: 'Public uptime history for the whole deployment, not tied to any user.',
  web_provider_state: 'Which web-search services are resting and the credits used this month, for the whole deployment (45-day TTL on the counters); holds no user id.',
  priceRefreshCursor: 'The ticker the daily price refresh stopped at, one per deployment mode; holds no user id.',
  unreadableFilings: 'URLs of public company filings the indexer could get no text from, with the date; holds no user id.',
  accountLifecycle: 'The record of a deactivation or pending deletion. It must outlive the data erase so a failed sign-in deletion can be retried; the account service removes it last.',
  erasureReceipts: 'Durable DPDP erasure receipts storing only a SHA-256 hash of the user id, erased count, sign-in flag, and completion time (1-year TTL, #1168); holds no raw user id or personal data.',
};

/** GridFS buckets whose `.files` documents carry `metadata.userId`; the bytes live in `<bucket>.chunks`. */
export const GRIDFS_BUCKETS: readonly string[] = Object.keys(GRIDFS_USER_DATA);

/** Removes one user's files from a GridFS bucket (chunks first, so a retry still finds the records). */
async function eraseGridFsBucket(db: Pick<Db, 'collection'>, bucket: string, userId: string): Promise<number> {
  const files = db.collection(`${bucket}.files`);
  const found = await files.find({ 'metadata.userId': userId }, { projection: { _id: 1 } }).toArray();
  if (found.length === 0) return 0;
  const ids = found.map((d) => d._id);
  await db.collection(`${bucket}.chunks`).deleteMany({ files_id: { $in: ids } });
  return (await files.deleteMany({ _id: { $in: ids } })).deletedCount ?? 0;
}

export interface ErasureReport {
  /** Documents removed per collection. */
  readonly collections: Readonly<Record<string, number>>;
  readonly total: number;
}

/** Some collections could not be cleared. The ones that could were; running it again finishes the rest. */
export class ErasureIncompleteError extends Error {
  constructor(readonly failed: readonly string[]) {
    super(`Could not erase: ${failed.join(', ')}`);
    this.name = 'ErasureIncompleteError';
  }
}

/**
 * Removes every document the user owns. Every collection is attempted even if one fails, and a failure is reported
 * by name so the caller can stop (not delete the sign-in) and retry. Safe to run twice.
 */
export async function eraseUserData(db: Pick<Db, 'collection'>, userId: string): Promise<ErasureReport> {
  if (typeof userId !== 'string' || userId.trim() === '') throw new Error('A user id is required to erase data.');

  const targets: Array<{ name: string; run: () => Promise<number> }> = [
    ...ERASABLE_COLLECTIONS.map((name) => ({ name, run: async () => (await db.collection(name).deleteMany({ userId })).deletedCount ?? 0 })),
    ...GRIDFS_BUCKETS.map((bucket) => ({ name: `${bucket}.files`, run: () => eraseGridFsBucket(db, bucket, userId) })),
  ];
  const results = await Promise.allSettled(targets.map(async (t) => ({ name: t.name, deleted: await t.run() })));

  const collections: Record<string, number> = {};
  const failed: string[] = [];
  results.forEach((result, i) => {
    const name = targets[i]!.name;
    if (result.status === 'fulfilled') collections[name] = result.value.deleted;
    else failed.push(name);
  });
  if (failed.length > 0) throw new ErasureIncompleteError(failed);

  return { collections, total: Object.values(collections).reduce((sum, n) => sum + n, 0) };
}
