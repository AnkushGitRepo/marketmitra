'use client';

import type { DeskSummary } from '@/lib/analysts/desk';
import type { ReactNode } from 'react';
import { useTestEmail } from './useTestEmail';
import styles from './DeskHeader.module.css';

interface DeskHeaderProps {
  readonly summary: DeskSummary;
  readonly dateLabel: string;
  readonly usage: { used: number; cap: number };
  readonly auto: boolean;
  readonly hasAiKey: boolean | null;
  /** False when there is no key and no analyst has a dossier: no brief, chat or test email is offered. */
  readonly canBrief: boolean;
  readonly waitingTomorrow: number;
  readonly retrying: boolean;
  readonly onToggleAuto: () => void;
  readonly onRetryAll: () => void;
  readonly onChat: () => void;
  readonly onOpenMemo: () => void;
  /** The memo itself: the flagged items and the quiet holdings. */
  readonly children: ReactNode;
}

/** One header for the whole desk: the date, the counts, the CIO and memo buttons, a settings popover, and the morning memo under them. */
export function DeskHeader({ summary, dateLabel, usage, auto, hasAiKey, canBrief, waitingTomorrow, retrying, onToggleAuto, onRetryAll, onChat, onOpenMemo, children }: DeskHeaderProps) {
  const test = useTestEmail();
  const counts: Array<{ tone: string; text: string }> = [
    { tone: 'attention', text: `${summary.attention.length} attention` },
    { tone: 'catalyst', text: `${summary.catalysts} ${summary.catalysts === 1 ? 'catalyst' : 'catalysts'}` },
    { tone: 'quiet', text: `${summary.quiet} quiet` },
    ...(summary.waiting > 0 ? [{ tone: 'other', text: `${summary.waiting} ${hasAiKey === false ? 'not watched' : 'building'}` }] : []),
    ...(summary.paused > 0 ? [{ tone: 'other', text: `${summary.paused} paused` }] : []),
    ...(summary.problems > 0 ? [{ tone: 'problem', text: `${summary.problems} ${summary.problems === 1 ? 'needs' : 'need'} a fix` }] : []),
  ];
  return (
    <section className={styles.header} aria-label={canBrief ? 'Morning brief' : 'Desk status'}>
      <div className={styles.top}>
        <div>
          <p className={styles.role}>Mitra Portfolio CIO</p>
          {canBrief && <h2 className={styles.title}>Morning brief · {dateLabel}</h2>}
        </div>
        <div className={styles.actions}>
          {canBrief && (
            <>
              <button type="button" className={styles.primary} onClick={onChat}>
                Discuss with the CIO
              </button>
              <button type="button" className={styles.secondary} onClick={onOpenMemo}>
                Open full memo
              </button>
            </>
          )}
          <details className={styles.settings}>
            <summary className={styles.gear} aria-label="Desk settings">
              <span aria-hidden="true">⚙</span>
            </summary>
            <div className={styles.popover}>
              <label className={styles.switchRow}>
                <span>Automatic analysts</span>
                <button type="button" role="switch" aria-checked={auto} aria-label="Automatic analysts" className={styles.switch} onClick={onToggleAuto} />
              </label>
              <p className={styles.small}>
                {hasAiKey === false
                  ? 'There is no working AI key, so analysts make no AI calls.'
                  : `Analysts run on their own with your AI key, at most ${usage.cap} calls a day, and only when something material happens. Used today: ${usage.used} of ${usage.cap}.`}
              </p>
              {canBrief && (
                <>
                  <button type="button" className={styles.secondary} disabled={test.sending} onClick={() => void test.send()}>
                    {test.sending ? 'Sending…' : 'Send test email'}
                  </button>
                  {test.message && (
                    <p className={styles.small} role="status">
                      {test.message}
                    </p>
                  )}
                  <p className={styles.small}>The next brief is sent at 08:30 AM IST.</p>
                </>
              )}
            </div>
          </details>
        </div>
      </div>
      <ul className={styles.counts} aria-label="Desk status">
        {counts.map((c) => (
          <li key={c.text} className={styles.count} data-tone={c.tone}>
            {c.text}
          </li>
        ))}
      </ul>
      {!auto && <p className={styles.notice}>Automatic analysts are off, so nothing runs on a schedule. Use Generate dossier on a card to build the one you want.</p>}
      {waitingTomorrow > 0 && (
        <p className={styles.notice}>
          {waitingTomorrow} {waitingTomorrow === 1 ? 'analyst' : 'analysts'} will wait for tomorrow’s AI budget ({usage.used} of {usage.cap} calls used today). Use <strong>Analyze now</strong> on a card to choose which one goes next.
        </p>
      )}
      {summary.stalled > 0 && (
        <p className={styles.notice}>
          {summary.stalled} {summary.stalled === 1 ? 'analyst is' : 'analysts are'} stalled, usually after a temporary error.{' '}
          <button type="button" className={styles.inlineBtn} disabled={retrying} onClick={onRetryAll}>
            {retrying ? 'Re-queuing…' : `Retry all stalled (${summary.stalled})`}
          </button>
        </p>
      )}
      {canBrief && <div className={styles.memo}>{children}</div>}
    </section>
  );
}
