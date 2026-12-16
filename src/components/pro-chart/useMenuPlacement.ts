'use client';

import { useLayoutEffect, type RefObject } from 'react';
import { downwardMaxHeight, menuLeftShift, spaceBelowTrigger } from './menuPlacement';

function placeMenu(root: HTMLElement): void {
  const menu = root.querySelector<HTMLElement>('[role="menu"]');
  if (!menu) return;
  // Clear a previous pass so CSS (`top: calc(100% + 6px); left: 0`) is the anchor.
  menu.style.left = '';
  menu.style.top = '';
  menu.style.bottom = '';
  menu.style.maxHeight = '';
  const wrap = root.getBoundingClientRect();
  const own = menu.getBoundingClientRect();

  const box = root.closest('[data-menu-bounds]')?.getBoundingClientRect();
  const left = menuLeftShift({
    triggerLeft: wrap.left,
    menuWidth: own.width,
    boundsLeft: box?.left ?? 0,
    boundsRight: box?.right ?? window.innerWidth,
    viewportWidth: window.innerWidth,
  });
  if (left !== 0) menu.style.left = `${left}px`;

  // Always open downward (#505). Do not flip above the button when the page
  // is unscrolled — that room is the stock header. Shorten only if the menu
  // is taller than the viewport under the button; CSS caps Indicators and
  // Setups at 280px so they fit the chart before any scroll.
  const cap = downwardMaxHeight(own.height, spaceBelowTrigger(wrap.bottom, window.innerHeight));
  if (cap !== null) menu.style.maxHeight = `${cap}px`;
}

/**
 * Keeps a toolbar dropdown inside the chart (#262, #505). The menu opens under
 * its button, left-aligned. Sideways it is moved just far enough to sit inside
 * the chart workspace and the window. Vertically it always opens downward and
 * is shortened (it scrolls inside) only when it would run past the bottom of
 * the window. Done on the DOM before paint, so it never flashes in the wrong
 * place, and again when the window is resized. The workspace marks itself with
 * `data-menu-bounds`.
 */
export function useMenuPlacement(open: boolean, rootRef: RefObject<HTMLElement | null>): void {
  // After every render while open: choosing a run, applying a setup or turning Auto-Chart on changes the widths of the buttons
  // beside this one, which moves the menu's anchor.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (open && root) placeMenu(root);
  });

  // And when the window or the chart workspace changes size without this component rendering.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!open || !root) return;
    const place = () => placeMenu(root);
    window.addEventListener('resize', place);
    const bounds = root.closest('[data-menu-bounds]');
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (bounds) observer?.observe(bounds);
    return () => {
      window.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [open, rootRef]);
}
