'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { CHORD_LEADER, DEFAULT_BINDINGS, type ResolvedShortcut, type ShortcutGroup } from '@/lib/shortcuts/shortcuts';
import styles from './ShortcutsDialog.module.css';

interface ShortcutsDialogProps {
  readonly open: boolean;
  readonly isMac: boolean;
  /** The shortcuts in force, so the list shows the keys the user actually has. */
  readonly shortcuts?: readonly ResolvedShortcut[];
  readonly onClose: () => void;
}

interface Row {
  readonly keys: readonly string[];
  readonly label: string;
}

function Keys({ keys }: { keys: readonly string[] }) {
  return (
    <span className={styles.keys}>
      {keys.map((k, i) => (
        <span key={`${k}-${i}`} className={styles.keyGroup}>
          {i > 0 && <span className={styles.then}>then</span>}
          <kbd className={styles.kbd}>{k}</kbd>
        </span>
      ))}
    </span>
  );
}

function rowFor(s: ResolvedShortcut): Row | null {
  if (!s.key) return null;
  const shown = s.key.toUpperCase();
  return s.kind === 'goto' ? { keys: [CHORD_LEADER.toUpperCase(), shown], label: `Go to ${s.label}` } : { keys: [shown], label: s.label };
}

const GROUP_ORDER: readonly ShortcutGroup[] = ['Navigate', 'Interface'];

export function ShortcutsDialog({ open, isMac, shortcuts = DEFAULT_BINDINGS, onClose }: ShortcutsDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  // Native <dialog> gives us the focus trap, Esc handling and focus restoration.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  const fixed: Row[] = [
    { keys: [isMac ? '⌘ K' : 'Ctrl K'], label: 'Search stocks and indices' },
    { keys: ['?'], label: 'Show this reference' },
  ];
  const grouped = GROUP_ORDER.map((group) => ({
    group,
    rows: shortcuts.filter((s) => s.group === group).map(rowFor).filter((r): r is Row => r !== null),
  }));

  const renderRows = (rows: readonly Row[]) =>
    rows.map((row) => (
      <li key={row.label} className={styles.row}>
        <span>{row.label}</span>
        <Keys keys={row.keys} />
      </li>
    ));

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby="shortcuts-dialog-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className={styles.header}>
        <h2 id="shortcuts-dialog-title" className={styles.title}>
          Keyboard shortcuts
        </h2>
        <button data-touch="grow" type="button" className={styles.close} onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <p className={styles.sectionLabel}>Always on</p>
      <ul className={styles.list}>{renderRows(fixed)}</ul>
      {grouped.map(({ group, rows }) => (
        <div key={group}>
          <p className={styles.sectionLabel}>{group}</p>
          <ul className={styles.list}>{renderRows(rows)}</ul>
        </div>
      ))}
      <p className={styles.footer}>
        Shortcuts are ignored while you type in a field.{' '}
        <Link href="/settings?tab=preferences" className={styles.customize} onClick={onClose}>
          Change these keys
        </Link>
      </p>
    </dialog>
  );
}
