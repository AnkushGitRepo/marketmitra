import { describe, expect, it } from 'vitest';
import { downwardMaxHeight, menuLeftShift, spaceBelowTrigger } from './menuPlacement';

describe('downwardMaxHeight', () => {
  it('leaves the CSS height alone when the menu fits under the button', () => {
    expect(downwardMaxHeight(280, 420)).toBeNull();
  });

  it('stays downward when more room is above the button than below it', () => {
    // Unscrolled stock page: the header is the room above, the chart is below.
    const cap = downwardMaxHeight(560, 240);
    expect(cap).toBe(240);
    expect(cap).toBeGreaterThan(0);
  });

  it('never shrinks a menu below one usable row', () => {
    expect(downwardMaxHeight(400, 40)).toBe(120);
  });
});

describe('spaceBelowTrigger', () => {
  it('subtracts the menu gap and the screen edge', () => {
    expect(spaceBelowTrigger(180, 900)).toBe(900 - 180 - 6 - 8);
  });
});

describe('menuLeftShift', () => {
  it('does not move a menu that already fits', () => {
    expect(
      menuLeftShift({
        triggerLeft: 40,
        menuWidth: 300,
        boundsLeft: 16,
        boundsRight: 800,
        viewportWidth: 1280,
      }),
    ).toBe(0);
  });

  it('pulls a menu back inside the chart when it would run off the right edge', () => {
    const left = menuLeftShift({
      triggerLeft: 700,
      menuWidth: 300,
      boundsLeft: 16,
      boundsRight: 900,
      viewportWidth: 1280,
    });
    expect(left).toBeLessThan(0);
    expect(700 + left + 300).toBeLessThanOrEqual(900 - 8);
  });
});
