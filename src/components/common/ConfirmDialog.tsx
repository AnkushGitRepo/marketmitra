'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import styles from './ConfirmDialog.module.css';

interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly busy?: boolean;
  /** Shown on the confirm button while busy, e.g. "Deleting…". */
  readonly busyLabel?: string;
  /** Holds only the confirm button back; Cancel stays usable. */
  readonly confirmDisabled?: boolean;
  /** Extra content under the message, e.g. an optional field. */
  readonly children?: ReactNode;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** A modal confirmation for destructive actions. Uses the native <dialog>, so focus is trapped and Esc cancels. */
export function ConfirmDialog({ open, title, message, confirmLabel, busy = false, busyLabel = 'Working…', confirmDisabled = false, children, onConfirm, onCancel }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className={styles.dialog} onCancel={(e) => { e.preventDefault(); onCancel(); }} aria-labelledby={titleId} aria-describedby={messageId}>
      <h2 id={titleId} className={styles.title}>
        {title}
      </h2>
      <p id={messageId} className={styles.message}>{message}</p>
      {children}
      <div className={styles.actions}>
        <button type="button" className={styles.cancel} onClick={onCancel} disabled={busy} autoFocus>
          Cancel
        </button>
        <button type="button" className={styles.danger} onClick={onConfirm} disabled={busy || confirmDisabled}>
          {busy ? busyLabel : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
