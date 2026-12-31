import type { Metadata } from 'next';
import { getCurrentUserId } from '@/lib/currentUserId';
import { loadEnrichedHoldings } from '@/lib/dashboard/enrichedHoldings';
import { getPortfolioValueHistories } from '@/lib/dashboard/portfolioHistory';
import { fetchIndexHistory } from '@/lib/dashboard/yahooQuote';
import { slicePricesByPeriod } from '@/lib/dashboard/pricePeriods';
import { alignToDates } from '@/lib/portfolio/compare';
import type { PricePeriod } from '@/lib/dashboard/fundamentalsApi';
import { listBullion } from '@/lib/bullion/store';
import { valueBullion } from '@/lib/bullion/value';
import { getCommodities } from '@/lib/commodities/getCommodities';

import { listHoldings } from '@/lib/holdings';
import { DATA_SERVICE_CONCURRENCY, mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { getPricesForReader } from '@/lib/dashboard/readerPrices';
import { listPurchaseDates } from '@/lib/tax/dates';
import { peakSincePurchase, type PeakSincePurchase } from '@/lib/portfolio/peak';
import { getNews } from '@/lib/dashboard/newsApi';
import { RISK_PROFILES } from '@/lib/onboarding/profiles';
import { getPreferences } from '@/lib/preferences/store';
import { PortfolioPageClient } from './PortfolioPageClient';
import styles from './page.module.css';

export const metadata: Metadata = {
  title: 'Portfolio',
  description: 'Your holdings, live value, allocation, and unrealised P&L.',
};

export const dynamic = 'force-dynamic';

export default async function PortfolioPage() {
  const userId = await getCurrentUserId();

  if (!userId) {
    return (
      <div className={styles.pageRoot}>
        <p className={styles.chartSub}>Sign in to see your portfolio.</p>
      </div>
    );
  }

  // Everything starts now. Only the value history and the news need to know what is held, and neither needs the quotes.
  const stored = listHoldings(userId);
  const held = stored.catch(() => []); // a failed read shows as no holdings, as before
  const [loaded, prefs, historyByPeriod, niftyHistory, bullionEntries, commodities, purchaseDates, news] = await Promise.all([
    loadEnrichedHoldings(userId, stored),
    getPreferences(userId),
    held.then((rows) => getPortfolioValueHistories(rows.map((h) => ({ symbol: h.symbol, quantity: h.quantity })))),
    fetchIndexHistory('NIFTY 50', '5y'),
    // Physical metals (#454) are optional context, so a failure just means no slice.
    listBullion(userId).catch(() => []),
    getCommodities().catch(() => null),
    listPurchaseDates(userId).catch(() => ({}) as Record<string, string>),
    // News scoped to the holdings actually in this portfolio: the same `getNews()` the News page's "My holdings" filter
    // uses, just always on here since this whole page is holdings-scoped.
    held.then((rows) => {
      const symbols = [...new Set(rows.map((h) => h.symbol.toUpperCase()))];
      return symbols.length > 0 ? getNews({ symbols, limit: 8, deferRefresh: true }) : null;
    }),
  ]);
  const holdings = loaded ?? [];
  const profile = prefs.onboarding.riskProfile;

  // Nifty 50 closes lined up with each range's dates, so the chart compares like with like (null = no data, the overlay hides).
  const benchmark = Object.fromEntries(
    (Object.keys(historyByPeriod) as PricePeriod[]).map((period) => {
      const dates = historyByPeriod[period].d ?? [];
      const closes = slicePricesByPeriod(niftyHistory, period).flatMap((p) => (p.close === null ? [] : [{ date: p.trade_date, close: Number(p.close) }]));
      return [period, closes.length > 1 ? alignToDates(dates, closes) : []];
    })
  ) as Record<PricePeriod, (number | null)[]>;

  // An estimated value of physical metals for the allocation donut.
  const metalsValue = bullionEntries.length > 0 ? valueBullion(bullionEntries, commodities).totalValue : 0;

  // Peak since purchase: only for holdings with a purchase date, from real daily closes. The value history above already
  // read the same 5-year prices, so these are shared with it. A failed lookup just leaves that holding without a peak,
  // and so does a history that is not current: a later, higher close would be missing from it (#1069).
  const peakEntries = await mapWithConcurrency(holdings, DATA_SERVICE_CONCURRENCY, async (h) => {
    const date = purchaseDates[h.id];
    if (!date) return null;
    const { rows, state } = await getPricesForReader(h.symbol, '5y');
    return [h.id, state === 'current' ? peakSincePurchase(rows, date, h.ltp) : null] as const;
  });
  const peaks = Object.fromEntries(peakEntries.filter((e): e is readonly [string, PeakSincePurchase] => e !== null && e[1] !== null));

  return (
    <PortfolioPageClient
      holdings={holdings}
      history={historyByPeriod}
      benchmark={benchmark}
      peaks={peaks}
      news={news?.items ?? []}
      metalsValue={metalsValue}
      maxPositionPct={profile ? RISK_PROFILES[profile].maxPositionPct : null}
    />
  );
}
