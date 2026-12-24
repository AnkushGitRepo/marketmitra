import { getDb } from '@/lib/mongodb';
import { excludePausedFilter, type AccountLifecycle } from './lifecycle';
import type { LifecycleStore } from './service';

// The only per-user collection the erasure does NOT sweep: it is the record of a pending deletion, so it must outlive
// the data erase (a failed sign-in deletion has to be retried) and is removed last by the service (ADR 0097).

const COLLECTION = 'accountLifecycle';

/** `_id` is the user id, so there is one record per user by construction. */
interface LifecycleDoc {
  _id: string;
  status: AccountLifecycle['status'];
  requestedAt: Date;
  deleteAfter: Date | null;
  forced?: boolean;
}

const toState = (doc: LifecycleDoc): AccountLifecycle => ({
  userId: doc._id,
  status: doc.status,
  requestedAt: doc.requestedAt,
  deleteAfter: doc.deleteAfter,
  ...(doc.forced ? { forced: true } : {}),
});

async function collection() {
  return (await getDb()).collection<LifecycleDoc>(COLLECTION);
}

export const mongoLifecycleStore: LifecycleStore = {
  async get(userId) {
    const doc = await (await collection()).findOne({ _id: userId });
    return doc ? toState(doc) : null;
  },
  async set(state) {
    await (await collection()).replaceOne(
      { _id: state.userId },
      { status: state.status, requestedAt: state.requestedAt, deleteAfter: state.deleteAfter, forced: state.forced === true },
      { upsert: true }
    );
  },
  async clear(userId) {
    await (await collection()).deleteOne({ _id: userId });
  },
  async claimForPurge(userId, now) {
    const res = await (await collection()).updateOne(
      { _id: userId, status: 'pending_deletion', deleteAfter: { $lte: now } },
      { $set: { forced: true } }
    );
    return res.matchedCount > 0;
  },
  async listPurgeDue(now, limit) {
    const docs = await (await collection()).find({ status: 'pending_deletion', deleteAfter: { $lte: now } }).limit(limit).toArray();
    return docs.map(toState);
  },
};

/** Whether a user is deactivated or has a deletion pending. Background work and tokens stop for them. */
export async function isUserPaused(userId: string): Promise<boolean> {
  return (await (await collection()).countDocuments({ _id: userId }, { limit: 1 })) > 0;
}

/** Every paused user id: the small list background jobs leave out. */
export async function listPausedUserIds(): Promise<string[]> {
  const docs = await (await collection()).find({}, { projection: { _id: 1 } }).toArray();
  return docs.map((d) => d._id);
}

export async function getLifecycle(userId: string): Promise<AccountLifecycle | null> {
  return mongoLifecycleStore.get(userId);
}

/** What a background job adds to its query to skip deactivated and pending-deletion users. */
export async function pausedUsersExcluded(): Promise<{ userId?: { $nin: string[] } }> {
  return excludePausedFilter(await listPausedUserIds());
}
