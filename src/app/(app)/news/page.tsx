import { StructuredBriefCard } from '@/components/dashboard-charts/StructuredBriefCard';
import { InfoPopover } from '@/components/common/InfoPopover';
import { TrendingTickers, type TrendingRow } from '@/components/news/TrendingTickers';
import { getUserAiConfig, resolveHasAiKey } from '@/lib/ai/userAiConfig';
import { getCurrentUserId } from '@/lib/currentUserId';
import { getQuotes } from '@/lib/dashboard/fundamentalsApi';
import { getNews } from '@/lib/dashboard/newsApi';
import { listHoldings } from '@/lib/holdings';
import { BRIEF_MAX_AGE_MS } from '@/lib/ai/briefAge';
import { getCachedInsight } from '@/lib/insights';
import { trendingTickers } from '@/lib/news/feed';
import { NewsFeedClient } from './NewsFeedClient';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

const FEED_PAGE = 50;
const TRENDING_LIMIT = 5;

async function dayChanges(symbols: string[]): Promise<Map<string, number>> {
  if (symbols.length === 0) return new Map();
  const quotes = await getQuotes(symbols).catch(() => []);
  return new Map(
    quotes.flatMap((q) => {
      const pct = q.change_pct === null ? NaN : Number(q.change_pct);
      return Number.isFinite(pct) ? [[q.symbol.toUpperCase(), pct] as const] : [];
    })
  );
}

export default async function NewsPage() {
  const userId = await getCurrentUserId();

  // Start independent server reads together so holdings, AI config and the cached pulse do not wait on the feed (#704).
  const [holdingSymbols, initial, hasKey, cachedPulse] = await Promise.all([
    userId
      ? listHoldings(userId)
          .then((holdings) => [...new Set(holdings.map((h) => h.symbol.toUpperCase()))])
          .catch(() => [] as string[])
      : Promise.resolve([] as string[]),
    getNews({ limit: FEED_PAGE, deferRefresh: true }),
    userId ? resolveHasAiKey(getUserAiConfig(userId)) : Promise.resolve(false),
    userId ? getCachedInsight('news', 'news', userId).catch(() => null) : Promise.resolve(null),
  ]);

  const trending = trendingTickers(initial.items, new Date(), { limit: TRENDING_LIMIT });
  const changes = await dayChanges(trending.map((t) => t.symbol));
  const rows: TrendingRow[] = trending.map((t) => ({ ...t, changePct: changes.get(t.symbol) ?? null }));

  return (
    <div className={styles.pageRoot}>
      <p className={styles.eyebrow}>News</p>
      <div className={styles.titleRow}>
        <h1 className={styles.h1}>Market news</h1>
        <InfoPopover label="About this news feed">
          <p>
            Headlines from Indian markets outlets and Google News, newest first. Topics are tagged automatically from
            headline keywords.
          </p>
          <p>
            The Positive / Negative / Neutral badge is a rough <em>headline tone</em> read of the wording, by a word-based score (VADER) or, where a Gemini re-read ran, by that model. It is
            not analysis and not a signal: a negative headline is not a call on the stock.
          </p>
        </InfoPopover>
      </div>

      <div className={styles.grid}>
        <div className={styles.feed}>
          <NewsFeedClient initial={initial} holdingSymbols={holdingSymbols} />
        </div>
        <div className={styles.trending}>
          <TrendingTickers rows={rows} />
        </div>
        <div className={styles.pulse}>
          <StructuredBriefCard
            surface="news"
            title="Mitra news pulse"
            endpoint="/api/insights/news"
            initial={cachedPulse?.content ?? null}
            generatedAt={cachedPulse?.generatedAt.toISOString() ?? null}
            maxAgeMs={BRIEF_MAX_AGE_MS.news}
            hasKey={hasKey}
            emptyText="No read yet. Ask Mitra for the day's earnings, policy and sector themes."
            noKeyText="to get a three-theme read on today's headlines. MarketMitra charges nothing for it."
            chatPrompt="What are the most important themes in today's market headlines, and which companies are involved?"
          />
        </div>
      </div>
    </div>
  );
}
