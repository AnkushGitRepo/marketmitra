'use client';

import { LiveStatus } from '@/components/common/LiveStatus';
import Link from 'next/link';
import { useState } from 'react';
import { WatchlistNameDialog } from '@/components/watchlists/WatchlistNameDialog';
import styles from './WatchlistButton.module.css';
import { useMenu } from '@/components/common/useMenu';

interface WatchlistRef {
  readonly id: string;
  readonly name: string;
  readonly symbols: readonly string[];
}

type Lists = { readonly status: 'idle' | 'loading' | 'error' } | { readonly status: 'ready'; readonly value: readonly WatchlistRef[] };
async function errorOf(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? fallback;
}

/** "+ Watchlist": add this stock to a list, or create a new list (in a modal). Renaming lives on the Markets page. */
export function WatchlistButton({ symbol }: { readonly symbol: string }) {
  const [open, setOpen] = useState(false);
  const [lists, setLists] = useState<Lists>({ status: 'idle' });
  const [message, setMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // While the name dialog is up it handles Escape itself, so the menu under it stays.
  const { rootRef, triggerRef, menuRef, close, onTriggerKeyDown, onMenuKeyDown } = useMenu<HTMLSpanElement>({
    open,
    onOpen: () => toggle(),
    onClose: () => {
      if (!creating) setOpen(false);
    },
    ready: lists.status,
  });

  const toggle = () => {
    const next = !open;
    setOpen(next);
    setMessage(null);
    if (!next || lists.status !== 'idle') return;
    setLists({ status: 'loading' });
    fetch('/api/watchlists')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('unavailable'))))
      .then((body: { data?: WatchlistRef[] }) => setLists({ status: 'ready', value: body.data ?? [] }))
      .catch(() => setLists({ status: 'error' }));
  };

  const current = lists.status === 'ready' ? lists.value : [];
  const update = (next: readonly WatchlistRef[]) => setLists({ status: 'ready', value: next });

  const addTo = async (list: WatchlistRef) => {
    try {
      const res = await fetch(`/api/watchlists/${list.id}/symbols`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol }),
      });
      if (!res.ok) {
        setMessage(await errorOf(res, 'Could not add it. The list may be full.'));
        return;
      }
      update(current.map((l) => (l.id === list.id ? { ...l, symbols: [...l.symbols, symbol] } : l)));
      setMessage(`Added to ${list.name}.`);
      close();
    } catch {
      setMessage('Could not reach the server. Try again.');
    }
  };

  const submitCreate = async (name: string) => {
    setBusy(true);
    setServerError(null);
    try {
      const res = await fetch('/api/watchlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const created = (await res.json().catch(() => null)) as { data?: WatchlistRef; error?: string } | null;
      if (!res.ok || !created?.data) {
        setServerError(created?.error ?? 'Could not create the watchlist.');
        return;
      }
      const added = await fetch(`/api/watchlists/${created.data.id}/symbols`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol }),
      });
      update([...current, { ...created.data, symbols: added.ok ? [symbol] : [] }]);
      setMessage(added.ok ? `Created “${name}” and added ${symbol}.` : `Created “${name}”, but could not add ${symbol}.`);
      setCreating(false);
      // Not close(): this handler was made while the dialog was up, when closing is held off.
      setOpen(false);
    } catch {
      setServerError('Could not reach the server. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className={styles.wrap} ref={rootRef}>
      <button ref={triggerRef} onKeyDown={onTriggerKeyDown} type="button" className={styles.btn} aria-expanded={open} aria-haspopup="menu" onClick={toggle}>
        + Watchlist <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div ref={menuRef} onKeyDown={onMenuKeyDown} className={styles.menu} role="menu" aria-label="Watchlists">
          {lists.status === 'loading' && <p className={styles.muted}>Loading watchlists…</p>}
          {lists.status === 'error' && <p className={styles.muted}>Sign in to use watchlists.</p>}
          {lists.status === 'ready' && current.length === 0 && <p className={styles.muted}>No watchlists yet.</p>}
          {current.map((l) => {
            const has = l.symbols.includes(symbol);
            return (
              <div key={l.id}>
                <button type="button" role="menuitem" className={styles.item} disabled={has} onClick={() => void addTo(l)}>
                  <span>{l.name}</span>
                  {has && <span className={styles.added}>✓ Added</span>}
                </button>
              </div>
            );
          })}
          {lists.status === 'ready' && (
            <>
              <button type="button" role="menuitem" className={styles.newItem} onClick={() => {
                  setServerError(null);
                  setCreating(true);
                }}>
                + New watchlist…
              </button>
              <Link href="/markets" role="menuitem" className={styles.manage}>
                Manage on Markets
              </Link>
            </>
          )}
        </div>
      )}
      <LiveStatus as="span" className={styles.message}>{message}</LiveStatus>
      <WatchlistNameDialog
        open={creating}
        mode="create"
        existing={current}
        busy={busy}
        serverError={serverError}
        onSubmit={(name) => void submitCreate(name)}
        onCancel={() => setCreating(false)}
      />
    </span>
  );
}
