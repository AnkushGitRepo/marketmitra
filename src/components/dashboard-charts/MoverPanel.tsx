'use client';

import Link from 'next/link';
import type { Mover } from '@/lib/dashboard/quotes';
import { CompanyLogo } from './CompanyLogo';
import styles from './MoverPanel.module.css';

export function MoverPanel({ title, rows }: { title: string; rows: Mover[] }) {
  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
        <span className={styles.today}>Today</span>
      </div>
      <div className={styles.rows}>
        {rows.map((m) => {
          const up = m.changePct >= 0;
          return (
            <Link key={m.symbol} href={`/stock/${encodeURIComponent(m.symbol.toLowerCase())}`} className={styles.row}>
              <div className={styles.avatar}>
                <CompanyLogo symbol={m.symbol} size={20} />
              </div>
              <div className={styles.info}>
                <p className={styles.name}>{m.name}</p>
                <p className={styles.ticker}>
                  {m.symbol} {m.sector ? `· ${m.sector}` : ''}
                </p>
              </div>
              <div className={styles.priceCol}>
                <p className={styles.price}>₹{m.price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                <span className={`${styles.chg} ${up ? styles.chgGain : styles.chgLoss}`}>
                  <span aria-hidden="true">{up ? '▲' : '▼'}</span> {up ? '+' : '−'}
                  {Math.abs(m.changePct).toFixed(2)}%
                </span>
              </div>
            </Link>
          );
        })}
        {rows.length === 0 && <p className={styles.ticker}>Movers are not available right now.</p>}
      </div>
    </div>
  );
}
