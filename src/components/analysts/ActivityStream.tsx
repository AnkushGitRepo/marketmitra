import { buildActivity } from '@/lib/analysts/activity';
import type { RosterAnalyst } from '@/lib/analysts/desk';
import type { ActivityEntry } from '@/lib/analysts/types';
import { agoLabel } from '@/lib/analysts/format';
import styles from './AnalystDesk.module.css';

/** What the analysts did in the last day, from their journals and last-check times. A check with nothing to log says so. No AI call. */
export function ActivityStream({ roster, now, stored }: { readonly roster: readonly RosterAnalyst[]; readonly now: Date; readonly stored: readonly ActivityEntry[] }) {
  const items = buildActivity(roster, now, stored);
  if (items.length === 0) return null;
  return (
    <details className={styles.activity}>
      <summary className={styles.activitySummary}>Recent analyst activity ({items.length})</summary>
      <ul className={styles.activityList}>
        {items.map((i) => (
          <li key={`${i.symbol}-${i.kind}-${i.ts}`} className={styles.activityItem}>
            <span className={styles.activityWhen}>{agoLabel(i.ts, now)}</span>
            <span>
              <strong>{i.symbol}</strong> {i.text}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
