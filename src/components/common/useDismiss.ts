import { useEffect, type RefObject } from 'react';

interface DismissOptions {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Presses inside this element (or `popupRef`) keep it open. */
  readonly rootRef: RefObject<HTMLElement | null>;
  /** Gets focus back on Escape. */
  readonly triggerRef: RefObject<HTMLElement | null>;
  /** For a popup portalled outside `rootRef`. */
  readonly popupRef?: RefObject<HTMLElement | null>;
}

/** Closes a popup on an outside press or Escape. Escape returns focus to the trigger unless the user has moved elsewhere. */
export function useDismiss({ open, onClose, rootRef, triggerRef, popupRef }: DismissOptions): void {
  useEffect(() => {
    if (!open) return;
    const inside = (node: Node) => Boolean(rootRef.current?.contains(node) || popupRef?.current?.contains(node));
    const onPointer = (e: PointerEvent) => {
      if (!inside(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const active = document.activeElement;
      onClose();
      if (!active || active === document.body || inside(active)) triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, rootRef, triggerRef, popupRef]);
}
