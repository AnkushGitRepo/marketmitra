// Daily usage counters (#577). One document per UTC day, owner and metric, updated with atomic increments.

import { MongoServerError } from 'mongodb';

export type Metric = 'aiCall' | 'email' | 'jobRun';
/** The owner of spend the deployment pays for; otherwise a user id. */
export const OPERATOR = 'operator';

export interface UsageRow {
  day: string;
  userId: string;
  metric: Metric;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export const utcDay = (now: Date = new Date()): string => now.toISOString().slice(0, 10);

// Imported on use: the module throws without MONGODB_URI, and model building must not depend on it.
const db = async () => (await import('@/lib/mongodb')).getDb();
const collection = async () => (await db()).collection<UsageRow & { _id: string }>('costDaily');
const key = (day: string, userId: string, metric: Metric) => `${day}|${userId}|${metric}`;

export async function addUsage(
  userId: string,
  metric: Metric,
  add: { calls?: number; inputTokens?: number; outputTokens?: number },
  day: string = utcDay()
): Promise<void> {
  await (await collection()).updateOne(
    { _id: key(day, userId, metric) },
    {
      $setOnInsert: { day, userId, metric },
      $inc: { calls: add.calls ?? 0, inputTokens: add.inputTokens ?? 0, outputTokens: add.outputTokens ?? 0 },
    },
    { upsert: true }
  );
}

/** Counts one call if today's total is under the limit. False means the limit is reached. */
export async function claimCall(userId: string, metric: Metric, limit: number | null, day: string = utcDay()): Promise<boolean> {
  if (limit === null) {
    await addUsage(userId, metric, { calls: 1 }, day);
    return true;
  }
  if (limit <= 0) return false;
  try {
    // At the limit the filter matches nothing and the upsert collides with the existing document.
    await (await collection()).updateOne(
      { _id: key(day, userId, metric), calls: { $lt: limit } },
      { $setOnInsert: { day, userId, metric, inputTokens: 0, outputTokens: 0 }, $inc: { calls: 1 } },
      { upsert: true }
    );
    return true;
  } catch (err) {
    if (err instanceof MongoServerError && err.code === 11000) return false;
    throw err;
  }
}

export async function listUsage(sinceDay: string, userId?: string): Promise<UsageRow[]> {
  const rows = await (await collection())
    .find({ day: { $gte: sinceDay }, ...(userId ? { userId } : {}) }, { projection: { _id: 0 } })
    .sort({ day: -1 })
    .limit(5000)
    .toArray();
  return rows.map(({ day, userId: owner, metric, calls, inputTokens, outputTokens }) => ({
    day,
    userId: owner,
    metric,
    calls: calls ?? 0,
    inputTokens: inputTokens ?? 0,
    outputTokens: outputTokens ?? 0,
  }));
}
