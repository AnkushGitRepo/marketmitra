import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import type { Notification, NotificationPayload } from './types';

interface NotificationDocument {
  _id: ObjectId;
  userId: string;
  kind: Notification['kind'];
  title: string;
  body: string;
  href: string | null;
  meta: Record<string, unknown>;
  read: boolean;
  createdAt: Date;
}

function toNotification(doc: NotificationDocument): Notification {
  return {
    id: doc._id.toString(),
    userId: doc.userId,
    kind: doc.kind,
    title: doc.title,
    body: doc.body,
    href: doc.href,
    meta: doc.meta,
    read: doc.read,
    createdAt: doc.createdAt,
  };
}

let indexPromise: Promise<unknown> | undefined;

export const NOTIFICATION_TTL_SECONDS = 90 * 24 * 60 * 60;

/** The bell polls the newest rows and the unread count for one user, so both need a user-first index. Non-unique, built once per process. Old notifications expire after 90 days. */
async function collection() {
  const db = await getDb();
  const col = db.collection<NotificationDocument>('notifications');
  indexPromise ??= col
    .createIndexes([
      { key: { userId: 1, createdAt: -1 }, name: 'user_created' },
      { key: { userId: 1, read: 1 }, name: 'user_read' },
      { key: { createdAt: 1 }, name: 'created_ttl', expireAfterSeconds: NOTIFICATION_TTL_SECONDS },
    ])
    .catch(() => {
      indexPromise = undefined;
    });
  await indexPromise;
  return col;
}

/** Writes the in-app record. Always called by `deliverNotification` — the
 * in-app centre is the delivery baseline that works in every mode. */
export async function insertNotification(
  userId: string,
  payload: NotificationPayload
): Promise<Notification> {
  const col = await collection();
  const doc: NotificationDocument = {
    _id: new ObjectId(),
    userId,
    kind: payload.kind,
    title: payload.title,
    body: payload.body,
    href: payload.href ?? null,
    meta: payload.meta ?? {},
    read: false,
    createdAt: new Date(),
  };
  await col.insertOne(doc);
  return toNotification(doc);
}

export async function countUnreadNotifications(userId: string): Promise<number> {
  const col = await collection();
  return col.countDocuments({ userId, read: false });
}

export async function listNotifications(
  userId: string,
  limit = 50
): Promise<{ items: Notification[]; unread: number }> {
  const col = await collection();
  const [docs, unread] = await Promise.all([
    col
      .find({ userId }, { projection: { 'meta.email': 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray(),
    col.countDocuments({ userId, read: false }),
  ]);
  return { items: docs.map(toNotification), unread };
}

/** Triggered alerts since a date, newest first. Asked of the database directly, so a run of other notifications cannot push them out of a "newest N" window. */
export async function listRecentAlerts(userId: string, since: Date, limit = 10): Promise<Notification[]> {
  const col = await collection();
  const docs = await col
    .find({ userId, kind: 'alert', createdAt: { $gte: since } }, { projection: { 'meta.email': 0 } })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
  return docs.map(toNotification);
}

/** Mark one notification read, or (id omitted) all of the user's. */
export async function markRead(userId: string, id?: string): Promise<number> {
  const col = await collection();
  if (id === undefined) {
    const result = await col.updateMany({ userId, read: false }, { $set: { read: true } });
    return result.modifiedCount;
  }
  if (!ObjectId.isValid(id)) return 0;
  const result = await col.updateOne({ _id: new ObjectId(id), userId }, { $set: { read: true } });
  return result.modifiedCount;
}
