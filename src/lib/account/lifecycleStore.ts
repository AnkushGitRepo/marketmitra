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
  attempts?: number;
  nextAttemptAt?: Date;
  /** Set when the reminder email was sent; a cancelled and rescheduled deletion starts a new record without it. */
  reminderSentAt?: Date;
}

const toState = (doc: LifecycleDoc): AccountLifecycle => ({
  userId: doc._id,
  status: doc.status,
  requestedAt: doc.requestedAt,
  deleteAfter: doc.deleteAfter,
  ...(doc.forced ? { forced: true } : {}),
  ...(doc.attempts ? { attempts: doc.attempts } : {}),
  ...(doc.nextAttemptAt ? { nextAttemptAt: doc.nextAttemptAt } : {}),
});

const toDoc = (state: AccountLifecycle): Omit<LifecycleDoc, '_id'> => ({
  status: state.status,
  requestedAt: state.requestedAt,
  deleteAfter: state.deleteAfter,
  forced: state.forced === true,
});

const isDuplicateKey = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 11000;

let indexesReady: Promise<void> | null = null;

async function collection() {
  return (await getDb()).collection<LifecycleDoc>(COLLECTION);
}

/** Ensures the purge/reminder lookup index exists once per process; retries on the next call if creation fails. */
function ensureIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      const col = await collection();
      await col.createIndex({ status: 1, deleteAfter: 1 }, { name: 'status_deleteAfter' });
    })().catch((err: unknown) => {
      indexesReady = null;
      throw err;
    });
  }
  return indexesReady;
}

export const mongoLifecycleStore: LifecycleStore = {
  async get(userId) {
    const doc = await (await collection()).findOne({ _id: userId });
    return doc ? toState(doc) : null;
  },
  async set(state) {
    await (await collection()).replaceOne({ _id: state.userId }, toDoc(state), { upsert: true });
  },
  async replaceIfUnchanged(previous, next) {
    const col = await collection();
    if (!previous) {
      try {
        await col.insertOne({ _id: next.userId, ...toDoc(next) });
        return true;
      } catch (error) {
        if (isDuplicateKey(error)) return false;
        throw error;
      }
    }
    const res = await col.replaceOne(
      { _id: next.userId, status: previous.status, requestedAt: previous.requestedAt, forced: { $ne: true } },
      toDoc(next)
    );
    return res.matchedCount > 0;
  },
  async cancel(userId) {
    const res = await (await collection()).deleteOne({ _id: userId, forced: { $ne: true } });
    return res.deletedCount > 0;
  },
  async recordPurgeFailure(userId, failure) {
    await (await collection()).updateOne({ _id: userId }, { $set: failure });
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
  async listReminderDue(now, until, limit) {
    await ensureIndexes();
    const docs = await (await collection())
      .find({ status: 'pending_deletion', deleteAfter: { $gt: now, $lte: until }, forced: { $ne: true }, reminderSentAt: { $exists: false } })
      .sort({ deleteAfter: 1 })
      .limit(limit)
      .toArray();
    return docs.map(toState);
  },
  async claimReminder(userId, deleteAfter) {
    const res = await (await collection()).updateOne(
      { _id: userId, status: 'pending_deletion', deleteAfter, forced: { $ne: true }, reminderSentAt: { $exists: false } },
      { $set: { reminderSentAt: new Date() } }
    );
    return res.matchedCount > 0;
  },
  async releaseReminder(userId) {
    await (await collection()).updateOne({ _id: userId }, { $unset: { reminderSentAt: '' } });
  },
  async listPurgeDue(now, limit) {
    await ensureIndexes();
    // A record that has never failed has no `nextAttemptAt`, and MongoDB sorts a missing field first.
    const docs = await (await collection())
      .find({ status: 'pending_deletion', deleteAfter: { $lte: now }, $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: now } }] })
      .sort({ nextAttemptAt: 1, deleteAfter: 1 })
      .limit(limit)
      .toArray();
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
