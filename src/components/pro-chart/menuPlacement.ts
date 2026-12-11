/** Keep clear of the screen and the chart edges by this much, in px. */
export const MENU_EDGE_PX = 8;

/** Gap between a button and its menu, in px (the same as `.menu`'s `top`). */
export const MENU_GAP_PX = 6;

/** A menu that does not fit is never shorter than this, so a row stays usable. */
const MIN_MENU_HEIGHT_PX = 120;

export interface MenuLeftInput {
  triggerLeft: number;
  menuWidth: number;
  boundsLeft: number;
  boundsRight: number;
  viewportWidth: number;
}

/**
 * How far to shift a left-aligned menu so it stays inside the chart and the
 * window (#262). `0` means the CSS `left: 0` is already inside both.
 */
export function menuLeftShift({
  triggerLeft,
  menuWidth,
  boundsLeft,
  boundsRight,
  viewportWidth,
}: MenuLeftInput): number {
  const minX = Math.max(0, boundsLeft) + MENU_EDGE_PX;
  const maxX = Math.min(viewportWidth, boundsRight) - MENU_EDGE_PX;
  let left = 0;
  if (triggerLeft + menuWidth > maxX) left = maxX - menuWidth - triggerLeft;
  if (triggerLeft + left < minX) left = minX - triggerLeft;
  return left;
}

/** Pixels of viewport under the trigger, after the menu gap and the screen edge. */
export function spaceBelowTrigger(triggerBottom: number, viewportHeight: number): number {
  return viewportHeight - triggerBottom - MENU_GAP_PX - MENU_EDGE_PX;
}

/**
 * Height cap for a menu that must open downward (#505). `null` leaves the CSS
 * max-height alone (280px on Indicators and Setups). This never picks an
 * upward edge, even when there is more room above the button than below it.
 */
export function downwardMaxHeight(menuHeight: number, spaceBelow: number): number | null {
  if (menuHeight <= spaceBelow) return null;
  return Math.max(MIN_MENU_HEIGHT_PX, spaceBelow);
}
