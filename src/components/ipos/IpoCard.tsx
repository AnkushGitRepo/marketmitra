'use client';

import dynamic from 'next/dynamic';
import type { CachedIpoBrief } from '@/lib/ai/ipoBriefCache';
import { useState } from 'react';
import type { Ipo } from '@/lib/dashboard/iposApi';
import { ipoPhase } from '@/lib/dashboard/ipoFilters';
import { gmpView, ipoBadge, issueSizeText, lotText, priceText, subscriptionBreakdown, subscriptionView, timeline } from '@/lib/dashboard/ipoView';
import { IpoTimeline } from './IpoTimeline';
import styles from './IpoCard.module.css';

// Loaded on first expand so brief card, odds and conviction stay out of the initial /ipos bundle (#698).
const IpoDetails = dynamic(() => import('./IpoDetails').then((m) => m.IpoDetails), { ssr: false });

interface IpoCardProps {
  readonly ipo: Ipo;
  /** Today's date in India (YYYY-MM-DD). */
  readonly today: string;
  readonly aiKeyAvailable: boolean;
  /** The stored brief content for this IPO, if one was generated before. */
  readonly brief?: CachedIpoBrief | null;
}

/** One IPO with the numbers a retail investor decides on visible at once: GMP, status, price, lot, size, subscription, timeline. */
export function IpoCard({ ipo, today, aiKeyAvailable, brief = null }: IpoCardProps) {
  const [open, setOpen] = useState(false);
  const badge = ipoBadge(ipo, today);
  const gmp = gmpView(ipo);
  const sub = subscriptionView(ipo);
  const categories = subscriptionBreakdown(ipo);
  // The premium is a pre-listing signal: once an IPO has listed it no longer applies.
  const showGmp = ipoPhase(ipo, today) !== 'listed';

  return (
    <li className={styles.card}>
      <div className={styles.head}>
        <div className={styles.title}>
          <h3 className={styles.name}>{ipo.name}</h3>
          <div className={styles.badges}>
            <span className={styles.type}>{ipo.category === 'sme' ? 'SME' : 'Mainboard'}</span>
            <span className={`${styles.status} ${styles[`status_${badge.tone}`]}`}>{badge.label}</span>
          </div>
        </div>
        {showGmp && (
          <span
            className={`${styles.gmp} ${styles[`gmp_${gmp.tone}`]}`}
            aria-label={`${gmp.text} (unofficial grey-market premium, not from any exchange)`}
            title="Unofficial grey-market premium: not from any exchange"
          >
            {gmp.text}
          </span>
        )}
      </div>

      <dl className={styles.stats}>
        <div>
          <dt>Issue price</dt>
          <dd>{priceText(ipo)}</dd>
        </div>
        <div>
          <dt>Lot size</dt>
          <dd>{lotText(ipo)}</dd>
        </div>
        <div>
          <dt>Issue size</dt>
          <dd>{issueSizeText(ipo)}</dd>
        </div>
        <div>
          <dt>Subscribed</dt>
          <dd className={sub.tone === 'over' ? styles.over : sub.tone === 'under' ? styles.under : ''}>{sub.text}</dd>
          {categories.length > 0 && (
            <dd className={styles.categories} title="Subscription by investor category, latest bidding day. Estimated allotment odds are in the details.">
              {categories.map((c) => (
                <span key={c.label} className={styles.category}>
                  {c.label} <b>{c.text}</b>
                </span>
              ))}
            </dd>
          )}
        </div>
      </dl>

      <div className={styles.foot}>
        <IpoTimeline milestones={timeline(ipo, today)} />
        <button
          type="button"
          className={styles.more}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={`ipo-details-${ipo.slug}`}
          aria-label={`${open ? 'Hide' : 'Show'} details and alerts for ${ipo.name}`}
        >
          {open ? 'Hide details' : 'Details & alerts'} <span aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
      </div>

      {open && (
        <div id={`ipo-details-${ipo.slug}`} role="region" aria-label={`Details for ${ipo.name}`}>
          <IpoDetails ipo={ipo} aiKeyAvailable={aiKeyAvailable} brief={brief} />
        </div>
      )}
    </li>
  );
}
