'use client';

import { useId, useRef, useState, type ReactNode, useCallback } from 'react';
import styles from './InfoPopover.module.css';
import { useDismiss } from '@/components/common/useDismiss';

/** An (i) button that opens a small panel of explanatory text. Closes on Escape or an outside click. */
export function InfoPopover({ label = 'About this page', children }: { readonly label?: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss({ open, onClose: close, rootRef: ref, triggerRef });

  return (
    <div className={styles.wrap} ref={ref}>
      <button ref={triggerRef} type="button" data-touch="halo" className={styles.button} aria-label={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">i</span>
      </button>
      {open && (
        <div id={id} role="note" className={styles.panel}>
          {children}
        </div>
      )}
    </div>
  );
}
