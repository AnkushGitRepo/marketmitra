// The X-Ray beside a fund's chart. It reads the signed-in user's holdings, which can be slow, so it is its own
// server component that the page streams in (#692).

import { getFundPeerStats } from '@/lib/funds/api';
import { currentWriteUp } from '@/lib/funds/xrayCache';
import { loadHoldings, xrayInputHash } from '@/lib/funds/xrayServer';
import { buildXray } from '@/lib/funds/xray';
import type { FundDetail, FundSummary } from '@/lib/funds/types';
import { getCachedInsight } from '@/lib/insights';
import { FundXRay } from './FundXRay';
import styles from './FundXRay.module.css';

interface FundXRaySectionProps {
  readonly userId: string;
  readonly fund: FundDetail;
  readonly peers: readonly FundSummary[];
  readonly hasKey: boolean;
}

export async function FundXRaySection({ userId, fund, peers, hasKey }: FundXRaySectionProps) {
  const [holdings, peerStats, cached] = await Promise.all([
    // Holdings that are slow or cannot be read leave the portfolio finding out; the rest still shows.
    loadHoldings(userId).catch(() => null),
    getFundPeerStats(fund.scheme_code).catch(() => null),
    getCachedInsight('fund_xray', String(fund.scheme_code), userId).catch(() => null),
  ]);
  const xray = buildXray(fund, peers, holdings, peerStats);
  // The Mitra write-up is shown only while it was made from these same findings.
  const writeUp = currentWriteUp(cached?.content, xrayInputHash(xray.items));
  return <FundXRay schemeCode={fund.scheme_code} fundName={fund.base_name} items={xray.items} initial={writeUp} hasKey={hasKey} />;
}

/** Holds the card's place while the holdings are read. */
export function FundXRayPending() {
  return (
    <section className={styles.card} aria-busy="true" aria-label="Mitra Fund X-Ray">
      <h2 className={styles.title}>Mitra Fund X-Ray</h2>
      <p className={styles.text}>Checking this fund against your portfolio…</p>
    </section>
  );
}
