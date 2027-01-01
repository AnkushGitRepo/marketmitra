import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { DataUnavailable } from '@/components/common/DataUnavailable';
import { CompareToggle } from '@/components/funds/CompareToggle';
import { ConvictionButton } from '@/components/stock/ConvictionButton';
import { FundPeers } from '@/components/funds/FundPeers';
import { FundChartPanel } from '@/components/funds/FundChartPanel';
import { MetricsStrip } from '@/components/funds/MetricsStrip';
import { FundXRayPending, FundXRaySection } from '@/components/funds/FundXRaySection';
import { getUserAiConfig, resolveHasAiKey } from '@/lib/ai/userAiConfig';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getFund, getFundNav, getFundPeers } from '@/lib/funds/api';
import { getFundOrUnavailable } from '@/lib/funds/readFund';
import { formatDate, formatNav } from '@/lib/funds/format';
import { parseSchemeCode } from '@/lib/funds/types';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

interface FundPageProps {
  readonly params: Promise<{ code: string }>;
}

export async function generateMetadata({ params }: FundPageProps): Promise<Metadata> {
  const code = parseSchemeCode((await params).code);
  const fund = code === null ? null : await getFund(code);
  return { title: fund ? `${fund.base_name} · Funds` : 'Fund' };
}

const STALE_NAV_DAYS = 10;

function isNavStale(navDate: string | null): boolean {
  if (!navDate) return false;
  const parsed = Date.parse(navDate);
  return !Number.isNaN(parsed) && Date.now() - parsed > STALE_NAV_DAYS * 86_400_000;
}

export default async function FundPage({ params }: FundPageProps) {
  const code = parseSchemeCode((await params).code);
  if (code === null) notFound();

  const userId = await getCurrentUserId();
  const [fund, navSeries, peerList, hasKey] = await Promise.all([
    getFundOrUnavailable(code),
    getFundNav(code, '1y'),
    getFundPeers(code),
    userId ? resolveHasAiKey(getUserAiConfig(userId)) : Promise.resolve(false),
  ]);
  // A failed side request just leaves that block empty; the fund itself decides whether the page works.
  const nav = navSeries ?? [];
  const peers = peerList ?? [];
  if (fund === null) notFound();
  if (fund === 'unavailable') {
    return (
      <div className={styles.pageRoot}>
        <Link href="/funds" className={styles.back}>← All funds</Link>
        <DataUnavailable>
          <p className={styles.unavailable}>This fund’s data did not load.</p>
        </DataUnavailable>
      </div>
    );
  }

  return (
    <div className={styles.pageRoot}>
      <Link href="/funds" className={styles.back}>← All funds</Link>

      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>{fund.fund_house}</p>
          <h1 className={styles.h1}>{fund.base_name}</h1>
          <div className={styles.badges}>
            <span className={styles.badge}>{fund.sub_category ?? fund.category}</span>
            {fund.sub_category && <span className={styles.badge}>{fund.category}</span>}
            <span className={styles.badge}>{fund.plan === 'direct' ? 'Direct' : 'Regular'} · {fund.option === 'growth' ? 'Growth' : fund.option === 'idcw' ? 'IDCW' : 'Other option'}</span>
            <CompareToggle schemeCode={fund.scheme_code} name={fund.base_name} />
            <ConvictionButton kind="fund" symbol={String(fund.scheme_code)} />
          </div>
        </div>
        <div className={styles.navBox}>
          <p className={styles.nav}>{formatNav(fund.nav)}</p>
          <p className={styles.navDate}>NAV as of {formatDate(fund.nav_date)}</p>
        </div>
      </header>

      {!fund.is_active && (
        <p className={styles.dormant} role="status">
          This scheme has not reported a recent NAV; it may have been merged, wound up or closed. The figures below are from its last
          available data.
        </p>
      )}

      {fund.is_active && isNavStale(fund.nav_date) && (
        <p className={styles.dormant} role="status">
          NAV data is more than {STALE_NAV_DAYS} days old (last updated {formatDate(fund.nav_date)}). Returns and ratios may be out of date.
        </p>
      )}

      {(fund.plan !== 'direct' || fund.option !== 'growth') && fund.ret_1y === null && (
        <p className={styles.ids} role="note">
          Historical return and risk metrics are currently calculated for Direct-Growth plans only.
        </p>
      )}

      <div className={userId ? styles.top : undefined}>
        <FundChartPanel schemeCode={fund.scheme_code} initialSeries={nav} />
        {userId && (
          <Suspense fallback={<FundXRayPending />}>
            <FundXRaySection userId={userId} fund={fund} peers={peers} hasKey={hasKey} />
          </Suspense>
        )}
      </div>
      <MetricsStrip fund={fund} />
      <FundPeers peers={peers} group={fund.peer_group} currentCode={fund.scheme_code} />

      <p className={styles.ids}>
        AMFI scheme code {fund.scheme_code}
        {fund.isin_growth ? ` · ISIN ${fund.isin_growth}` : ''}
        {fund.isin_reinvest ? ` · ${fund.isin_reinvest} (reinvestment)` : ''}
        {fund.metrics_as_of ? ` · Metrics as of ${formatDate(fund.metrics_as_of)}` : ''}
        {fund.factsheet?.as_of ? ` · TER/factsheet as of ${formatDate(fund.factsheet.as_of)} (${fund.factsheet.source})` : ''}
      </p>
      <p className={styles.notice}>
        Past performance does not indicate future returns. This is reference data, not investment advice. NAVs come from AMFI; returns
        and ratios are our own calculation from daily NAV and can differ from a fund house or rating agency.
      </p>
    </div>
  );
}
