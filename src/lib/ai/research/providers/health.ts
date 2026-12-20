// What the chain remembers between calls: which provider is resting and until when, how many credits this month's calls have used, and how
// many provider calls a user has made today. The store is an interface so the chain tests run on the in-memory one and so a local run never
// writes counters into the shared database (the Mongo store is used only on the hosted site, see index.ts).

import type { ProviderId } from './types';

export type RestReason = 'exhausted' | 'rate_limited' | 'bad_key' | 'soft_cap';

export interface ProviderState {
  /** Epoch ms until which the provider is left alone; 0 or in the past means it can be called. */
  readonly restingUntil: number;
  readonly reason: RestReason | null;
}

export interface HealthStore {
  state(id: ProviderId): Promise<ProviderState>;
  /** Rests a provider until `until`. A longer rest already in place is kept. */
  rest(id: ProviderId, until: number, reason: RestReason): Promise<void>;
  /** Adds credits to the provider's count for the month of `now` and returns the new total. */
  addCredits(id: ProviderId, credits: number, now: number): Promise<number>;
  /** Counts one provider-backed call for the user on the day of `now` and returns the new count for that day. */
  addUserCall(userId: string, now: number): Promise<number>;
}

const pad = (n: number): string => String(n).padStart(2, '0');
export const monthKey = (now: number): string => {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
export const dayKey = (now: number): string => new Date(now).toISOString().slice(0, 10);
/** The first moment of the next calendar month (UTC). Providers reset on their own billing day, so this is only the soft counter's edge. */
/** The next 00:00 UTC. TinyFish's and LangSearch's free allowances reset then, not 24 hours after the first call. */
export const nextDayStart = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};
export const nextMonthStart = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

/** A store that lives in this process. Used by tests, by self-host and by a local run. */
export function createMemoryStore(): HealthStore {
  const resting = new Map<ProviderId, ProviderState>();
  const credits = new Map<string, number>();
  const calls = new Map<string, number>();
  return {
    async state(id) {
      return resting.get(id) ?? { restingUntil: 0, reason: null };
    },
    async rest(id, until, reason) {
      const current = resting.get(id);
      if (current && current.restingUntil >= until) return;
      resting.set(id, { restingUntil: until, reason });
    },
    async addCredits(id, amount, now) {
      const key = `${id}:${monthKey(now)}`;
      const total = (credits.get(key) ?? 0) + amount;
      credits.set(key, total);
      return total;
    },
    async addUserCall(userId, now) {
      const key = `${userId}:${dayKey(now)}`;
      const total = (calls.get(key) ?? 0) + 1;
      calls.set(key, total);
      return total;
    },
  };
}

/** One store per process for the non-hosted case, so a self-host run remembers a spent provider until it restarts. */
export const processStore: HealthStore = createMemoryStore();
