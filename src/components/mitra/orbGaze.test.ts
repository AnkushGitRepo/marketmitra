import { describe, expect, it } from 'vitest';
import { gazeVector } from './orbGaze';

const box = { left: 100, top: 100, width: 40, height: 40 }; // centre (120, 120)

describe('gazeVector', () => {
  it('looks straight ahead when there is no pointer', () => {
    expect(gazeVector(null, box)).toEqual({ x: 0, y: 0 });
  });
  it('is zero with the pointer on the orb centre', () => {
    expect(gazeVector({ x: 120, y: 120 }, box)).toEqual({ x: 0, y: 0 });
  });
  it('scales with distance up to four diameters, in the pointer direction', () => {
    const near = gazeVector({ x: 160, y: 120 }, box); // one diameter right
    expect(near.x).toBeCloseTo(0.25, 3);
    expect(near.y).toBe(0);
    const down = gazeVector({ x: 120, y: 40 }, box); // two diameters up
    expect(down.x).toBe(0);
    expect(down.y).toBeCloseTo(-0.5, 3);
  });
  it('never exceeds length 1, however far the pointer is', () => {
    const far = gazeVector({ x: 5000, y: 5000 }, box);
    expect(Math.hypot(far.x, far.y)).toBeCloseTo(1, 3);
    expect(far.x).toBeGreaterThan(0);
    expect(far.y).toBeGreaterThan(0);
  });
  it('stays finite for a zero-size box', () => {
    const v = gazeVector({ x: 10, y: 10 }, { left: 0, top: 0, width: 0, height: 0 });
    expect(Number.isFinite(v.x) && Number.isFinite(v.y)).toBe(true);
  });
});
