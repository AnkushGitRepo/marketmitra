'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Coverage, CoverOutcome } from '@/lib/alerts/coverHoldings';
import { buttonLabel, explanation, headline, limitNote, resultLines, stillMatches, uncheckableNote, unpriceableNote } from './uncoveredText';
import styles from './UncoveredHoldings.module.css';

interface UncoveredHoldingsProps {
  /** Changes whenever the holdings or alerts do, so the check runs again. */
  refreshKey: string;
  /** Adds space below, for a page whose layout has no gap of its own. */
  spaced?: boolean;
  /** No link to the page the reader is already on. */
  onAlertsPage?: boolean;
}

const URL = '/api/alerts/uncovered';

async function request<T>(init: RequestInit | undefined, failure: string): Promise<T> {
  const res = await fetch(URL, init).catch(() => null);
  const body = (await res?.json().catch(() => null)) as { success?: boolean; data?: T; error?: string } | null;
  if (!res?.ok || !body?.success || !body.data) throw new Error(body?.error ?? failure);
  return body.data;
}

/** Says which holdings have no alert for a price fall and adds the default pair on a press (#1075). On the Alerts page, also names drawdown alerts that cannot be checked (#1076). */
export function UncoveredHoldings({ refreshKey, spaced = false, onAlertsPage = false }: UncoveredHoldingsProps) {
  const router = useRouter();
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [done, setDone] = useState<CoverOutcome | null>(null);

  useEffect(() => {
    let current = true;
    request<Coverage>(undefined, 'Could not check your holdings for price-fall alerts.')
      .then((data) => {
        if (!current) return;
        setCoverage(data);
        setLoadError(null);
        setDone((prev) => (prev && stillMatches(prev, data) ? prev : null));
      })
      .catch((error: Error) => current && setLoadError(error.message));
    return () => {
      current = false;
    };
  }, [refreshKey, attempt]);

  const add = async (symbols: readonly string[]) => {
    setBusy(true);
    setAddError(null);
    setDone(null);
    try {
      const outcome = await request<CoverOutcome>(
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbols }) },
        'Could not add the alerts. Try again.'
      );
      setDone(outcome);
      // Drop what now has alerts at once, so the button cannot be pressed for it again while the check re-runs.
      const covered = new Set([...outcome.added, ...outcome.trailOnly, ...outcome.partial]);
      setCoverage((prev) => prev && { ...prev, symbols: prev.symbols.filter((s) => !covered.has(s)) });
      setAttempt((n) => n + 1);
      router.refresh();
    } catch (error) {
      setAddError(error instanceof Error ? error.message : 'Could not add the alerts. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const className = `${styles.card} ${spaced ? styles.spaced : ''}`;

  if (loadError) {
    return (
      <div className={className}>
        <p className={styles.error} role="alert">
          {loadError}
        </p>
        <button type="button" className={styles.button} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  }
  if (!coverage) {
    return (
      <p className={`${styles.checking} ${spaced ? styles.spaced : ''}`} role="status">
        Checking your holdings for price-fall alerts…
      </p>
    );
  }

  const { symbols, unpriceable, roomFor } = coverage;
  const count = symbols.length + unpriceable.length;
  // Only the Alerts page lists the alerts this speaks of.
  const uncheckable = onAlertsPage ? uncheckableNote(coverage.uncheckableDrawdown) : null;
  if (count === 0 && !done && !uncheckable) return null;

  const limit = limitNote(coverage);
  const noPrice = unpriceableNote(unpriceable);

  return (
    <section className={className} aria-label={count > 0 || done ? 'Holdings with no alert for a price fall' : 'Alerts that cannot be checked'}>
      {done && (
        <div role="status" className={count > 0 ? styles.done : undefined}>
          {resultLines(done, onAlertsPage).map((line) => (
            <p key={line} className={styles.result}>
              {line}
            </p>
          ))}
          {done.alertsCreated > 0 && !onAlertsPage && (
            <Link href="/alerts" className={styles.link}>
              See or remove them on the Alerts page
            </Link>
          )}
        </div>
      )}
      {count > 0 && (
        <>
          <h2 className={styles.title}>{headline(count)}</h2>
          <p className={styles.symbols}>{[...symbols, ...unpriceable].join(', ')}</p>
          {roomFor > 0 && <p className={styles.text}>{explanation(coverage)}</p>}
          {noPrice && <p className={styles.text}>{noPrice}</p>}
          {limit && <p className={styles.text}>{limit}</p>}
          {addError && (
            <p className={styles.error} role="alert">
              {addError}
            </p>
          )}
          {symbols.length > 0 && roomFor > 0 && (
            <button type="button" className={styles.button} disabled={busy} onClick={() => void add(symbols)}>
              {busy ? 'Adding…' : buttonLabel(coverage)}
            </button>
          )}
        </>
      )}
      {uncheckable && <p className={styles.text}>{uncheckable}</p>}
    </section>
  );
}
