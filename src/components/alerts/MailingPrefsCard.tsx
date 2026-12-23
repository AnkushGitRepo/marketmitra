'use client';

import { useEffect, useState } from 'react';
import type { MailingCategory } from '@/lib/mailings/categories';
import styles from './EmailAlertsCard.module.css';

interface MailingRow {
  readonly category: MailingCategory;
  readonly label: string;
  readonly description: string;
  readonly enabled: boolean;
}

/** The optional emails (digest, Mitra summary, what's new, announcements). All off until switched on (ADR 0115). */
export function MailingPrefsCard() {
  const [rows, setRows] = useState<readonly MailingRow[] | null>(null);
  const [busy, setBusy] = useState<MailingCategory | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/settings/mailings')
      .then((r) => r.json() as Promise<{ data?: MailingRow[] }>)
      .then((b) => live && setRows(b.data ?? []))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, []);

  const toggle = async (row: MailingRow) => {
    setBusy(row.category);
    setError(null);
    try {
      const res = await fetch('/api/settings/mailings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: row.category, enabled: !row.enabled }) });
      const body = (await res.json().catch(() => null)) as { data?: MailingRow[] } | null;
      if (!res.ok || !body?.data) throw new Error('failed');
      setRows(body.data);
    } catch {
      setError('Could not save that. Try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className={styles.card} aria-label="Emails from MarketMitra">
      <h3 className={styles.title}>Emails from MarketMitra</h3>
      <p className={styles.hint}>Optional, and all off until you turn them on. Each email has an Unsubscribe link.</p>
      {rows === null && <p className={styles.hint}>Loading…</p>}
      {rows?.length === 0 && <p className={styles.hint}>These settings are unavailable right now.</p>}
      {rows?.map((row) => (
        <div key={row.category} className={styles.head} style={{ marginTop: 14 }}>
          <div>
            <h4 className={styles.title} style={{ fontSize: 14 }}>{row.label}</h4>
            <p className={styles.hint}>{row.description}</p>
          </div>
          <label className={styles.switchLabel}>
            <input type="checkbox" checked={row.enabled} disabled={busy === row.category} onChange={() => void toggle(row)} aria-label={`Email me: ${row.label}`} />
            <span className={styles.track} />
          </label>
        </div>
      ))}
      {error && (
        <p className={styles.bad} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
