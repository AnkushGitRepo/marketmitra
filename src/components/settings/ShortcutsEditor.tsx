'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  CHORD_LEADER,
  resolveBindings,
  sanitizeOverrides,
  validateBinding,
  type Bindings,
  type ResolvedShortcut,
  type ShortcutGroup,
} from '@/lib/shortcuts/shortcuts';
import { captureAction } from '@/lib/shortcuts/captureKey';
import styles from './ShortcutsEditor.module.css';

const GROUPS: readonly ShortcutGroup[] = ['Navigate', 'Interface'];

interface ShortcutsEditorProps {
  /** The user's saved overrides (defaults are not stored). */
  readonly bindings: Bindings;
  readonly onChange: (next: Bindings) => void;
}

function KeyChips({ shortcut }: { shortcut: ResolvedShortcut }) {
  if (!shortcut.key) return <span className={styles.unbound}>Not set</span>;
  return (
    <span className={styles.keys}>
      {shortcut.kind === 'goto' && (
        <>
          <kbd className={styles.kbd}>{CHORD_LEADER.toUpperCase()}</kbd>
          <span className={styles.then}>then</span>
        </>
      )}
      <kbd className={styles.kbd}>{shortcut.key.toUpperCase()}</kbd>
    </span>
  );
}

/** Lists every shortcut with its key; "Change" listens for the next key press, checks it and saves it. */
export function ShortcutsEditor({ bindings, onChange }: ShortcutsEditorProps) {
  const [listeningId, setListeningId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const shortcuts = useMemo(() => resolveBindings(bindings, { advisorEnabled: false }), [bindings]);

  useEffect(() => {
    if (!listeningId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const action = captureAction(e.key, e.target instanceof HTMLButtonElement);
      if (action === 'pass') return;
      // Tab moves focus as usual; stop listening so keys are not swallowed elsewhere on the page.
      if (action === 'leave') {
        setListeningId(null);
        setMessage(null);
        return;
      }
      // Capture phase + stop: the pressed key is the new binding, not a shortcut to run.
      e.preventDefault();
      e.stopPropagation();
      if (action === 'cancel') {
        setListeningId(null);
        setMessage(null);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) {
        setMessage('Press the key on its own, without Ctrl, Alt or ⌘.');
        return;
      }
      const check = validateBinding(listeningId, e.key, bindings);
      if (!check.ok) {
        setMessage(check.reason);
        return;
      }
      setListeningId(null);
      setMessage(null);
      onChange(sanitizeOverrides({ ...bindings, [listeningId]: check.key }));
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [listeningId, bindings, onChange]);

  const reset = (id: string) => {
    const { [id]: _removed, ...rest } = bindings;
    void _removed;
    setMessage(null);
    onChange(rest);
  };

  const changed = Object.keys(sanitizeOverrides(bindings)).length;

  return (
    <div className={styles.root}>
      <p className={styles.live} role="status" aria-live="polite">
        {listeningId ? `Press the new key for ${shortcuts.find((s) => s.id === listeningId)?.label ?? 'this shortcut'}. Esc cancels.` : ''}
      </p>
      {GROUPS.map((group) => (
        <section key={group} aria-label={group}>
          <h3 className={styles.group}>{group}</h3>
          <ul className={styles.list}>
            {shortcuts
              .filter((s) => s.group === group)
              .map((s) => {
                const listening = listeningId === s.id;
                return (
                  <li key={s.id} className={styles.row}>
                    <span className={styles.label}>{s.kind === 'goto' ? `Go to ${s.label}` : s.label}</span>
                    {listening ? (
                      <span className={styles.prompt}>Press a key…</span>
                    ) : (
                      <KeyChips shortcut={s} />
                    )}
                    <span className={styles.actions}>
                      <button
                        type="button"
                        className={styles.btn}
                        aria-label={listening ? `Cancel changing ${s.label}` : `Change the key for ${s.label}`}
                        onClick={() => {
                          setMessage(null);
                          setListeningId(listening ? null : s.id);
                        }}
                      >
                        {listening ? 'Cancel' : 'Change'}
                      </button>
                      {!s.isDefault && !listening && (
                        <button type="button" className={styles.link} aria-label={`Reset ${s.label} to its default key`} onClick={() => reset(s.id)}>
                          Reset
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
      {message && (
        <p className={styles.error} role="alert">
          {message}
        </p>
      )}
      <div className={styles.footer}>
        <p className={styles.note}>
          Always on: <kbd className={styles.kbd}>Ctrl / ⌘ K</kbd> search and <kbd className={styles.kbd}>?</kbd> this list. <kbd className={styles.kbd}>G</kbd> starts the go-to keys, so it cannot be reassigned.
        </p>
        {changed > 0 && (
          <button type="button" className={styles.btn} onClick={() => { setMessage(null); setListeningId(null); onChange({}); }}>
            Reset all to defaults
          </button>
        )}
      </div>
    </div>
  );
}
