import { describe, expect, it } from 'vitest';
import { createModelAvailability, MODEL_UNAVAILABLE_TTL_MS } from './modelAvailability';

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
