'use client';

import Link from 'next/link';
import { BRIEF_MAX_AGE_MS } from '@/lib/ai/briefAge';
import { HeroPortfolioCard } from '@/components/dashboard-charts/HeroPortfolioCard';
import { IndexStrip } from '@/components/dashboard-charts/IndexStrip';
import { MoverPanel } from '@/components/dashboard-charts/MoverPanel';
import { IpoOpenCard } from '@/components/dashboard-charts/IpoOpenCard';
import { CriticalAlertsCard } from '@/components/dashboard-charts/CriticalAlertsCard';
import { HistoricalStockSipCard } from '@/components/dashboard-charts/HistoricalStockSipCard';
import type { StockSipRow } from '@/lib/screener/sipSchema';
import { StructuredBriefCard } from '@/components/dashboard-charts/StructuredBriefCard';
import { useMask } from '@/lib/dashboard/MaskContext';
import type { IndexQuoteOut, PricePeriod } from '@/lib/dashboard/fundamentalsApi';
import type { Ipo } from '@/lib/dashboard/iposApi';
import type { Mover } from '@/lib/dashboard/quotes';
import type { EnrichedHolding } from '@/lib/dashboard/enrichedHoldings';
import type { RangeSeries } from '@/lib/dashboard/chartMath';
import type { Notification } from '@/lib/notifications/types';
import { portfolioTotals } from '@/lib/portfolio/portfolioMetrics';
import styles from './page.module.css';

interface DashboardPageClientProps {
  holdings: EnrichedHolding[];
  /** True when the holdings could not be read, so the empty state must not say there are none. */
  holdingsFailed: boolean;
  history: Record<PricePeriod, RangeSeries>;
  indices: IndexQuoteOut[];
  gainers: Mover[];
  losers: Mover[];
  /** Null when the list could not be read. */
  openIpos: Ipo[] | null;
  alerts: Notification[];
  now: Date;
  hasAiKey: boolean;
  insight: string | null;
  insightGeneratedAt: string | null;
  topStockSips: StockSipRow[] | null;
  sipSectors: string[];
  sipSectorsUnavailable?: boolean;
}

export function DashboardPageClient({
  holdings,
  holdingsFailed,
  history,
  indices,
  gainers,
  losers,
  openIpos,
  alerts,
  now,
  hasAiKey,
  insight,
  insightGeneratedAt,
  topStockSips,
  sipSectors,
  sipSectorsUnavailable,
}: DashboardPageClientProps) {
  const { masked } = useMask();

  const totals = portfolioTotals(holdings);

  return (
    <div className={styles.pageRoot}>
      <div className={styles.headRow}>
        <div>
          <p className={styles.eyebrow}>Market data</p>
          <h1 className={styles.h1}>Dashboard</h1>
        </div>
        <div className={styles.headActions}>
          <Link href="/portfolio" className={styles.btnSecondary}>
            Manage holdings
          </Link>
        </div>
      </div>

      <IndexStrip indices={indices} />

      {/* Wrappers become 70/30 columns on desktop; on phones `display: contents` lets `order` interleave their children. */}
      <div className={styles.layout}>
        <div className={styles.mainCol}>
          {holdingsFailed ? (
            <div className={styles.emptyPortfolioCard} role="status">
              <p className={styles.emptyTitle}>Couldn&rsquo;t load your holdings</p>
              <p className={styles.statSub}>This is a loading problem, not an empty portfolio. Reload the page to try again.</p>
            </div>
          ) : holdings.length === 0 ? (
            <div className={styles.emptyPortfolioCard}>
              <p className={styles.emptyTitle}>No holdings yet</p>
              <p className={styles.statSub}>Add a position on the Portfolio page to see its value and P&amp;L here.</p>
              <Link href="/portfolio" className={styles.btnPrimary}>
                Add your first holding
              </Link>
            </div>
          ) : (
            <div className={styles.heroSlot}>
              <HeroPortfolioCard
                totalValue={totals.totalValue}
                invested={totals.invested}
                investedPriced={totals.investedPriced}
                todayChange={totals.todayChange}
                todayKnown={totals.todayKnown}
                unpricedCount={totals.unpricedCount}
                history={history}
                masked={masked}
              />
            </div>
          )}
          <div className={styles.moverGrid}>
            <MoverPanel title="Top gainers · large caps" rows={gainers} />
            <MoverPanel title="Top losers · large caps" rows={losers} />
          </div>
          <div className={styles.sipSlot}>
            <HistoricalStockSipCard initialRows={topStockSips} sectors={sipSectors} sectorsUnavailable={sipSectorsUnavailable} />
          </div>
        </div>

        <aside className={styles.sideCol}>
          <div className={styles.alertsSlot}>
            <CriticalAlertsCard items={alerts} now={now} />
          </div>
          <div className={styles.briefSlot}>
            <StructuredBriefCard
              surface="dashboard"
              title="AI Daily Brief"
              endpoint="/api/insights/portfolio"
              initial={insight}
              generatedAt={insightGeneratedAt}
              maxAgeMs={BRIEF_MAX_AGE_MS.portfolio}
              hasKey={hasAiKey}
              emptyText="No brief yet. Ask Mitra for today's return driver, exposure and risk trigger."
              noKeyText="to get a three-point brief of what moved your portfolio. MarketMitra charges nothing for it."
              chatPrompt="Walk me through what moved my portfolio today and which holdings matter most."
            />
          </div>
          <div className={styles.ipoSlot}>
            <IpoOpenCard openIpos={openIpos} />
          </div>
        </aside>
      </div>
    </div>
  );
}
