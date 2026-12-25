'use client';

import { useClerk } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { TypedConfirmDialog } from '@/components/common/TypedConfirmDialog';
import { COPY, deletionDateText } from './copy';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = status === 'pending_deletion';

  const run = async (body: Parameters<typeof send>[0]) => {
    setBusy(true);
    setError(null);
    setConfirmDelete(false); // a modal <dialog> would sit on top of the verification modal
    const result = await send(body);
    setBusy(false);
    if (!result.ok) return setError(result.error ?? 'That did not work.');
    if (body.action === 'delete_now') {
      router.replace('/');
      router.refresh();
      return;
    }
    router.refresh(); // active again: the layout renders the app
  };

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="gate-title">
        <h1 id="gate-title" className={styles.title}>
          {locked ? 'Your account is being deleted' : pending ? 'Your account is scheduled for deletion' : 'Your account is deactivated'}
        </h1>
        <p className={styles.text}>
          {locked
            ? 'Your data and your sign-in have been erased or are being erased. This cannot be cancelled. You can safely close this page.'
            : pending
            ? `It will be permanently erased on ${deletionDateText(deleteAfter)} (${daysLeft ?? 0} day${daysLeft === 1 ? '' : 's'} left). Until then everything is paused. Reactivate to cancel the deletion and carry on.`
            : 'Alerts, analyst checks, emails and API tokens are paused. Nothing has been deleted. Reactivate to carry on exactly where you left off.'}
        </p>
        <div className={styles.actions}>
          {locked ? null : (
            <>
              <button type="button" className={`${styles.btn} ${styles.primary}`} disabled={busy} onClick={() => void run({ action: 'reactivate' })}>
                {pending ? 'Cancel deletion and reactivate' : 'Reactivate my account'}
              </button>
              <button type="button" className={`${styles.btn} ${styles.danger}`} disabled={busy} onClick={() => setConfirmDelete(true)}>{COPY.now.button}</button>
            </>
          )}
          <button type="button" className={styles.btn} disabled={busy} onClick={() => void clerk.signOut({ redirectUrl: '/' })}>Sign out</button>
        </div>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
      </section>

      <TypedConfirmDialog
        open={confirmDelete}
        title={COPY.now.title}
        confirmLabel={COPY.now.button}
        busyLabel="Deleting…"
        busy={busy}
        onConfirm={() => void run({ action: 'delete_now', confirm: 'DELETE' })}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>{COPY.now.body}</p>
      </TypedConfirmDialog>
    </main>
  );
}
