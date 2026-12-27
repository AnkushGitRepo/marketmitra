'use client';

import { useClerk } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ACCOUNT_DELETED_PATH, COPY, deletionDateText } from './copy';
import { DeleteNowDialogs } from './DeleteNowDialogs';
import styles from './AccountGate.module.css';
import { useVerifiedAccountActions } from './useAccountActions';

interface AccountGateProps {
  readonly status: 'deactivated' | 'pending_deletion';
  /** An erasure has started: it can only be completed, so there is nothing to reactivate. */
  readonly locked: boolean;
  readonly deleteAfter: string | null;
  readonly daysLeft: number | null;
}

/** Shown instead of the app to a deactivated or pending-deletion user (#535). Reactivate, delete now, or sign out. */
export function AccountGate({ status, locked, deleteAfter, daysLeft }: AccountGateProps) {
  const router = useRouter();
  const clerk = useClerk();
  const { send } = useVerifiedAccountActions();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = status === 'pending_deletion';

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const run = async (body: Parameters<typeof send>[0]) => {
    setBusy(true);
    setError(null);
    setConfirmDelete(false); // a modal <dialog> would sit on top of the verification modal
    const result = await send(body);
    setBusy(false);
    if (!result.ok) return setError(result.error ?? 'That did not work.');
    if (body.action === 'delete_now') {
      window.location.replace(ACCOUNT_DELETED_PATH);
      return;
    }
    router.refresh(); // active again: the layout renders the app
  };

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="gate-title">
        <h1 id="gate-title" ref={headingRef} tabIndex={-1} className={styles.title}>
          {locked ? 'Your account is being deleted' : pending ? 'Your account is scheduled for deletion' : 'Your account is deactivated'}
        </h1>
        <p className={styles.text}>
          {locked
            ? 'Your data and your sign-in have been erased or are being erased. This cannot be cancelled. You can safely close this page.'
            : pending
            ? `It will be permanently erased from the app on or after ${deletionDateText(deleteAfter)}${daysLeft !== null ? ` (${daysLeft} day${daysLeft === 1 ? '' : 's'} left)` : ''}. Backups outside the app expire on their own schedule. Until then, alerts, analyst checks, emails and API tokens are paused. Reactivate to cancel the deletion and carry on.`
            : 'Alerts, analyst checks, emails and API tokens are paused. Nothing has been deleted. Reactivate to carry on exactly where you left off.'}
        </p>
        <div className={styles.actions}>
          {locked ? null : (
            <>
              <button type="button" className={`${styles.btn} ${styles.primary}`} disabled={busy} onClick={() => void run({ action: 'reactivate' })}>
                {pending ? 'Cancel deletion and reactivate' : 'Reactivate my account'}
              </button>
              <a href="/api/settings/export" className={styles.btn} download>Download my data</a>
              <button type="button" className={`${styles.btn} ${styles.danger}`} disabled={busy} onClick={() => setConfirmDelete(true)}>{COPY.now.button}</button>
            </>
          )}
          <button type="button" className={styles.btn} disabled={busy} onClick={() => void clerk.signOut({ redirectUrl: '/' })}>Sign out</button>
        </div>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
      </section>

      <DeleteNowDialogs open={confirmDelete} hosted busy={busy} onConfirm={() => void run({ action: 'delete_now', confirm: 'DELETE' })} onCancel={() => setConfirmDelete(false)} />
    </main>
  );
}
