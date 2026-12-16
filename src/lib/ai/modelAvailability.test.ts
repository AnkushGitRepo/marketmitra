import { describe, expect, it } from 'vitest';
import { createModelAvailability, createSharedModelAvailability, MODEL_UNAVAILABLE_TTL_MS } from './modelAvailability';

const a = { keyId: 'k1', provider: 'gemini', model: 'gemini-4-argon' } as const;
const b = { keyId: 'k1', provider: 'gemini', model: 'gemini-3.8-flash' } as const;

function setup(start = 1_000_000) {
  let now = start;
  const availability = createModelAvailability(() => now);
  return { availability, advance: (ms: number) => (now += ms) };
}

describe('createModelAvailability', () => {
  it('knows nothing until a model is marked unavailable', () => {
    const { availability } = setup();
    expect(availability.filter([a, b])).toEqual([a, b]);
  });

  it('drops a model marked unavailable and keeps the order of the rest', () => {
    const { availability } = setup();
    availability.markUnavailable(a);
    expect(availability.filter([a, b])).toEqual([b]);
  });

  it('forgets the model after the window so it is tried again', () => {
    const { availability, advance } = setup();
    availability.markUnavailable(a);
    advance(MODEL_UNAVAILABLE_TTL_MS - 1);
    expect(availability.filter([a, b])).toEqual([b]);
    advance(2);
    expect(availability.filter([a, b])).toEqual([a, b]);
  });

  it('never returns an empty list: when every candidate is unavailable it keeps them all', () => {
    const { availability } = setup();
    availability.markUnavailable(a);
    availability.markUnavailable(b);
    expect(availability.filter([a, b])).toEqual([a, b]);
  });

  it('is scoped to the key: the same model on another key is still tried', () => {
    const { availability } = setup();
    availability.markUnavailable(a);
    const otherKey = { ...a, keyId: 'k2' };
    expect(availability.filter([a, otherKey])).toEqual([otherKey]);
  });

  it('treats a key-less (deployment env key) candidate as its own scope', () => {
    const { availability } = setup();
    const env = { keyId: null, provider: 'gemini', model: 'gemini-4-argon' } as const;
    availability.markUnavailable(env);
    expect(availability.filter([env, b])).toEqual([b]);
    expect(availability.filter([a, b])).toEqual([a, b]);
  });

  it('does not mutate the list it is given', () => {
    const { availability } = setup();
    availability.markUnavailable(a);
    const input = [a, b] as const;
    availability.filter(input);
    expect(input).toEqual([a, b]);
  });

  it('bounds its memory: old entries are pruned as new ones arrive', () => {
    const { availability, advance } = setup();
    for (let i = 0; i < 300; i++) availability.markUnavailable({ keyId: `k${i}`, provider: 'gemini', model: 'm' });
    advance(MODEL_UNAVAILABLE_TTL_MS + 1);
    availability.markUnavailable(a);
    expect(availability.size()).toBe(1);
  });
});

describe('createSharedModelAvailability (one memory across server instances)', () => {
  class FakeRedis {
    readonly data = new Map<string, { value: string; ex: number }>();
    mgetCalls: string[][] = [];
    fail = false;
    async set(key: string, value: string, opts: { ex: number }) {
      if (this.fail) throw new Error('redis down');
      this.data.set(key, { value, ex: opts.ex });
    }
    async mget(...keys: string[]) {
      if (this.fail) throw new Error('redis down');
      this.mgetCalls.push(keys);
      return keys.map((k) => this.data.get(k)?.value ?? null);
    }
  }

  it('lets a second instance see what the first learned (the production failure in #526)', async () => {
    const redis = new FakeRedis();
    const instanceA = createSharedModelAvailability(redis);
    const instanceB = createSharedModelAvailability(redis); // a different process: its own empty local memory
    await instanceA.markUnavailable(a);
    expect(await instanceB.filter([a, b])).toEqual([b]);
  });

  it('writes with the same 30 minute window and a namespaced key', async () => {
    const redis = new FakeRedis();
    await createSharedModelAvailability(redis).markUnavailable(a);
    const [[key, entry]] = [...redis.data.entries()];
    expect(key).toBe('mm:model-unavailable:k1:gemini:gemini-4-argon');
    expect(entry.ex).toBe(MODEL_UNAVAILABLE_TTL_MS / 1000);
  });

  it('asks the store once per turn, for all candidates together, and not at all for a single candidate', async () => {
    const redis = new FakeRedis();
    const shared = createSharedModelAvailability(redis);
    await shared.filter([a, b]);
    expect(redis.mgetCalls).toEqual([['mm:model-unavailable:k1:gemini:gemini-4-argon', 'mm:model-unavailable:k1:gemini:gemini-3.8-flash']]);
    await shared.filter([a]);
    expect(redis.mgetCalls).toHaveLength(1);
  });

  it('never throws when the store is down: it falls back to what this instance knows', async () => {
    const redis = new FakeRedis();
    const shared = createSharedModelAvailability(redis);
    redis.fail = true;
    await expect(shared.markUnavailable(a)).resolves.toBeUndefined();
    expect(await shared.filter([a, b])).toEqual([b]); // learned locally even though the write failed
    expect(await createSharedModelAvailability(redis).filter([a, b])).toEqual([a, b]); // nothing shared while it is down
  });

  it('works with no store at all (self-host, no Redis)', async () => {
    const shared = createSharedModelAvailability(null);
    await shared.markUnavailable(a);
    expect(await shared.filter([a, b])).toEqual([b]);
  });

  it('still never returns an empty list', async () => {
    const redis = new FakeRedis();
    const shared = createSharedModelAvailability(redis);
    await shared.markUnavailable(a);
    await shared.markUnavailable(b);
    expect(await shared.filter([a, b])).toEqual([a, b]);
  });
});
