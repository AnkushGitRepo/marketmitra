'use client';

import { useState } from 'react';
import { ChartTip } from './ChartTip';
import { useMenuPlacement } from './useMenuPlacement';
import styles from './ProChart.module.css';
import { useMenu } from '@/components/common/useMenu';

export interface PickOption<T extends string> {
  value: T;
  label: string;
  /** One line under the label. */
  hint?: string;
}

interface PickMenuProps<T extends string> {
  /** Accessible name, and the tip's title. */
  label: string;
  tip: string;
  value: T;
  options: readonly PickOption<T>[];
  onChange: (value: T) => void;
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="m2.5 7.5 3 3 6-6.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A one-of-several picker in the chart toolbar, drawn like the other toolbar menus instead of the browser's native list (#268). */
export function PickMenu<T extends string>({
  label,
  tip,
  value,
  options,
  onChange,
}: PickMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const { rootRef, triggerRef, menuRef, close, onTriggerKeyDown, onMenuKeyDown } = useMenu({ open, onOpen: () => setOpen(true), onClose: () => setOpen(false) });
  useMenuPlacement(open, rootRef);

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className={styles.menuWrap}>
      <button
        ref={triggerRef}
        onKeyDown={onTriggerKeyDown}
        type="button"
        className={`${styles.pickBtn} ${open ? styles.topBtnActive : ''}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {current.label}
        <span aria-hidden="true">▾</span>
        <ChartTip label={label} hint={tip} />
      </button>
      {open && (
        <div
          ref={menuRef}
          className={`${styles.menu} ${styles.pickMenu}`}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
        >
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              className={`${styles.pickRow} ${o.value === value ? styles.pickRowOn : ''}`}
              onClick={() => {
                onChange(o.value);
                close();
              }}
            >
              <span className={styles.pickCheck}>{o.value === value && <CheckIcon />}</span>
              <span className={styles.pickText}>
                <span className={styles.pickLabel}>{o.label}</span>
                {o.hint && <span className={styles.menuHint}>{o.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
