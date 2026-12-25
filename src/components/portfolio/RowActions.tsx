'use client';

import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './RowActions.module.css';
import { useMenu } from '@/components/common/useMenu';

interface RowActionsProps {
  /** Names the row for screen readers ("Actions for TCS"). */
  readonly label: string;
  readonly busy?: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}

const MENU_WIDTH = 168;

/** One "⋯" button per holdings row that opens Edit position / Remove holding, instead of two text links in a narrow column. */
export function RowActions({ label, busy = false, onEdit, onRemove }: RowActionsProps) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const menuId = useId();
  const open = pos !== null;
  const { rootRef, triggerRef, menuRef, close, onTriggerKeyDown, onMenuKeyDown } = useMenu({ open, onOpen: () => place(), onClose: () => setPos(null) });

  const place = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 6, left: Math.max(8, rect.right - MENU_WIDTH) });
  };

  // The menu is fixed to the viewport (the table scrolls and would clip it), so it must not drift when the page moves.
  useEffect(() => {
    if (!open) return;
    const drop = () => setPos(null);
    window.addEventListener('scroll', drop, true);
    window.addEventListener('resize', drop);
    return () => {
      window.removeEventListener('scroll', drop, true);
      window.removeEventListener('resize', drop);
    };
  }, [open]);

  const toggle = () => (open ? setPos(null) : place());

  const pick = (action: () => void) => {
    close();
    action();
  };

  return (
    <div className={styles.root} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        data-touch="grow"
        onKeyDown={onTriggerKeyDown}
        className={styles.trigger}
        aria-label={`Actions for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={busy}
        onClick={toggle}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="13" cy="8" r="1.4" />
        </svg>
      </button>
      {open
        ? // Portalled: the table's scroll box and cards would otherwise trap `position: fixed` and hide the menu.
          createPortal(
            <div ref={menuRef} onKeyDown={onMenuKeyDown} id={menuId} role="menu" aria-label={`Actions for ${label}`} className={styles.menu} style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}>
              <button type="button" role="menuitem" className={styles.item} onClick={() => pick(onEdit)}>Edit position</button>
              <button type="button" role="menuitem" className={`${styles.item} ${styles.danger}`} onClick={() => pick(onRemove)}>Remove holding</button>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
