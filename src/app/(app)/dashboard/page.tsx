import type { Metadata } from 'next';
import { getCurrentUserId } from '@/lib/currentUserId';
import { loadEnrichedHoldings } from '@/lib/dashboard/enrichedHoldings';
import { settle } from '@/lib/dashboard/settle';
import { getPortfolioValueHistories } from '@/lib/dashboard/portfolioHistory';
import { getIndices } from '@/lib/dashboard/fundamentalsApi';
import { getIpos } from '@/lib/dashboard/iposApi';
import { getTopMovers } from '@/lib/dashboard/quotes';
import { getScreenerFacets } from '@/lib/dashboard/screener';
import { getTopHistoricalSips } from '@/lib/dashboard/stockSip';
import { getUserAiConfig, resolveHasAiKey } from '@/lib/ai/userAiConfig';
import { getCachedInsight } from '@/lib/insights';
import { listRecentAlerts } from '@/lib/notifications/store';
import { DashboardPageClient } from './DashboardPageClient';

export const metadata: Metadata = {
  title: 'Dashboard',
  description: 'Your holdings, today’s movers, and market indices at a glance.',
};

export const dynamic = 'force-dynamic';

const ALERT_WINDOW_MS = 7 * 86_400_000;
const ALERT_LIMIT = 10;
const alertsSince = (): Date => new Date(Date.now() - ALERT_WINDOW_MS);
const EMPTY_SERIES = { v: [], l: [] };
const EMPTY_HISTORY = { '1mo': EMPTY_SERIES, '6mo': EMPTY_SERIES, '1y': EMPTY_SERIES, '5y': EMPTY_SERIES };

export default async function DashboardPage() {
  const userId = await getCurrentUserId();

  // Everything that does not depend on the holdings starts now, so it runs while the holdings and their quotes load.
  const independent = Promise.all([
    settle(getIndices(), null, 'dashboard:indices'),
    settle(getTopMovers(), { gainers: [], losers: [] }, 'dashboard:movers'),
    settle(getIpos('open'), [], 'dashboard:ipos'),
    userId
      ? settle(listRecentAlerts(userId, alertsSince(), ALERT_LIMIT), [], 'dashboard:alerts')
      : Promise.resolve([]),
    userId ? settle(resolveHasAiKey(getUserAiConfig(userId)), false, 'dashboard:ai-key') : Promise.resolve(false),
    userId ? getCachedInsight('portfolio', 'portfolio', userId).catch(() => null) : Promise.resolve(null),
    settle(getTopHistoricalSips({ tenure: '5Y', limit: 5 }), [], 'dashboard:sips'),
    settle(getScreenerFacets(undefined, 'mainboard'), { sectors: [], industries: [] }, 'dashboard:facets'),
  ]);

  const loaded = userId ? await loadEnrichedHoldings(userId) : [];
  const holdings = loaded ?? [];
  const positions = holdings.map((h) => ({ symbol: h.symbol, quantity: h.quantity }));
  const [history, [indices, movers, openIpos, alerts, hasKey, cachedInsight, topStockSips, facets]] = await Promise.all([
    settle(getPortfolioValueHistories(positions), EMPTY_HISTORY, 'dashboard:history'),
    independent,
  ]);

  return (
    <DashboardPageClient
      holdings={holdings}
      holdingsFailed={loaded === null}
      history={history}
      indices={indices ?? []}
      gainers={movers.gainers}
      losers={movers.losers}
      openIpos={openIpos}
      alerts={alerts}
      now={new Date()}
      hasAiKey={hasKey}
      insight={cachedInsight?.content ?? null}
      insightGeneratedAt={cachedInsight?.generatedAt.toISOString() ?? null}
      topStockSips={topStockSips}
      sipSectors={facets.sectors}
    />
  );
}
