import { agoLabel } from '@/lib/analysts/format';
import { menuActions, type RosterAnalyst } from '@/lib/analysts/desk';
import { CardMenu } from './CardMenu';
import styles from './QuietTable.module.css';

interface QuietTableProps {
  readonly analysts: readonly RosterAnalyst[];
  readonly now: Date;
  readonly busy: string | null;
  readonly onRead: (symbol: string) => void;
  readonly onChat: (symbol: string) => void;
  readonly onSetStatus: (symbol: string, status: 'active' | 'paused') => void;
  readonly onRemove: (symbol: string) => void;
}

const formatPrice = (n: number): string => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Holdings with nothing material today, one dense row each. Every analyst stays one click away. */
export function QuietTable({ analysts, now, busy, onRead, onChat, onSetStatus, onRemove }: QuietTableProps) {
  if (analysts.length === 0) return null;
  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <caption className={styles.caption}>Quiet holdings · nothing material in the last 24 hours</caption>
        <thead>
          <tr>
            <th scope="col">Ticker</th>
            <th scope="col" className={styles.num}>
              Weight
            </th>
            <th scope="col" className={styles.num}>
              Price
            </th>
            <th scope="col" className={styles.num}>
              1D
            </th>
            <th scope="col">Checked</th>
            <th scope="col">
              <span className={styles.sr}>Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {analysts.map((a) => {
            const change = a.quote?.changePct ?? null;
            return (
              <tr key={a.symbol}>
                <th scope="row" className={styles.symbol}>
                  {a.symbol}
                  {a.source === 'watcher' && <span className={styles.tag}>Watcher</span>}
                </th>
                <td className={styles.num}>{a.weightPct === null ? '–' : `${a.weightPct}%`}</td>
                <td className={styles.num}>{a.quote ? formatPrice(a.quote.price) : '–'}</td>
                <td className={`${styles.num} ${change === null ? '' : change >= 0 ? styles.up : styles.down}`}>{change === null ? '–' : `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`}</td>
                <td className={styles.muted}>{agoLabel(a.lastCheckedAt, now)}</td>
                <td className={styles.actions}>
                  <button type="button" className={styles.btn} disabled={!a.hasDossier} onClick={() => onRead(a.symbol)}>
                    Dossier
                  </button>
                  <button type="button" className={styles.btn} onClick={() => onChat(a.symbol)}>
                    Chat
                  </button>
                  <CardMenu
                    label={`More actions for ${a.symbol}`}
                    items={menuActions(a)}
                    disabled={busy === `status-${a.symbol}` || busy === `rm-${a.symbol}`}
                    onSelect={(id) => (id === 'remove' ? onRemove(a.symbol) : onSetStatus(a.symbol, id === 'resume' ? 'active' : 'paused'))}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
