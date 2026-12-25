'use client';

import { LiveStatus } from '@/components/common/LiveStatus';
import { savingStatus } from '@/lib/ui/savingStatus';
import { usePendingRefresh } from '@/lib/ui/usePendingRefresh';
import { useEffect, useState, type FormEvent } from 'react';
import type { LotHoldingView } from '@/lib/tax/report';
import styles from './TaxHub.module.css';

interface LotEditorProps {
  readonly holding: LotHoldingView;
  /** YYYY-MM-DD: the latest date a lot can have. */
  readonly today: string;
  /** The buy date already saved for the unsplit holding, to start the first row with. */
  readonly boughtOn: string;
  readonly onClose: () => void;
}

interface Row {
  readonly id: number;
  readonly quantity: string;
  readonly price: string;
  readonly purchaseDate: string;
}

const num = (text: string) => Number(text.replace(/,/g, '').trim());

function startRows(holding: LotHoldingView, boughtOn: string): Row[] {
  if (holding.lots.length === 0) return [{ id: 1, quantity: String(holding.quantity), price: String(holding.avgPrice), purchaseDate: boughtOn }];
  return holding.lots.map((l, i) => ({ id: i + 1, quantity: String(l.quantity), price: String(l.price), purchaseDate: l.purchaseDate }));
}

/** Splits one holding into the purchases it was built from. The server checks that they add up to the holding. */
export function LotEditor({ holding, today, boughtOn, onClose }: LotEditorProps) {
  const { refreshing, refresh } = usePendingRefresh();
  const [rows, setRows] = useState<readonly Row[]>(() => startRows(holding, boughtOn));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const { working, label: savingLabel } = savingStatus(busy, refreshing);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (saved && !refreshing) onClose();
  }, [saved, refreshing, onClose]);
  const total = rows.reduce((s, r) => s + (num(r.quantity) || 0), 0);
  const complete = rows.every((r) => num(r.quantity) > 0 && num(r.price) > 0 && r.purchaseDate !== '');
  const update = (id: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const nextId = rows.reduce((m, r) => Math.max(m, r.id + 1), 1);

  const send = async (lots: readonly { quantity: number; price: number; purchaseDate: string }[]) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/holdings/${holding.holdingId}/lots`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lots }) });
      if (res.ok) {
        refresh();
        setSaved(true); // close once the refreshed ledger is on screen, so "Saving…" is not hidden with the editor
      } else {
        setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Could not save these lots.');
      }
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (complete) void send(rows.map((r) => ({ quantity: num(r.quantity), price: num(r.price), purchaseDate: r.purchaseDate })));
  };

  return (
    <form className={styles.editor} onSubmit={save} aria-label={`Purchase lots for ${holding.symbol}`}>
      <h3 className={styles.cardTitle}>Purchase lots for {holding.symbol}</h3>
      <p className={styles.small}>
        One row per purchase. They must add up to your holding of {holding.quantity} {holding.quantity === 1 ? 'share' : 'shares'}; entered so far: {total}.
      </p>
      {rows.map((r, i) => (
        <div key={r.id} className={styles.lotRow}>
          {/* Focusing the first field brings the editor, below a long table, into view. */}
          <input autoFocus={i === 0} inputMode="decimal" value={r.quantity} onChange={(e) => update(r.id, { quantity: e.target.value })} placeholder="Shares" aria-label="Shares" />
          <input inputMode="decimal" value={r.price} onChange={(e) => update(r.id, { price: e.target.value })} placeholder="Price (₹)" aria-label="Price per share" />
          <input type="date" max={today} value={r.purchaseDate} onChange={(e) => update(r.id, { purchaseDate: e.target.value })} aria-label="Bought on" />
          {rows.length > 1 ? <button type="button" className={styles.link} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}>Remove</button> : null}
        </div>
      ))}
      <div className={styles.lotRow}>
        <button type="button" className={styles.link} onClick={() => setRows((all) => [...all, { id: nextId, quantity: '', price: '', purchaseDate: '' }])}>+ Add a purchase</button>
        <button type="submit" className={styles.save} disabled={working || !complete}>Save lots</button>
        {holding.lots.length > 0 ? <button type="button" className={styles.link} disabled={working} onClick={() => void send([])}>Go back to one lot</button> : null}
        <button type="button" className={styles.link} onClick={onClose}>Cancel</button>
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <LiveStatus className={styles.status}>{error ? null : savingLabel}</LiveStatus>
    </form>
  );
}
