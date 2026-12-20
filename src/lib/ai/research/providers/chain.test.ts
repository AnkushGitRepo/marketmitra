import { describe, expect, it } from 'vitest';
import { BAD_KEY_REST_MS, EXHAUSTED_REST_MS, RATE_LIMITED_REST_MS, runChain, type Candidate, type ChainOptions } from './chain';
import { createMemoryStore, type HealthStore } from './health';
import type { ProviderId, ProviderResult } from './types';

const T0 = Date.parse('2026-12-20T10:00:00Z');
const ok = <T,>(value: T, credits = 1): ProviderResult<T> => ({ ok: true, value, credits });
const fail = (kind: 'exhausted' | 'rate_limited' | 'bad_key' | 'transient' | 'blocked' | 'empty', retryAfterMs?: number): ProviderResult<string> => ({ ok: false, failure: retryAfterMs === undefined ? { kind } : { kind, retryAfterMs } });
const cand = (id: ProviderId, fn: () => Promise<ProviderResult<string>>): Candidate<string> & { calls: number } => {
  const c = { id, calls: 0, call: async () => { c.calls += 1; return fn(); } };
  return c;
};
function options(over: Partial<ChainOptions> & { store?: HealthStore; clock?: { t: number } } = {}): ChainOptions {
  const clock = over.clock ?? { t: T0 };
  return { store: over.store ?? createMemoryStore(), now: () => clock.t, userId: null, userDailyCap: 0, softCaps: {}, deadlineMs: 5000, perCallMs: 2000, ...over };
}
const useful = (v: string): boolean => v.length > 0;

describe('runChain', () => {
  it('returns the first provider that answers and does not call the rest', async () => {
    const a = cand('tinyfish', async () => ok('A'));
    const b = cand('tavily', async () => ok('B'));
    const r = await runChain([a, b], useful, options());
    expect(r).toMatchObject({ value: 'A', provider: 'tinyfish' });
    expect(b.calls).toBe(0);
  });

  it('moves on from a spent provider and rests it, so the next call skips it', async () => {
    const store = createMemoryStore();
    const a = cand('tinyfish', async () => fail('exhausted'));
    const b = cand('tavily', async () => ok('B'));
    const first = await runChain([a, b], useful, options({ store }));
    expect(first.provider).toBe('tavily');
    expect((await store.state('tinyfish')).restingUntil).toBe(T0 + EXHAUSTED_REST_MS);
    await runChain([a, b], useful, options({ store }));
    expect(a.calls).toBe(1); // not asked again while resting
  });

  it('asks a spent provider again once its rest is over (the probe after a reset)', async () => {
    const store = createMemoryStore();
    const clock = { t: T0 };
    let spent = true;
    const a = cand('tinyfish', async () => (spent ? fail('exhausted') : ok('A')));
    const b = cand('tavily', async () => ok('B'));
    await runChain([a, b], useful, options({ store, clock }));
    spent = false;
    clock.t = T0 + EXHAUSTED_REST_MS + 1;
    expect((await runChain([a, b], useful, options({ store, clock }))).provider).toBe('tinyfish');
  });

  it('rests a spent daily-allowance provider until 00:00 UTC, and a monthly one for 24 hours', async () => {
    const store = createMemoryStore();
    const o = options({ store, dailyReset: new Set<ProviderId>(['tinyfish']) });
    await runChain([cand('tinyfish', async () => fail('exhausted')), cand('tavily', async () => fail('exhausted'))], useful, o);
    expect((await store.state('tinyfish')).restingUntil).toBe(Date.UTC(2026, 11, 21)); // T0 is 2026-12-20 10:00 UTC
    expect((await store.state('tavily')).restingUntil).toBe(T0 + EXHAUSTED_REST_MS);
  });
  it('still honours a Retry-After from a daily-allowance provider', async () => {
    const store = createMemoryStore();
    await runChain([cand('tinyfish', async () => fail('exhausted', 3_600_000))], useful, options({ store, dailyReset: new Set<ProviderId>(['tinyfish']) }));
    expect((await store.state('tinyfish')).restingUntil).toBe(T0 + 3_600_000);
  });
  it('uses the provider’s Retry-After for the rest, and a short default for a rate limit', async () => {
    const store = createMemoryStore();
    await runChain([cand('firecrawl', async () => fail('rate_limited', 12_000))], useful, options({ store }));
    expect((await store.state('firecrawl')).restingUntil).toBe(T0 + 12_000);
    await runChain([cand('tavily', async () => fail('rate_limited'))], useful, options({ store }));
    expect((await store.state('tavily')).restingUntil).toBe(T0 + RATE_LIMITED_REST_MS);
  });

  it('rests a refused key for hours', async () => {
    const store = createMemoryStore();
    await runChain([cand('tavily', async () => fail('bad_key'))], useful, options({ store }));
    expect((await store.state('tavily')).restingUntil).toBe(T0 + BAD_KEY_REST_MS);
  });

  it.each(['transient', 'blocked', 'empty'] as const)('only moves this call on after %s and remembers nothing', async (kind) => {
    const store = createMemoryStore();
    const a = cand('tinyfish', async () => fail(kind));
    const b = cand('tavily', async () => ok('B'));
    expect((await runChain([a, b], useful, options({ store }))).provider).toBe('tavily');
    expect((await store.state('tinyfish')).restingUntil).toBe(0);
  });

  it('treats a good answer with nothing useful as a failure and counts its credits', async () => {
    const store = createMemoryStore();
    const a = cand('tavily', async () => ok('', 1));
    const b = cand('firecrawl', async () => ok('B', 2));
    const r = await runChain([a, b], useful, options({ store }));
    expect(r.provider).toBe('firecrawl');
    expect(r.attempts.map((x) => x.outcome)).toEqual(['empty', 'ok']);
    expect(await store.addCredits('tavily', 0, T0)).toBe(1);
  });

  it('turns a thrown error into a transient failure', async () => {
    const a = cand('tinyfish', async () => { throw new Error('boom'); });
    const b = cand('tavily', async () => ok('B'));
    expect((await runChain([a, b], useful, options())).provider).toBe('tavily');
  });

  it('returns nothing, with every attempt listed, when all providers fail', async () => {
    const r = await runChain([cand('tinyfish', async () => fail('exhausted')), cand('tavily', async () => fail('transient'))], useful, options());
    expect(r.value).toBeNull();
    expect(r.attempts.map((x) => x.outcome)).toEqual(['exhausted', 'transient']);
  });

  it('skips resting providers and makes no call when all are resting', async () => {
    const store = createMemoryStore();
    await store.rest('tinyfish', T0 + 1000, 'exhausted');
    const a = cand('tinyfish', async () => ok('A'));
    const r = await runChain([a], useful, options({ store }));
    expect(a.calls).toBe(0);
    expect(r.attempts).toEqual([{ provider: 'tinyfish', outcome: 'resting' }]);
  });

  it('gives a user past their daily cap no provider, but only counts calls that could reach one', async () => {
    const store = createMemoryStore();
    const a = cand('tinyfish', async () => ok('A'));
    const o = options({ store, userId: 'u1', userDailyCap: 2 });
    expect((await runChain([a], useful, o)).provider).toBe('tinyfish');
    expect((await runChain([a], useful, o)).provider).toBe('tinyfish');
    const third = await runChain([a], useful, o);
    expect(third.value).toBeNull();
    expect(third.attempts).toEqual([{ provider: null, outcome: 'user_cap' }]);
    expect(a.calls).toBe(2);
    // a different user is not affected
    expect((await runChain([a], useful, { ...o, userId: 'u2' })).provider).toBe('tinyfish');
  });

  it('does not count a user call when every provider is resting', async () => {
    const store = createMemoryStore();
    await store.rest('tinyfish', T0 + 1000, 'exhausted');
    const o = options({ store, userId: 'u1', userDailyCap: 5 });
    await runChain([cand('tinyfish', async () => ok('A'))], useful, o);
    expect(await store.addUserCall('u1', T0)).toBe(1); // the chain above did not count one
  });

  it('rests a provider just before its monthly limit (the soft cap) and keeps using the answer it just got', async () => {
    const store = createMemoryStore();
    const a = cand('tavily', async () => ok('A', 1));
    const o = options({ store, softCaps: { tavily: 2 } });
    expect((await runChain([a], useful, o)).provider).toBe('tavily');
    expect((await store.state('tavily')).restingUntil).toBe(0);
    expect((await runChain([a], useful, o)).provider).toBe('tavily');
    const state = await store.state('tavily');
    expect(state.reason).toBe('soft_cap');
    expect(state.restingUntil).toBe(Date.UTC(2027, 0, 1));
  });

  it('stops at the deadline instead of trying every provider', async () => {
    // Each provider waits until its signal fires, as a real request does.
    const hang = (id: ProviderId) => {
      const c = { id, calls: 0, call: (signal: AbortSignal) => new Promise<ProviderResult<string>>((resolve) => {
        c.calls += 1;
        signal.addEventListener('abort', () => resolve(fail('transient')));
      }) };
      return c;
    };
    const [a, b, c] = [hang('tinyfish'), hang('tavily'), hang('firecrawl')];
    const r = await runChain([a, b, c], useful, options({ deadlineMs: 60, perCallMs: 40 }));
    expect(r.value).toBeNull();
    expect(a.calls).toBe(1);
    expect(b.calls).toBe(1);
    expect(c.calls).toBe(0); // the deadline passed while the second one was still being waited on
    expect(r.attempts.at(-1)).toEqual({ provider: null, outcome: 'deadline' });
  });

  it('tells onEvent when the soft cap rests a provider, without counting it as a failed attempt', async () => {
    const events: unknown[] = [];
    const r = await runChain([cand('tavily', async () => ok('A', 2))], useful, options({ softCaps: { tavily: 2 }, onEvent: (e) => events.push(e) }));
    expect(r.attempts).toEqual([{ provider: 'tavily', outcome: 'ok' }]);
    expect(events).toEqual([{ provider: 'tavily', outcome: 'soft_cap' }]);
  });

  it('reports every non-ok outcome to onEvent without any query or address', async () => {
    const events: unknown[] = [];
    await runChain([cand('tinyfish', async () => fail('exhausted')), cand('tavily', async () => ok('B'))], useful, options({ onEvent: (e) => events.push(e) }));
    expect(events).toEqual([{ provider: 'tinyfish', outcome: 'exhausted' }]);
  });
});
