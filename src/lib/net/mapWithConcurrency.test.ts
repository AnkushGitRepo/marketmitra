import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from './mapWithConcurrency';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('mapWithConcurrency', () => {
  it('keeps the order of the input and never runs more than the limit at once', async () => {
    let running = 0;
    let peak = 0;
    const out = await mapWithConcurrency([5, 1, 3, 1, 2], 2, async (ms, i) => {
      peak = Math.max(peak, ++running);
      await tick(ms);
      running--;
      return `${i}:${ms}`;
    });
    expect(out).toEqual(['0:5', '1:1', '2:3', '3:1', '4:2']);
    expect(peak).toBe(2);
  });

  it('answers an empty list without calling anything', async () => {
    expect(await mapWithConcurrency([], 3, async () => { throw new Error('no'); })).toEqual([]);
  });

  it('rejects when a call rejects, like Promise.all', async () => {
    await expect(mapWithConcurrency([1, 2], 1, async (n) => { if (n === 2) throw new Error('boom'); return n; })).rejects.toThrow('boom');
  });
});
