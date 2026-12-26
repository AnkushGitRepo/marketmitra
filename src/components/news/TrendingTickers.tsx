import Link from 'next/link';
import type { TrendingTicker } from '@/lib/news/feed';
import styles from './TrendingTickers.module.css';

export interface TrendingRow extends TrendingTicker {
  /** Live day change in percent, when a quote was available. */
  readonly changePct: number | null;
}

/** The most-mentioned tickers in the latest 50 headlines with their day change. */
export function TrendingTickers({ rows }: { readonly rows: readonly TrendingRow[] }) {
  return (
    <section className={styles.root} aria-label="Trending tickers">
      <h2 className={styles.title}>Trending tickers</h2>
      <p className={styles.subtitle}>Most mentioned in the latest 50 headlines</p>
      {rows.length === 0 ? (
        <p className={styles.empty}>No ticker is tagged in the latest headlines yet.</p>
      ) : (
        <ol className={styles.list}>
          {rows.map((r, i) => {
            const pct = r.changePct;
            const tone = pct === null || pct === 0 ? styles.flat : pct > 0 ? styles.up : styles.down;
            const formatted =
              pct === null
                ? null
                : pct === 0
                  ? '0.00%'
                  : `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(2)}%`;
            return (
              <li key={r.symbol} className={styles.item}>
                <Link href={`/stock/${encodeURIComponent(r.symbol.toLowerCase())}`} className={styles.link}>
                  <span className={styles.rank} aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className={styles.main}>
                    <span className={styles.symbol}>{r.symbol}</span>
                    <span className={styles.count}>
                      {r.count} {r.count === 1 ? 'story' : 'stories'}
                    </span>
                  </span>
                  {formatted !== null ? (
                    <span className={`${styles.change} ${tone}`}>
                      {pct !== null && pct !== 0 && <span aria-hidden="true">{pct > 0 ? '▲ ' : '▼ '}</span>}
                      {formatted}
                    </span>
                  ) : (
                    <span className={`${styles.change} ${styles.flat}`} title="Live quote unavailable">
                      —
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
