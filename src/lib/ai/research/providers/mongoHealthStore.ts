// The hosted site's shared memory for the provider chain: several serverless instances see the same rests and counters. Counters use an atomic
// $inc because parallel tool calls in one reply race. Rows expire on their own (TTL index). Used only when the site is hosted (index.ts), so a local
// run, which shares the production database, never writes here. Two collections: `web_provider_state` is deployment-wide and holds no user id;
// `web_provider_user_usage` holds one row per user and day with a `userId`, so account erasure removes it (src/lib/account/erasure.ts).

import type { Collection } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { dayKey, monthKey, type HealthStore, type ProviderState, type RestReason } from './health';
import type { ProviderId } from './types';

interface StateRow {
  _id: string;
  restingUntil?: number;
  reason?: RestReason;
  credits?: number;
  expireAt?: Date;
}
interface UserRow {
  _id: string;
  userId: string;
  day: string;
  calls?: number;
  expireAt?: Date;
}

const STATE_COLLECTION = 'web_provider_state';
const USER_USAGE_COLLECTION = 'web_provider_user_usage';
const DAY_MS = 86_400_000;
const indexed = new Set<string>();

async function table<T extends { _id: string }>(name: string): Promise<Collection<T>> {
  const col = (await getDb()).collection<T>(name);
  if (!indexed.has(name)) {
    indexed.add(name);
    // Idempotent. A failure is retried on the next call rather than remembered as done.
    col.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }).catch(() => indexed.delete(name));
  }
  return col;
}
const stateRows = (): Promise<Collection<StateRow>> => table<StateRow>(STATE_COLLECTION);
const userRows = (): Promise<Collection<UserRow>> => table<UserRow>(USER_USAGE_COLLECTION);

export function createMongoStore(): HealthStore {
  return {
    async state(id: ProviderId): Promise<ProviderState> {
      const row = await (await stateRows()).findOne({ _id: `rest:${id}` });
      return { restingUntil: row?.restingUntil ?? 0, reason: row?.reason ?? null };
    },
    async rest(id, until, reason) {
      // $max keeps a longer rest that is already there.
      await (await stateRows()).updateOne({ _id: `rest:${id}` }, { $max: { restingUntil: until }, $set: { reason } }, { upsert: true });
    },
    async addCredits(id, credits, now) {
      const row = await (await stateRows()).findOneAndUpdate(
        { _id: `credits:${id}:${monthKey(now)}` },
        { $inc: { credits }, $setOnInsert: { expireAt: new Date(now + 45 * DAY_MS) } },
        { upsert: true, returnDocument: 'after' },
      );
      return row?.credits ?? credits;
    },
    async addUserCall(userId, now) {
      const day = dayKey(now);
      const row = await (await userRows()).findOneAndUpdate(
        { _id: `${userId}:${day}` },
        { $inc: { calls: 1 }, $setOnInsert: { userId, day, expireAt: new Date(now + 3 * DAY_MS) } },
        { upsert: true, returnDocument: 'after' },
      );
      return row?.calls ?? 1;
    },
  };
}
