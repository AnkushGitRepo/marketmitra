'use client';

import Link from 'next/link';
import { DataUnavailable } from '@/components/common/DataUnavailable';
import type { Ipo } from '@/lib/dashboard/iposApi';
import styles from './IpoOpenCard.module.css';

function gmp(ipo: Ipo): string {
  if (ipo.gmp === null) return 'GMP —';
  const sign = ipo.gmp < 0 ? '−' : '';
  const pct =
    ipo.gmp_pct !== null
      ? ` (${ipo.gmp_pct > 0 ? '+' : ipo.gmp_pct < 0 ? '−' : ''}${Math.abs(ipo.gmp_pct)}%)`
      : '';
  return `${sign}₹${Math.abs(ipo.gmp).toLocaleString('en-IN')}${pct}`;
}

function closeText(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : `${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return `closes ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
}

/** Compact "IPOs open now" card for the dashboard home. GMP shown with the
 * usual "unofficial" caveat (title attr + the page it links to). `null` means the list could not be read, which is
 * not the same answer as an empty list. */
export function IpoOpenCard({ openIpos }: { openIpos: Ipo[] | null }) {
  if (openIpos === null) {
    return <DataUnavailable>IPO data is temporarily unavailable.</DataUnavailable>;
  }

  // Nothing open: a one-line status, not a full empty card.
  if (openIpos.length === 0) {
    return (
      <p className={styles.banner}>
        <span>No IPOs open for subscription right now.</span>
        <Link href="/ipos" className={styles.link}>
          Upcoming IPOs →
        </Link>
      </p>
    );
  }

  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <h2 className={styles.label}>IPOs open now</h2>
        <Link href="/ipos" className={styles.link}>
          All IPOs →
        </Link>
      </div>

      <ul className={styles.list}>
          {openIpos.slice(0, 5).map((ipo) => (
            <li key={ipo.slug} className={styles.row}>
              <Link href="/ipos" className={styles.name}>
                {ipo.name}
                <span className={styles.tag}>{ipo.category === 'sme' ? 'SME' : 'Mainboard'}</span>
              </Link>
              <span
                className={`${styles.gmp} ${ipo.gmp !== null && ipo.gmp < 0 ? styles.gmpNeg : ''}`}
                aria-label={`${gmp(ipo)} (unofficial grey-market premium, not from any exchange)`}
                title="Unofficial grey-market premium — not from any exchange"
              >
                {gmp(ipo)}
              </span>
              <span className={styles.close}>{closeText(ipo.close_date)}</span>
            </li>
          ))}
      </ul>
    </div>
  );
}
