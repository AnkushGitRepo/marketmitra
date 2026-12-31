import Link from 'next/link';
import { SmeBadge } from '@/components/common/SmeBadge';
import type { ScreenerResultRow } from '@/lib/dashboard/screenerSchema';
import { priceDateNote } from '@/lib/screener/freshness';
import { columnByKey } from '@/lib/screener/columns';
import type { RangeFieldKey } from '@/lib/dashboard/screenerSchema';
import { BoardToggle } from './BoardToggle';
import type { Board } from './useBoard';
import styles from './ResultCards.module.css';

interface ResultCardsProps {
  readonly rows: readonly ScreenerResultRow[];
  /** The four metrics to show, screened ones first. */
  readonly metrics: readonly RangeFieldKey[];
  readonly highlighted: ReadonlySet<string>;
  readonly loading: boolean;
  readonly board: Board;
  readonly pricesAsOf: string | null;
}

/** Phone results: one compact card per company, with the screened values visible instead of a clipped table. */
export function ResultCards({ rows, metrics, highlighted, loading, board, pricesAsOf }: ResultCardsProps) {
  return (
    <ul className={`${styles.list} ${loading ? styles.loading : ''}`} aria-busy={loading}>
      {rows.map((row) => (
        <li key={row.symbol} className={styles.card}>
          <Link href={`/stock/${encodeURIComponent(row.symbol)}`} className={styles.link}>
            <div className={styles.top}>
              <div className={styles.title}>
                <p className={styles.name}>{row.name}</p>
                <p className={styles.symbol}>
                  {row.symbol} {row.is_sme && <SmeBadge />}
                </p>
              </div>
              {row.sector && <span className={styles.sector}>{row.sector}</span>}
            </div>
            <p className={styles.price}>
              {row.current_price === null ? '—' : `₹${row.current_price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`}
              {priceDateNote(row, pricesAsOf) && <span className={styles.priceDate}> {priceDateNote(row, pricesAsOf)}</span>}
            </p>
            <dl className={styles.metrics}>
              {metrics.map((key) => {
                const col = columnByKey.get(key);
                if (!col) return null;
                return (
                  <div key={key} className={`${styles.metric} ${highlighted.has(key) ? styles.hl : ''}`}>
                    <dt>{col.chip}</dt>
                    <dd>{col.format(row)}</dd>
                  </div>
                );
              })}
            </dl>
          </Link>
          {board.symbols && (
            <div className={styles.actions}>
              <BoardToggle symbol={row.symbol} board={board} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
