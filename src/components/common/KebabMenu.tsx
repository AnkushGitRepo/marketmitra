'use client';

import { useState } from 'react';
import styles from './KebabMenu.module.css';
import { useMenu } from './useMenu';

export interface KebabItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly danger?: boolean;
  readonly disabled?: boolean;
}

/** A three-dot menu of a few actions, with the keyboard behaviour of `useMenu`. */
export function KebabMenu({ label, items, disabled = false }: { readonly label: string; readonly items: readonly KebabItem[]; readonly disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { rootRef, triggerRef, menuRef, close, onTriggerKeyDown, onMenuKeyDown } = useMenu({ open, onOpen: () => setOpen(true), onClose: () => setOpen(false) });

  return (
    <div className={styles.wrap} ref={rootRef}>
      <button ref={triggerRef} type="button" data-touch="grow" onKeyDown={onTriggerKeyDown} className={styles.trigger} aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div ref={menuRef} className={styles.menu} role="menu" aria-label={label} onKeyDown={onMenuKeyDown}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={`${styles.item} ${item.danger ? styles.danger : ''}`}
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
