import { useEffect, useRef, type KeyboardEvent } from 'react';
import { nextIndex } from '@/lib/a11y/roving';
import { useDismiss } from './useDismiss';

const ITEMS = '[role^="menuitem"]:not(:disabled), [role="option"]:not(:disabled)';

interface MenuOptions {
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  /** Changes when items arrive after opening (a list still loading), so focus can move onto them. */
  readonly ready?: unknown;
}

/**
 * Keyboard behaviour for a menu button (or a button that opens a list of options): focus moves to the chosen or first
 * item on opening, arrows, Home and End move, Escape and Tab close it and leave focus at the button.
 */
export function useMenu<T extends HTMLElement = HTMLDivElement>({ open, onOpen, onClose, ready }: MenuOptions) {
  const rootRef = useRef<T>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fromEnd = useRef(false);

  useDismiss({ open, onClose, rootRef, triggerRef, popupRef: menuRef });

  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];

  useEffect(() => {
    if (!open) {
      fromEnd.current = false;
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body && active !== triggerRef.current) return;
    const all = [...(menuRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    const chosen = all.find((i) => i.getAttribute('aria-checked') === 'true' || i.getAttribute('aria-selected') === 'true');
    (chosen ?? all[fromEnd.current ? all.length - 1 : 0])?.focus({ preventScroll: true });
  }, [open, ready]);

  /** Closes and puts focus back on the button. Call before running the chosen action, so a dialog it opens returns there. */
  const close = () => {
    onClose();
    triggerRef.current?.focus({ preventScroll: true });
  };

  const onTriggerKeyDown = (e: KeyboardEvent) => {
    if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    fromEnd.current = e.key === 'ArrowUp';
    onOpen();
  };

  const onMenuKeyDown = (e: KeyboardEvent) => {
    // Not prevented: the browser then moves on from the button.
    if (e.key === 'Tab') return close();
    const all = items();
    const next = nextIndex(e.key, all.indexOf(document.activeElement as HTMLElement), all.length, 'vertical');
    if (next === null) return;
    e.preventDefault();
    all[next].focus();
  };

  return { rootRef, triggerRef, menuRef, close, onTriggerKeyDown, onMenuKeyDown };
}
