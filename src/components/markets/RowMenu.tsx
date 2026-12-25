'use client';

import { useState } from 'react';
import styles from './RowMenu.module.css';
import { useMenu } from '@/components/common/useMenu';

interface RowMenuProps {
  readonly label: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
}

/** A three-dot menu holding one destructive action. Revealed on row hover on desktop, always visible on touch. */
export function RowMenu({ label, actionLabel, onAction }: RowMenuProps) {
  const [open, setOpen] = useState(false);
  const { rootRef, triggerRef, menuRef, close, onTriggerKeyDown, onMenuKeyDown } = useMenu({ open, onOpen: () => setOpen(true), onClose: () => setOpen(false) });

  return (
    <div className={styles.wrap} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        data-touch="grow"
        onKeyDown={onTriggerKeyDown}
        className={`${styles.trigger} ${open ? styles.triggerOpen : ''}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div ref={menuRef} className={styles.menu} role="menu" aria-label={label} onKeyDown={onMenuKeyDown}>
          <button
            type="button"
            role="menuitem"
            className={styles.item}
            onClick={() => {
              close();
              onAction();
            }}
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}
