import type { Milestone } from '@/lib/dashboard/ipoView';
import styles from './IpoTimeline.module.css';

const STATE_LABEL: Record<Milestone['state'], string> = {
  done: 'completed',
  next: 'next',
  later: 'upcoming',
};

/** Bidding, allotment and listing as ordered milestones; finished ones are ticked, the next one is emphasised. */
export function IpoTimeline({ milestones }: { readonly milestones: readonly Milestone[] }) {
  return (
    <ol className={styles.line} aria-label="IPO timeline">
      {milestones.map((m) => (
        <li
          key={m.id}
          className={`${styles.step} ${styles[m.state]}`}
          aria-current={m.state === 'next' ? 'step' : undefined}
        >
          <span className={styles.dot} aria-hidden="true">
            {m.state === 'done' ? '✓' : ''}
          </span>
          <span className={styles.text}>
            <span className={styles.label}>
              {m.label}
              <span className={styles.srOnly}> ({STATE_LABEL[m.state]})</span>
            </span>
            <span className={styles.date}>{m.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
