'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { UncoveredHoldings } from '@/components/alerts/UncoveredHoldings';
import { AllocationCard } from '@/components/portfolio/AllocationCard';
import { HoldingsSection } from '@/components/portfolio/HoldingsSection';
import { PortfolioNews } from '@/components/portfolio/PortfolioNews';
import { PortfolioHero } from '@/components/portfolio/PortfolioHero';
import { PortfolioImportFeedback, usePortfolioImport } from '@/components/portfolio/PortfolioImportControl';
import { RiskCopilotCard } from '@/components/portfolio/RiskCopilotCard';
import { useMask } from '@/lib/dashboard/MaskContext';
import type { EnrichedHolding } from '@/lib/dashboard/enrichedHoldings';
import type { PricePeriod } from '@/lib/dashboard/fundamentalsApi';
import type { RangeSeries } from '@/lib/dashboard/chartMath';
import type { PeakSincePurchase } from '@/lib/portfolio/peak';
import type { NewsItem } from '@/lib/dashboard/newsApi';
import { portfolioTotals } from '@/lib/portfolio/portfolioMetrics';
import { AddHoldingForm } from './AddHoldingForm';
import styles from './page.module.css';
import { holdingPl, holdingValue } from '@/lib/portfolio/valuation';

interface PortfolioPageClientProps {
  holdings: EnrichedHolding[];
  history: Record<PricePeriod, RangeSeries>;
  /** Nifty 50 closes aligned to each range's dates; empty when unavailable. */
  benchmark: Record<PricePeriod, (number | null)[]>;
  news: NewsItem[];
  /** Estimated value of physical metals, for the allocation donut. */
  metalsValue: number;
  /** Peak since purchase per holding id; only holdings with a purchase date have one. */
  peaks: Record<string, PeakSincePurchase>;
  /** The single-stock limit from the chosen risk profile (ADR 0075); null when none was chosen. */
  maxPositionPct: number | null;
}

function exportCsv(holdings: EnrichedHolding[]) {
  const header = ['Symbol', 'Quantity', 'Avg Price', 'LTP', 'Value', 'Unrealized P&L'];
  const rows = holdings.map((h) => {
    const value = holdingValue(h) ?? '';
    const pl = holdingPl(h) ?? '';
    return [h.symbol, h.quantity, h.avgPrice, h.ltp ?? '', value, pl].join(',');
  });
  const csv = [header.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'marketmitra-holdings.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function PortfolioPageClient({ holdings, history, benchmark, news, peaks, metalsValue, maxPositionPct }: PortfolioPageClientProps) {
  const router = useRouter();
  const { masked } = useMask();
  const [showAddForm, setShowAddForm] = useState(holdings.length === 0);
  const importer = usePortfolioImport();

  const finishImport = () => {
    importer.dismissPreview();
    router.refresh();
  };

  if (holdings.length === 0) {
    return (
      <div className={styles.pageRoot}>
        <div className={styles.headRow}>
          <div>
            <p className={styles.eyebrow}>Your holdings</p>
            <h1 className={styles.h1}>Portfolio</h1>
          </div>
          <div className={styles.headActions}>
            {importer.fileInput}
            <button type="button" className={styles.btnSecondary} onClick={importer.openPicker} disabled={importer.reading}>
              {importer.reading ? 'Reading…' : 'Import file'}
            </button>
          </div>
        </div>
        <PortfolioImportFeedback
          reading={importer.reading}
          error={importer.error}
          preview={importer.preview}
          onDone={finishImport}
          onDismissError={importer.clearError}
          wrapClassName={styles.importPanel}
          noteClassName={styles.chartSub}
          errorClassName={styles.importErrorRow}
          dismissClassName={styles.importDismiss}
        />
        <div className={styles.emptyCard}>
          <p className={styles.emptyTitle}>No holdings yet</p>
          <p className={styles.chartSub}>
            Add your first position below, or tap Import file to upload a CSV or Excel sheet (no AI key needed), PDF, DOCX, or screenshot.
          </p>
          <AddHoldingForm onDone={() => router.refresh()} />
        </div>
      </div>
    );
  }

  const totals = portfolioTotals(holdings);

  return (
    <div className={styles.pageRoot}>
      <div className={styles.headRow}>
        <div>
          <p className={styles.eyebrow}>Your holdings · live prices</p>
          <h1 className={styles.h1}>Portfolio</h1>
        </div>
        <div className={styles.headActions}>
          {importer.fileInput}
          <button type="button" className={styles.btnSecondary} onClick={importer.openPicker} disabled={importer.reading}>
            {importer.reading ? 'Reading…' : 'Import file'}
          </button>
          <button type="button" className={styles.btnSecondary} onClick={() => exportCsv(holdings)}>
            Export CSV
          </button>
          <button type="button" className={styles.btnPrimary} onClick={() => setShowAddForm((s) => !s)}>
            {showAddForm ? 'Cancel' : 'Add position'}
          </button>
        </div>
      </div>

      <PortfolioImportFeedback
        reading={importer.reading}
        error={importer.error}
        preview={importer.preview}
        onDone={finishImport}
        onDismissError={importer.clearError}
        wrapClassName={styles.importPanel}
        noteClassName={styles.chartSub}
        errorClassName={styles.importErrorRow}
        dismissClassName={styles.importDismiss}
      />

      {showAddForm && <AddHoldingForm onDone={() => setShowAddForm(false)} />}

      {/* The blocks share one rhythm: the stack's gap is the only spacing between them. */}
      <div className={styles.stack}>
        <UncoveredHoldings refreshKey={holdings.map((h) => h.symbol).join()} />
        <PortfolioHero totals={totals} history={history} benchmark={benchmark} masked={masked} />

        <div className={styles.macroGrid}>
          <AllocationCard holdings={holdings} metals={metalsValue} />
          <RiskCopilotCard holdings={holdings} maxPositionPct={maxPositionPct} />
        </div>

        <HoldingsSection holdings={holdings} totalValue={totals.totalValue} masked={masked} news={news} peaks={peaks} />

        <section aria-label="News for your holdings">
          <div className={styles.sectionHeadRow}>
            <h2 className={styles.h2}>News for your holdings</h2>
            <Link href="/news" className={styles.btnSecondary}>
              View all news
            </Link>
          </div>
          <div className={styles.newsCard}>
            <PortfolioNews items={news} holdings={holdings} />
          </div>
        </section>
      </div>
    </div>
  );
}
