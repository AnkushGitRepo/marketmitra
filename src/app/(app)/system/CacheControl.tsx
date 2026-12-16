'use client';

import { useId, useState, type FormEvent } from 'react';
import { DATA_CACHE_TAGS, SYMBOL_PATTERN } from '@/lib/cache/dataCache';
import styles from './CacheControl.module.css';

const COMPANY = 'company';
type Scope = typeof COMPANY | (typeof DATA_CACHE_TAGS)[number];

interface Notice {
  kind: 'ok' | 'error';
  text: string;
}

interface ClearResponse {
  success: boolean;
  error?: string;
  data?: { cleared: string[] };
}

const SCOPE_LABEL: Record<Scope, string> = {
  company: 'One company',
  fundamentals: 'Everything (all data-service responses)',
  indices: 'Market indices',
  ipos: 'IPOs',
  news: 'News',
  funds: 'Mutual funds',
  screener: 'Screener tables',
  sip: 'Stock SIP table',
};

export function CacheControl() {
  const ids = { scope: useId(), symbol: useId() };
  const [scope, setScope] = useState<Scope>(COMPANY);
  const [symbol, setSymbol] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const normalised = symbol.trim().toUpperCase();
  const symbolValid = SYMBOL_PATTERN.test(normalised);
  const canSubmit = !busy && (scope !== COMPANY || symbolValid);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch('/api/system/revalidate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(scope === COMPANY ? { symbol: normalised } : { tag: scope }),
      });
      const json = (await response.json().catch(() => null)) as ClearResponse | null;
      if (response.ok && json?.success) {
        setNotice({ kind: 'ok', text: `Cleared ${(json.data?.cleared ?? []).join(', ')}. The next visit fetches fresh data.` });
      } else {
        setNotice({ kind: 'error', text: json?.error ?? `Could not clear the cache (HTTP ${response.status}).` });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Could not reach the server. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.card} aria-labelledby={`${ids.scope}-title`}>
      <h2 className={styles.title} id={`${ids.scope}-title`}>
        Cached data
      </h2>
      <p className={styles.note}>
        Pages keep a copy of what the data service returned for minutes to a day. After you fix data there, clear the
        copy so the next visit shows it. This only clears the app&rsquo;s copy; the data service still refreshes its own
        data on its own schedule. Prefer one company over everything.
      </p>
      <form className={styles.row} onSubmit={submit}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={ids.scope}>
            What to clear
          </label>
          <select id={ids.scope} className={styles.select} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
            <option value={COMPANY}>{SCOPE_LABEL.company}</option>
            {DATA_CACHE_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {SCOPE_LABEL[tag]}
              </option>
            ))}
          </select>
        </div>
        {scope === COMPANY ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor={ids.symbol}>
              Symbol
            </label>
            <input
              id={ids.symbol}
              className={styles.input}
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              placeholder="TCS"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={symbol.length > 0 && !symbolValid}
            />
          </div>
        ) : (
          <div />
        )}
        <button type="submit" className={styles.button} disabled={!canSubmit}>
          {busy ? 'Clearing…' : 'Clear cache'}
        </button>
      </form>
      <p
        className={`${styles.status} ${notice ? (notice.kind === 'ok' ? styles.statusOk : styles.statusError) : ''}`}
        role="status"
        aria-live="polite"
      >
        {notice?.text}
      </p>
    </section>
  );
}
