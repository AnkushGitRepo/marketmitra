import type { Metadata } from 'next';
import Link from 'next/link';
import { BullionView } from '@/components/markets/BullionView';
import { getCommodities } from '@/lib/commodities/getCommodities';
import { StructuredBriefCard } from '@/components/dashboard-charts/StructuredBriefCard';
import { IndexStrip } from '@/components/dashboard-charts/IndexStrip';
import { Heatmap } from '@/components/markets/Heatmap';
import { BreadthCard } from '@/components/markets/BreadthCard';
import { SectorPerformanceCard } from '@/components/markets/SectorPerformanceCard';
import { ConvictionBoard } from '@/components/markets/ConvictionBoard';
import { WatchlistPanel } from '@/components/markets/WatchlistPanel';
import { listEntries } from '@/lib/conviction/store';
import { entryKey } from '@/lib/conviction/board';
import { ipoBoardLine } from '@/lib/conviction/ipoEntry';
import { getIpos } from '@/lib/dashboard/iposApi';
import { getFund } from '@/lib/funds/api';
import { peFromRatios } from '@/lib/stock/pe';
import { listNotes } from '@/lib/notes/userNotes';
import { DataUnavailable } from '@/components/common/DataUnavailable';
import { getUserAiConfig, resolveHasAiKey } from '@/lib/ai/userAiConfig';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getIndices, getPrices, getRatios } from '@/lib/dashboard/fundamentalsApi';
import { getQuotes, type Quote } from '@/lib/dashboard/quotes';
import { BRIEF_MAX_AGE_MS } from '@/lib/ai/briefAge';
import { getCachedInsight } from '@/lib/insights';
import { getMarketOverview } from '@/lib/markets/marketOverview';
import { listHoldings } from '@/lib/holdings';
import { listWishlists, type UserWishlist } from '@/lib/wishlists/userWishlists';
import styles from './page.module.css';

export const metadata: Metadata = {
  title: 'Markets',
  description: 'Indices, market breadth, sector performance and your watchlists.',
};

export const dynamic = 'force-dynamic';

/** Rows with a trend line. Bounded so a huge watchlist cannot fan out into dozens of price requests. */
const MAX_SPARKLINES = 40;

async function recentCloses(symbol: string): Promise<readonly number[] | null> {
  const points = await getPrices(symbol, '1mo').catch(() => null);
  if (!points) return null;
  const closes = points.map((p) => (p.close === null ? NaN : Number(p.close))).filter((c) => Number.isFinite(c));
  return closes.length >= 2 ? closes.reverse() : null; // the API returns newest first
}

function ViewTabs({ active }: { readonly active: 'equities' | 'bullion' }) {
  return (
    <nav className={styles.viewTabs} aria-label="Markets view">
      <Link href="/markets" className={`${styles.viewTab} ${active === 'equities' ? styles.viewTabActive : ''}`} aria-current={active === 'equities' ? 'page' : undefined}>Equities</Link>
      <Link href="/markets?view=bullion" className={`${styles.viewTab} ${active === 'bullion' ? styles.viewTabActive : ''}`} aria-current={active === 'bullion' ? 'page' : undefined}>Bullion &amp; ETFs</Link>
    </nav>
  );
}

const isStockEntry = (e: { kind?: string }): boolean => e.kind === undefined || e.kind === 'stock';

export default async function MarketsPage({ searchParams }: { readonly searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  if (view === 'bullion') {
    const commodities = await getCommodities().catch(() => null);
    return (
      <div className={styles.pageRoot}>
        <div className={styles.head}>
          <p className={styles.eyebrow}>Gold, silver and platinum</p>
          <h1 className={styles.h1}>Markets</h1>
        </div>
        <ViewTabs active="bullion" />
        <BullionView data={commodities} />
      </div>
    );
  }

  const userId = await getCurrentUserId();

  let watchlists: UserWishlist[] = [];
  if (userId) {
    try {
      watchlists = await listWishlists(userId);
    } catch {
      // Mongo unreachable: render the shell with no watchlists rather than 500.
    }
  }

  // Holdings form a managed list; if they cannot be read the other lists still render.
  const holdings = userId ? await listHoldings(userId).catch(() => []) : [];

  // Conviction board: entries and the notes a thesis can link to. Either failing leaves the rest of the page intact.
  const [convictionEntries, userNotes] = userId
    ? await Promise.all([listEntries(userId).catch(() => []), listNotes(userId).catch(() => [])])
    : [[], []];

  const allSymbols = Array.from(
    new Set([
      ...watchlists.flatMap((w) => w.symbols),
      ...holdings.map((h) => h.symbol),
      // Only stocks are quoted: a scheme code or an IPO slug must never be looked up as a symbol.
      ...convictionEntries.filter(isStockEntry).map((e) => e.symbol),
    ])
  );
  const [indices, overview, quoteList, sparkEntries, hasKey, cachedPulse] = await Promise.all([
    getIndices(),
    getMarketOverview(),
    allSymbols.length > 0 ? getQuotes(allSymbols) : Promise.resolve<Quote[]>([]),
    Promise.all(allSymbols.slice(0, MAX_SPARKLINES).map(async (s) => [s, await recentCloses(s)] as const)),
    userId ? resolveHasAiKey(getUserAiConfig(userId)) : Promise.resolve(false),
    userId ? getCachedInsight('market', 'market', userId).catch(() => null) : Promise.resolve(null),
  ]);
  const quotes = Object.fromEntries(quoteList.map((q) => [q.symbol, q]));
  // Funds on the board are priced by their stored daily NAV, never by a stock quote.
  const boardFunds = await Promise.all(
    convictionEntries.filter((e) => e.kind === 'fund').map(async (e) => ({ key: entryKey(e), fund: await getFund(Number(e.symbol)) }))
  );
  const boardIpoList = convictionEntries.some((e) => e.kind === 'ipo') ? await getIpos() : [];
  const ipoLines = Object.fromEntries(
    convictionEntries
      .filter((e) => e.kind === 'ipo')
      .map((e) => [entryKey(e), ipoBoardLine(boardIpoList.find((i) => i.slug === e.symbol))] as const)
  );
  const convictionPrices = {
    ...Object.fromEntries(quoteList.map((q) => [q.symbol, q.price])),
    ...Object.fromEntries(boardFunds.map(({ key, fund }) => [key, fund?.nav ?? undefined])),
  };
  const navDates = Object.fromEntries(boardFunds.map(({ key, fund }) => [key, fund?.nav_date ?? null]));
  const convictionPes = Object.fromEntries(
    await Promise.all(
      convictionEntries
        .filter((e) => e.maxPe !== null)
        .map(async (e) => [e.symbol, peFromRatios(await getRatios(e.symbol)) ?? undefined] as const)
    )
  );
  const sparks = Object.fromEntries(
    sparkEntries.flatMap(([symbol, closes]) => (closes ? [[symbol, closes] as const] : []))
  );

  return (
    <div className={styles.pageRoot}>
      <div className={styles.head}>
        <p className={styles.eyebrow}>Live market data</p>
        <h1 className={styles.h1}>Markets</h1>
      </div>
      <ViewTabs active="equities" />

      <div className={styles.grid}>
        <div className={styles.indices}>
          {indices && indices.length > 0 ? (
            <IndexStrip indices={indices} showMarketsLink={false} />
          ) : (
            <DataUnavailable>Index data is temporarily unavailable. The data service may be offline.</DataUnavailable>
          )}
        </div>

        <div className={styles.breadth}>
          <BreadthCard breadth={overview.breadth} />
        </div>

        <div className={styles.heatmap}>
          <Heatmap hasHoldings={holdings.length > 0} />
        </div>

        <div className={styles.column}>
          {userId ? (
            <WatchlistPanel watchlists={watchlists} quotes={quotes} sparks={sparks} holdings={holdings} />
          ) : (
            <p className={styles.eyebrow}>Sign in to build your own watchlists.</p>
          )}
        </div>

        <div className={styles.column}>
          <StructuredBriefCard
            surface="market"
            title="Mitra Market Pulse"
            endpoint="/api/insights/market"
            initial={cachedPulse?.content ?? null}
            generatedAt={cachedPulse?.generatedAt.toISOString() ?? null}
            maxAgeMs={BRIEF_MAX_AGE_MS.market}
            hasKey={hasKey}
            emptyText="No read yet. Ask Mitra for breadth, sector leaders and laggards, and the headline catalyst."
            noKeyText="to get a three-point read on how the market is trading. MarketMitra charges nothing for it."
            chatPrompt="How is the market trading today? Cover breadth, the strongest and weakest sectors and what the headlines say."
          />

          {userId ? (
            <ConvictionBoard
              entries={convictionEntries}
              prices={convictionPrices}
              pes={convictionPes}
              navDates={navDates}
              ipoLines={ipoLines}
              notes={userNotes.map((n) => ({ id: n.id, title: n.title }))}
              suggestions={allSymbols}
            />
          ) : null}

          <SectorPerformanceCard sectors={overview.sectors} />
        </div>
      </div>
    </div>
  );
}
