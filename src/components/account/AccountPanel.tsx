'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { TypedConfirmDialog } from '@/components/common/TypedConfirmDialog';
import { COPY, deletionDateText } from './copy';
import styles from './AccountPanel.module.css';
import { useAccountActions, useVerifiedAccountActions } from './useAccountActions';

type Dialog = 'schedule' | 'now' | null;

interface AccountPanelProps {
  readonly hosted: boolean;
}

/** Deactivate, delete after 30 days, or delete now (Settings > Data & Privacy, #535). */
export function AccountPanel({ hosted }: AccountPanelProps) {
  // Two components because only hosted has the ClerkProvider that reverification needs.
  return hosted ? <HostedPanel /> : <LocalPanel />;
}

function HostedPanel() {
  return <PanelView hosted {...useVerifiedAccountActions()} />;
}

function LocalPanel() {
  return <PanelView hosted={false} {...useAccountActions()} />;
}

function PanelView({ hosted, status, loadError, send }: AccountPanelProps & ReturnType<typeof useAccountActions>) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [confirmingDeactivate, setConfirmingDeactivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const state = status?.status ?? 'active';
  const locked = status?.locked === true;

  const run = async (body: Parameters<typeof send>[0]) => {
    setBusy(true);
    setError(null);
    setDialog(null); // a modal <dialog> would sit on top of the verification modal
    const result = await send(body);
    setBusy(false);
    setConfirmingDeactivate(false);
    if (!result.ok) return setError(result.error ?? 'That did not work.');
    if (body.action === 'delete_now') {
      router.replace('/'); // the account is gone: leave the app for the public home page
      router.refresh();
      return;
    }
    window.location.reload(); // the layout now shows the deactivated page, or the cancelled state
  };

  const deleteNow = hosted ? COPY.now : COPY.erase;

  return (
    <section className={styles.root} aria-labelledby="account-title">
      <h2 id="account-title">Your account</h2>
      <p className={styles.hint}>
        {hosted ? 'Pause or leave MarketMitra. Export your data first if you might want it.' : 'This install has one local user. You can erase everything it stores.'}
      </p>

      {loadError ? <p className={`${styles.status} ${styles.error}`} role="alert">Could not load your account status. Refresh the page to try again.</p> : null}

      {hosted && state === 'deactivated' ? (
        <div className={styles.banner} role="status">
          <p className={styles.bannerTitle}>Your account is deactivated</p>
          <p className={styles.bannerText}>Alerts, analyst checks, emails and API tokens are paused. Nothing has been deleted.</p>
          <button type="button" className={styles.btn} disabled={busy} onClick={() => void run({ action: 'reactivate' })}>Reactivate my account</button>
        </div>
      ) : null}

      {hosted && locked ? (
        <div className={`${styles.banner} ${styles.bannerWarn}`} role="status">
          <p className={styles.bannerTitle}>Your account is being deleted</p>
          <p className={styles.bannerText}>The erasure has started and cannot be cancelled.</p>
        </div>
      ) : null}

      {hosted && state === 'pending_deletion' && !locked ? (
        <div className={`${styles.banner} ${styles.bannerWarn}`} role="status">
          <p className={styles.bannerTitle}>Deletion is scheduled</p>
          <p className={styles.bannerText}>
            Your account will be permanently erased on {deletionDateText(status?.deleteAfter ?? null)} ({status?.daysUntilDeletion ?? 0} day{status?.daysUntilDeletion === 1 ? '' : 's'} left).
            Until then it is paused and you can cancel.
          </p>
          <button type="button" className={styles.btn} disabled={busy} onClick={() => void run({ action: 'reactivate' })}>Cancel deletion and reactivate</button>
        </div>
      ) : null}

      <ul className={styles.list} hidden={locked}>
        {hosted && state === 'active' ? (
          <li className={styles.item}>
            <div>
              <p className={styles.label}>{COPY.deactivate.label}</p>
              <p className={styles.hint}>{COPY.deactivate.hint}</p>
            </div>
            {confirmingDeactivate ? (
              <span className={styles.inline}>
                <button type="button" className={styles.btn} disabled={busy} onClick={() => void run({ action: 'deactivate' })}>Yes, deactivate</button>
                <button type="button" className={styles.btn} disabled={busy} onClick={() => setConfirmingDeactivate(false)}>Cancel</button>
              </span>
            ) : (
              <button type="button" className={styles.btn} disabled={busy || status === null} onClick={() => setConfirmingDeactivate(true)}>{COPY.deactivate.button}</button>
            )}
          </li>
        ) : null}

        {hosted && state !== 'pending_deletion' ? (
          <li className={styles.item}>
            <div>
              <p className={styles.label}>{COPY.schedule.label}</p>
              <p className={styles.hint}>{COPY.schedule.hint}</p>
            </div>
            <button type="button" className={`${styles.btn} ${styles.btnDanger}`} disabled={busy || status === null} onClick={() => setDialog('schedule')}>{COPY.schedule.button}</button>
          </li>
        ) : null}

        <li className={styles.item}>
          <div>
            <p className={styles.label}>{deleteNow.label}</p>
            <p className={styles.hint}>{deleteNow.hint}</p>
          </div>
          <button type="button" className={`${styles.btn} ${styles.btnDanger}`} disabled={busy || (hosted && status === null)} onClick={() => setDialog('now')}>{deleteNow.button}</button>
        </li>
      </ul>

      {error ? <p className={`${styles.status} ${styles.error}`} role="alert">{error}</p> : null}

      <TypedConfirmDialog
        open={dialog === 'schedule'}
        title={COPY.schedule.title}
        confirmLabel={COPY.schedule.button}
        busy={busy}
        onConfirm={() => void run({ action: 'schedule_deletion', confirm: 'DELETE' })}
        onCancel={() => setDialog(null)}
      >
        <p>{COPY.schedule.body}</p>
      </TypedConfirmDialog>

      <TypedConfirmDialog
        open={dialog === 'now'}
        title={deleteNow.title}
        confirmLabel={deleteNow.button}
        busyLabel="Deleting…"
        busy={busy}
        onConfirm={() => void run({ action: 'delete_now', confirm: 'DELETE' })}
        onCancel={() => setDialog(null)}
      >
        <p>{deleteNow.body}</p>
      </TypedConfirmDialog>
    </section>
  );
}
