'use client';

import { useState } from 'react';
import { formatCount, formatDateTime } from '@/lib/admin/userFormat';
import type { UserReport } from '@/lib/admin/userReport';
import pageStyles from '../page.module.css';
import { PeopleTable } from './PeopleTable';
import { Activity, Adoption, Growth, Headline, KeysSection, Milestones, Preferences } from './Sections';
import styles from './Users.module.css';

interface UsersClientProps {
  readonly initial: UserReport | null;
}

const CSV_URL = '/api/system/users?format=csv';

export function UsersClient({ initial }: UsersClientProps) {
  const [report, setReport] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initial ? '' : 'The user figures could not be loaded. Nothing was changed.');

  const refresh = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/system/users?refresh=1', { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? 'Could not load the user figures.');
      setReport(body.data as UserReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the user figures.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={pageStyles.pageRoot}>
      <div className={styles.head}>
        <div className={styles.headText}>
          <p className={pageStyles.eyebrow}>System</p>
          <h1 className={pageStyles.h1}>Users</h1>
          <p className={pageStyles.introNote}>
            Who has joined, who is active, who has added an AI key and what they use. Counts and dates only, never what anyone wrote or holds. Days are India days.
          </p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={`${styles.btn} ${styles.btnSecondary}`} onClick={refresh} disabled={busy} aria-busy={busy}>
            {busy ? 'Refreshing…' : 'Refresh'}
          </button>
          {report && (
            <a className={`${styles.btn} ${styles.btnPrimary}`} href={CSV_URL} download>
              Download CSV
            </a>
          )}
        </div>
      </div>

      {report && (
        <p className={styles.provenance}>
          Accounts from Clerk, everything else from our own database · as of {formatDateTime(report.asOf)}, cached for up to five minutes.
          {report.truncated && (
            <span className={styles.notice}>
              Showing the newest {formatCount(report.people.length)} of {formatCount(report.headline.total)} people
            </span>
          )}
        </p>
      )}

      <div role="status">{error && <p className={styles.errorBox}>{error} Try Refresh again in a moment.</p>}</div>

      {report && (
        <div className={styles.stack}>
          <Headline report={report} />
          <Growth report={report} />
          <div className={styles.pair}>
            <Activity report={report} />
            <KeysSection report={report} />
          </div>
          <div className={styles.pair}>
            <Adoption report={report} />
            <Milestones report={report} />
          </div>
          <Preferences report={report} />
          <PeopleTable people={report.people} asOf={report.asOf} />
        </div>
      )}
    </div>
  );
}
