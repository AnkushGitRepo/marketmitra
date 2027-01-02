import { describe, expect, it } from 'vitest';
import { squarify } from './treemap';

const box = { x: 0, y: 0, width: 100, height: 60 };

describe('squarify', () => {
  it('gives each item an area in proportion to its value, inside the box', () => {
    const rects = squarify([{ item: 'a', value: 3 }, { item: 'b', value: 2 }, { item: 'c', value: 1 }], box);
    expect(rects.map((r) => r.item)).toEqual(['a', 'b', 'c']);
    expect(rects.map((r) => Math.round(r.width * r.height))).toEqual([3000, 2000, 1000]);
    for (const r of rects) {
      expect(r.x + r.width).toBeLessThanOrEqual(100.001);
      expect(r.y + r.height).toBeLessThanOrEqual(60.001);
    }
  });

  it('orders by size and drops items with no size', () => {
    const rects = squarify([{ item: 'small', value: 1 }, { item: 'none', value: 0 }, { item: 'big', value: 5 }], box);
    expect(rects.map((r) => r.item)).toEqual(['big', 'small']);
  });

  it('returns nothing for nothing', () => {
    expect(squarify([], box)).toEqual([]);
  });
});
