import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { DataUnavailable } from '@/components/common/DataUnavailable';
import { CompareAdd } from '@/components/funds/CompareAdd';
import { CompareSummaryCard } from '@/components/funds/CompareSummaryCard';
import { CompareSync } from '@/components/funds/CompareSync';
import { CompareTable } from '@/components/funds/CompareTable';
import { GrowthRace } from '@/components/funds/GrowthRace';
import { getCurrentUserId } from '@/lib/currentUserId';
import { hasExtraCompareCodes, MAX_COMPARE, parseCompareCodes } from '@/lib/funds/compare';
import { portfolioFits, type FundFit } from '@/lib/funds/compareFit';
import { compareSummary } from '@/lib/funds/compareSummary';
import { getFundOrUnavailable } from '@/lib/funds/readFund';
import type { FundDetail } from '@/lib/funds/types';
import { loadHoldings } from '@/lib/funds/xrayServer';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Compare funds' };

type SearchParams = Record<string, string | string[] | undefined>;

interface FittedProps {
  readonly funds: readonly FundDetail[];
  readonly fits: Promise<readonly FundFit[] | null>;
}

// The portfolio fit reads the user's holdings, which can be slow: these two blocks show without it and fill in (#692).
async function FittedSummary({ funds, fits }: FittedProps) {
  return <CompareSummaryCard items={compareSummary(funds, await fits)} />;
}

async function FittedTable({ funds, fits, addSlot }: FittedProps & { readonly addSlot?: ReactNode }) {
  return <CompareTable funds={funds} fits={await fits} addSlot={addSlot} />;
}

export default async function CompareFundsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const raw = (await searchParams).codes;
  const list = Array.isArray(raw) ? (raw[0] ?? null) : (raw ?? null);
  const codes = parseCompareCodes(list);

  const userId = await getCurrentUserId();
  const found = await Promise.all(codes.map((code) => getFundOrUnavailable(code)));
  const funds = found.flatMap((fund): FundDetail[] => (fund && fund !== 'unavailable' ? [fund] : []));
  // null is "no such scheme"; 'unavailable' is "could not ask", which is never reported as a wrong link (#1059).
  const missing = codes.filter((_, i) => found[i] === null);
  const serviceDown = found.includes('unavailable');
  const ready = codes.length >= 2 && !serviceDown && missing.length === 0;

  // Not awaited here. Holdings that cannot be read only leave the fit row out.
  const fits =
    ready && userId
      ? loadHoldings(userId)
          .catch(() => null)
          .then((holdings) => portfolioFits(funds, holdings))
      : null;
  // New funds are searched in the same plan and option as the ones already compared, so the comparison is like for like.
  const first = funds[0];
  const add = (
    <CompareAdd codes={ready ? codes : funds.map((f) => f.scheme_code)} plan={first?.plan ?? 'direct'} option={first?.option ?? 'growth'} />
  );

  const addSlot = funds.length < MAX_COMPARE ? add : undefined;

  return (
    <div className={styles.pageRoot}>
      <Link href="/funds" className={styles.back}>← All funds</Link>
      <div className={styles.titleRow}>
        <div>
          <p className={styles.eyebrow}>Funds · {Math.max(codes.length, funds.length)} of {MAX_COMPARE}</p>
          <h1 className={styles.h1}>Compare funds</h1>
        </div>
        {add}
      </div>

      {hasExtraCompareCodes(list) && (
        <p className={styles.intro} role="status">
          Only the first {MAX_COMPARE} funds in this link are compared.
        </p>
      )}

      {codes.length < 2 ? (
        <p className={styles.empty}>
          Add a fund with the button above, or pick funds on the <Link href="/funds">screener</Link>. A link looks like{' '}
          <code>/funds/compare?codes=122639,149329</code>. Up to {MAX_COMPARE} funds fit.
        </p>
      ) : serviceDown ? (
        <DataUnavailable>
          <p className={styles.empty}>The mutual fund data did not load.</p>
        </DataUnavailable>
      ) : missing.length > 0 ? (
        <p className={styles.empty}>No mutual fund with scheme code {missing.join(', ')}. Check the link, or pick funds on the <Link href="/funds">screener</Link>.</p>
      ) : (
        <>
          {fits ? (
            <Suspense fallback={<CompareSummaryCard items={compareSummary(funds, null)} />}>
              <FittedSummary funds={funds} fits={fits} />
            </Suspense>
          ) : (
            <CompareSummaryCard items={compareSummary(funds, null)} />
          )}
          {/* Remounts when the funds change, so a new fund never shows the previous funds' chart. */}
          <GrowthRace key={codes.join(',')} funds={funds.map((f) => ({ code: f.scheme_code, name: f.base_name }))} />
          {new Set(funds.map((f) => `${f.plan}/${f.option}`)).size > 1 && (
            <p className={styles.intro}>
              These funds are not all the same plan and option, so costs and returns are not like for like (a Regular plan
              charges more than the Direct plan of the same fund).
            </p>
          )}
          <p className={styles.intro}>
            The best figure in each row is marked. A tie, or a figure only one fund has, is not marked. A young fund shows a
            dash for any period longer than its history.
          </p>
          {fits ? (
            <Suspense fallback={<CompareTable funds={funds} fits={null} addSlot={addSlot} />}>
              <FittedTable funds={funds} fits={fits} addSlot={addSlot} />
            </Suspense>
          ) : (
            <CompareTable funds={funds} fits={null} addSlot={addSlot} />
          )}
          <CompareSync items={funds.map((f) => ({ scheme_code: f.scheme_code, name: f.base_name }))} />
        </>
      )}

      <p className={styles.notice}>
        Past performance does not indicate future returns. This is reference data, not investment advice. Returns and ratios
        are our own calculation from the daily NAV AMFI publishes.
      </p>
    </div>
  );
}
