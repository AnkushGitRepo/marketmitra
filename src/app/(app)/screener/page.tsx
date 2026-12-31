import { runScreenerPage, getScreenerFacets, getScreenerStats } from '@/lib/dashboard/screener';
import type { ScreenerBoard, ScreenerFilters } from '@/lib/dashboard/screenerSchema';
import { coverageText, staleFeedMessage } from '@/lib/screener/freshness';
import { QUOTE_ONLY_MIN_MARKET_CAP } from '@/lib/screener/defaults';
import { parseScreenerParams, MAX_PAGE_SIZE } from '@/lib/screener/params';
import { ScreenerInfo } from '@/components/screener/ScreenerInfo';
import { ScreenerTabsShell } from '@/components/screener/ScreenerTabsShell';
import { runStockSipPage } from '@/lib/dashboard/stockSip';
import { ScreenerPageClient } from './ScreenerPageClient';
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, pageToReload } from './pageMath';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

// A defensible "reasonably profitable, not overleveraged" starting screen
// (ADR 0025) — adjustable in the UI, just not blank on first load.
const FUNDAMENTALS_DEFAULT: ScreenerFilters = {
  board: 'all',
  roe_min: 15,
  debt_to_equity_max: 1,
  sort_by: 'roe',
};
// Until the incremental Screener.in job has covered enough of the universe, an
// ROE/debt default would show a tiny, biased list — start from size instead.
const QUOTE_ONLY_DEFAULT: ScreenerFilters = { board: 'all', market_cap_min: QUOTE_ONLY_MIN_MARKET_CAP, sort_by: 'market_cap' };
const MIN_FUNDAMENTALS_FOR_DEFAULT = 300;

type SearchParams = Record<string, string | string[] | undefined>;

function firstValue(value: string | string[] | undefined): string | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

export default async function ScreenerPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  // Start stats and facets together so facets do not wait on the stats round trip (#686).
  const [statsAll, facets] = await Promise.all([
    getScreenerStats('all'),
    getScreenerFacets(undefined, 'all'),
  ]);
  const defaultFilters =
    (statsAll?.with_fundamentals ?? 0) >= MIN_FUNDAMENTALS_FOR_DEFAULT
      ? FUNDAMENTALS_DEFAULT
      : QUOTE_ONLY_DEFAULT;

  // The URL is the source of truth once the user has touched anything (it is
  // kept in sync by the client), so a shared link or a reload restores the
  // exact screen. An invalid or empty query falls back to the default screen.
  const parsed = parseScreenerParams({ get: (key: string) => firstValue(params[key]) });
  const fromUrl = parsed.ok ? parsed.filters : {};
  const { limit, offset, ...urlFilters } = fromUrl;
  const hasUrlState = Object.keys(urlFilters).length > 0;
  // A link with no `board` predates SME support and means the main board, as it always did.
  const filters: ScreenerFilters = hasUrlState ? { ...urlFilters, board: urlFilters.board ?? 'mainboard' } : defaultFilters;
  const board: ScreenerBoard = filters.board ?? 'mainboard';

  const pageSize =
    limit && (PAGE_SIZES as readonly number[]).includes(limit) ? limit : DEFAULT_PAGE_SIZE;
  const askedPage = Math.floor((offset ?? 0) / pageSize);
  const initialMode = firstValue(params.tab) === 'sip' ? 'sip' : 'fundamentals';

  const runPage = (index: number) =>
    runScreenerPage({ ...filters, limit: Math.min(pageSize, MAX_PAGE_SIZE), offset: index * pageSize });
  const [stats, askedResult, initialSipPage] = await Promise.all([
    board === 'all' ? Promise.resolve(statsAll) : getScreenerStats(board),
    runPage(askedPage),
    // Only the SIP tab needs its rows; switched to later, it fetches them itself.
    initialMode === 'sip' ? runStockSipPage() : Promise.resolve(null),
  ]);
  const lastPage = pageToReload({ rows: askedResult.rows.length, total: askedResult.total, pageSize, page: askedPage });
  const pageIndex = lastPage ?? askedPage;
  const { rows, total, unavailable } = lastPage === null ? askedResult : await runPage(lastPage);
  const coverage = stats ? coverageText(stats) : null;
  const pricesAsOf = stats?.quotes_updated_at ?? null;
  const staleWarning = staleFeedMessage(pricesAsOf, new Date());

  return (
    <div className={styles.pageRoot}>
      <p className={styles.eyebrow}>Screener</p>
      <div className={styles.titleRow}>
        <h1 className={styles.h1}>Stock screener</h1>
        <ScreenerInfo
          intro="Filter the NSE stock universe, main board and SME, by market cap, valuation, profitability, leverage, and growth. Market cap, price, P/E, P/B and dividend yield refresh daily for every listed company; ROE, ROCE, debt/equity and growth are refreshed regularly in batches. A dash means that figure isn’t available yet, not that it’s zero. A negative debt/equity or P/B means the company’s net worth is negative, so “at most” filters on those two leave it out."
          coverage={coverage ? [coverage.prices, coverage.fundamentals].filter(Boolean).join(' ') : null}
        />
      </div>
      {staleWarning ? (
        <p className={styles.staleBanner} role="status">{staleWarning}</p>
      ) : (
        coverage?.prices && <p className={styles.asOfLine}>{coverage.prices}</p>
      )}
      <ScreenerTabsShell
        key={initialMode}
        initialMode={initialMode}
        initialSipPage={initialSipPage}
        facets={facets}
        boardCounts={statsAll?.by_board}
        fundamentalsView={
          <ScreenerPageClient
            // Remount when the URL state changes from outside (e.g. Mitra opening a
            // new screen while this page is already showing), since the client
            // component seeds its state from these props once.
            key={JSON.stringify([filters, pageIndex, pageSize])}
            initialResults={rows}
            initialTotal={total}
            initialError={unavailable ? 'The screener data is not available right now. Try again in a moment.' : undefined}
            initialFilters={filters}
            initialPage={pageIndex}
            initialPageSize={pageSize}
            facets={facets}
            boardCounts={statsAll?.by_board}
            pricesAsOf={pricesAsOf}
            fundamentalsReady={(statsAll?.with_fundamentals ?? 0) >= MIN_FUNDAMENTALS_FOR_DEFAULT}
          />
        }
      />
    </div>
  );
}
