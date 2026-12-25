'use client';

import { useState } from 'react';
import { PillTabs } from './PillTabs';
import { LineChart } from './LineChart';
import { formatInr } from '@/lib/dashboard/format';
import { compactInr } from '@/lib/dashboard/chartGeometry';
import type { RangeSeries } from '@/lib/dashboard/chartMath';
import type { PricePeriod } from '@/lib/dashboard/fundamentalsApi';
import { computeHero } from '@/lib/dashboard/heroMetrics';
import { ReturnBadge } from './ReturnBadge';
import { HERO_RANGES, HERO_RANGE_LABELS, seriesForRange, type HeroRange } from '@/lib/dashboard/heroRanges';
import { historyGapNote } from '@/lib/dashboard/portfolioSeries';
import styles from './HeroPortfolioCard.module.css';

interface HeroPortfolioCardProps {
  readonly totalValue: number;
  readonly invested: number;
  readonly investedPriced?: number;
  readonly todayChange: number;
  readonly todayKnown?: boolean;
  /** Holdings with no price right now: left out of the value, so the card says so. */
  readonly unpricedCount?: number;
  readonly history: Record<PricePeriod, RangeSeries>;
  readonly masked: boolean;
}

/** One card for the whole portfolio story: value, today's P&L, total return, and the chart with its timeframes. */
export function HeroPortfolioCard({ totalValue, invested, investedPriced, todayChange, todayKnown, unpricedCount = 0, history, masked }: HeroPortfolioCardProps) {
  const [range, setRange] = useState<HeroRange>('1y');
  const metrics = computeHero({ totalValue, invested, investedPriced, todayChange, todayKnown });
  const series = seriesForRange(history, range);
  const gapNote = historyGapNote(series.gaps);

  return (
    <section className={styles.card} aria-label="Portfolio performance">
      <div className={styles.head}>
        <div className={styles.headMain}>
          <div className={styles.topRow}>
            <p className={styles.label}>Portfolio value</p>
            <span className={styles.investedPill}>
              Invested <strong>{formatInr(invested, 0, masked)}</strong>
            </span>
          </div>
          <p className={styles.value}>{unpricedCount > 0 && totalValue === 0 ? '—' : formatInr(totalValue, 0, masked)}</p>
          {unpricedCount > 0 && (
            <p className={styles.gapNote}>
              {unpricedCount === 1 ? '1 holding has' : `${unpricedCount} holdings have`} no price right now and {unpricedCount === 1 ? 'is' : 'are'} left out of this value.
            </p>
          )}
          <div className={styles.badges}>
            <ReturnBadge label="Today" figure={metrics.today} masked={masked} />
            <ReturnBadge label="Total return" shortLabel="Total" figure={metrics.total} masked={masked} />
          </div>
        </div>
        <div className={styles.tabs}>
          <PillTabs options={HERO_RANGES} value={range} onChange={setRange} labels={HERO_RANGE_LABELS} />
        </div>
      </div>

      {series.v.length > 1 ? (
        <LineChart series={series} height={240} formatValue={(v) => formatInr(v, 0, masked)} formatAxis={masked ? () => '•••' : compactInr} showStats masked={masked} ariaLabel={`Portfolio value chart, ${HERO_RANGE_LABELS[range]}`} />
      ) : (
        <p className={styles.empty}>Not enough price history yet for this range.</p>
      )}
      {series.v.length > 1 ? <p className={styles.gapNote}>Past values use what you hold today, not your transaction history.</p> : null}
      {gapNote ? <p className={styles.gapNote}>{gapNote}</p> : null}
    </section>
  );
}
