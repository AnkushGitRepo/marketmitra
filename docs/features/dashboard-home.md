# Dashboard home

## 1. Summary and status table

The dashboard home at `/dashboard` is the signed-in landing page. It shows the user's portfolio value as a hero card (value, today's change, total return, and a value chart with 1W, 1M, 1Y and 5Y tabs), the market index strip, two mover panels, a historical Stock SIP leaderboard, critical alerts from the last seven days, the AI Daily Brief for the portfolio, and a card listing IPOs open for subscription. It is a server component that renders per request. Every read happens on the server before any HTML is sent; the page has no streaming boundary of its own.

Holdings come from MongoDB (`listHoldings`). Prices, the index strip, company names and the SIP leaderboard come from `services/fundamentals-api`. Live quotes come from Yahoo through `yahoo-finance2` first, with the service's `/quote` endpoint as fallback (ADR 0024). The AI Daily Brief is written only when the user asks, with the user's own AI key, and is cached per user for six hours on the server. The card treats a brief as current for 24 hours (see section 12).

The page computes no portfolio figure that it cannot compute from data it holds. A holding without a live price is left out of the value and the today change, and the page does not estimate it.

| Item | Value |
| --- | --- |
| Owner area | Page: `src/app/(app)/dashboard/` (`page.tsx`, `DashboardPageClient.tsx`, `page.module.css`). No `loading.tsx` and no `error.tsx` in this folder. The app-wide `src/app/(app)/error.tsx` (#768) catches a crash on this page. Components: `src/components/dashboard-charts/` (`HeroPortfolioCard`, `IndexStrip`, `IndexCard`, `MoverPanel`, `IpoOpenCard`, `CriticalAlertsCard`, `HistoricalStockSipCard`, `StructuredBriefCard`, `LineChart`, `ReturnBadge`, `CompanyLogo`). Pure logic: `src/lib/dashboard/` (`enrichedHoldings.ts`, `portfolioHistory.ts`, `portfolioSeries.ts`, `heroMetrics.ts`, `heroRanges.ts`, `quotes.ts`, `chartMath.ts`, `chartGeometry.ts`, `criticalAlerts.ts`, `indexOrder.ts`, `pricePeriods.ts`, `stockSip.ts`, `format.ts`, `relativeTime.ts`, `activityTags.ts`, `quoteFreshness.ts`, `yahooQuote.ts`, `fundamentalsApi.ts`, `iposApi.ts`, `screener.ts`, `watchlist.ts`, `MaskContext.tsx`). Brief age: `src/lib/ai/briefAge.ts`. Brief cache and generation: `src/app/api/insights/portfolio/route.ts`, `src/lib/insights.ts`, `src/lib/ai/structuredGenerate.ts`, `src/lib/ai/structuredBrief.ts`, `src/lib/ai/briefSpecs.ts`, `src/lib/ai/briefPrompts.ts`. |
| ADRs | [0042](../decisions/0042-dashboard-hero-layout.md) (hero layout), [0037](../decisions/0037-top-level-app-routes.md) (top-level app routes), [0057](../decisions/0057-structured-widget-briefs.md) (structured widget briefs), [0088](../decisions/0088-stock-sip-simulator-and-metrics.md) (Stock SIP metrics, shown in the leaderboard), [0024](../decisions/0024-live-quote-yahoo-finance2-and-stock-aggregate-endpoint.md) (live quotes), [0066](../decisions/0066-sme-stocks.md) (movers exclude SME), [0010](../decisions/0010-deployment-mode-gate.md) (self-host `local` user), [0014](../decisions/0014-alerts-engine-scope.md) (alerts feeding the critical card). Full list in section 14. |
| Issue | [#714](https://github.com/AnkushGitRepo/marketmitra/issues/714) |
| Last reviewed | 2026-12-25, read from code. No database, network, test or environment calls were made for this page. ADR files were identified by name only and not read in full. The archive was not searched. Live Yahoo and service behaviour, and the production data, were not inspected. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Header: eyebrow "Market data" (was "Live data"), title, "Manage holdings" link to `/portfolio` | Built (`DashboardPageClient.tsx`). |
| Index strip: NIFTY 50, SENSEX, NIFTY BANK, INDIA VIX, then any others, at most four | Built (`IndexStrip.tsx`, `indexOrder.ts`). Shows "Index data is temporarily unavailable." when empty. |
| Hero card: value, invested, today change and percentage, total return and percentage, chart with 1W, 1M, 1Y, 5Y | Built (`HeroPortfolioCard.tsx`, `heroMetrics.ts`, `heroRanges.ts`). The chart is built from current quantities (section 5). |
| Empty portfolio card ("No holdings yet") replacing the hero | Built (`DashboardPageClient.tsx:81-88`). |
| Mask (hide values) on the hero card | Built (`MaskContext.tsx`, `formatInr(..., masked)`). Not applied to the movers, the index strip or the SIP leaderboard (section 10). |
| Top gainers and losers panels | Built (`MoverPanel.tsx`, `quotes.ts` `getTopMovers`). Drawn from the fixed list in `watchlist.ts`, not the user's watchlist; titled "large caps" since #714, fetched in one batched quote call. |
| Historical Stock SIP leaderboard (top five, 3Y, 5Y or 10Y, sector filter) | Built (`HistoricalStockSipCard.tsx`, `stockSip.ts`, `/api/screener/sip` for non-default views). |
| Critical alerts: triggered alerts from the last 7 days, at most three | Built (`CriticalAlertsCard.tsx`, `criticalAlerts.ts`). Read straight from the database (`listRecentAlerts`: kind alert, last 7 days, up to 10) since #714, then ordered and cut to three by `selectCriticalAlerts`. |
| AI Daily Brief: three points, cached, regenerate on demand | Built (`StructuredBriefCard.tsx`, `/api/insights/portfolio`). Shows a key set-up prompt when no key is saved. |
| IPOs open now: up to five, with GMP | Built (`IpoOpenCard.tsx`, `iposApi.ts` `getIpos('open')`). |
| Freshness label ("as of" time) for holding prices and index values | **Not built.** The hero and the holdings have no as-of time. Stale Yahoo quotes are dropped; a stale fallback from the service is not checked (section 12). |
| Brief input shows the price or the holdings it was written from | **Not built.** |
| Stale brief retired by the server at the same age the card uses | **Not built.** The server reuses a brief for 6 hours; the card retires it at 24 hours (section 12). |

## 2. Goals and non-goals

Goals (as implemented):

- One screen that answers "what is my portfolio worth, what changed today, and what needs my attention", with the figures computed in pure functions that have tests (`heroMetrics.ts`, `criticalAlerts.ts`, `portfolioSeries.ts`).
- Honest gaps: a holding with no live price is excluded from value and today change, and the history chart names the holdings it leaves out (`historyGapNote`, `portfolioSeries.ts`). Stale Yahoo quotes are never shown as current (`quoteFreshness.ts`, `yahooQuote.ts`).
- The page renders without an AI key. Only the AI Daily Brief needs one; the other cards need no model call.
- Hide values: one toggle masks the rupee figures in the hero card and its chart axis (`MaskContext.tsx`, `format.ts`).
- The brief is three labelled points (return driver, exposure, risk trigger) written from figures computed in code. It never gives a buy or sell view (`DASHBOARD_BRIEF_SYSTEM` is wrapped in `withGuardrail`, `prompts.ts:113`).

Non-goals (as implemented today):

- No intraday chart. The hero has no 1D tab; "Today" is the one-day change (`heroRanges.ts:4`).
- No transaction-by-transaction history. The value chart applies today's quantities to past closes (section 5).
- No per-holding table on the dashboard. The holdings list lives on `/portfolio`.
- No stale-quote banner, as-of time or market-open state on this page.
- No streaming. The whole page waits for every read (section 4).
- No write. The page creates nothing; "Manage holdings" and "Go to Portfolio" are navigation only.

## 3. User flows

**Open the dashboard (signed in).** `/dashboard` is in the protected list on hosted (`src/proxy.ts:10`). `page.tsx` reads the user id, then starts the eight reads that do not need holdings at once and awaits them beside the holdings and their live prices (#776: the holdings read is started once and shared, so the value history starts as soon as it returns, and per-holding lookups keep ten in flight); each non-critical read goes through `settle()`, so one failure shows that card's empty state and a log line, not an error page (#714). A failed holdings read shows "Couldn't load your holdings", not the empty portfolio card. The page renders the hero if there is at least one holding, otherwise the empty card. The index strip, movers, SIP leaderboard, alerts, brief and IPO card render from the same HTML.

**Read the hero.** The value is the sum of quantity times live price over holdings that have a price. "Today" is the sum of quantity times today's per-share change over the same holdings, and its percentage is measured against the value at yesterday's close. "Total return" is the priced value minus the cost of the priced holdings. The range tabs switch the chart between 1W (last six points of the one-month series), 1M, 1Y and 5Y. The default tab is 1Y (`HeroPortfolioCard.tsx:27`).

**Read the chart note.** If a holding has no price history for the range, or the history starts or ends more than seven days inside the range, a note under the chart names the holding and the date (`historyGapNote`, `NOTABLE_GAP_DAYS = 7`).

**Open a mover or an index.** Clicking a mover row goes to `/stock/{symbol}` in lower case (`MoverPanel.tsx:25`); the stock page upper-cases the segment. Index cards link to their index pages (`IndexCard.tsx`, not read in full).

**Use the SIP leaderboard.** The default view (5Y, all sectors) uses the rows rendered on the server. Changing the tenure or the sector fetches `/api/screener/sip` from the browser (`sipLeaderboard.ts`), and the previous request is aborted. The old rows stay, dimmed, while the new ones load. If the request fails (network error, non-2xx or an unexpected body), the old rows are removed and the card shows "The Stock SIP data is not available right now." with a "Try again" button that repeats the same request (#886). The same state shows when the server could not load the default rows (`getTopHistoricalSips` returns `null`; `[]` means the service answered with nothing), and `/api/screener/sip` answers 503 during an outage (#888). An empty answer for a chosen sector says no stocks in that sector match; the post-close sync note shows only with all sectors (#899). Each row links to `/stock/{symbol}`.

**Read alerts.** The card shows up to three triggered alerts from the last seven days, unread first, newest first. "All alerts" goes to `/alerts`.

**Generate the AI Daily Brief.** If the user has a stored brief the page shows it. If the user has no key, the card shows the key set-up prompt with the benefit text. "Generate brief" or "Write a fresh brief" posts to `/api/insights/portfolio`. "Regenerate" posts with `force: true`. The flow is in section 4.

**Deep dive.** An "Open in Mitra" button under the brief opens Mitra chat with a prefilled prompt (`/mitra?q=...`). It appears only when a key is saved (`StructuredBriefCard.tsx:237`).

**Open IPOs.** The IPO card lists up to five open issues with a GMP figure and a closing date, and links to `/ipos`. With none open, it shows one line and a link to upcoming IPOs.

## 4. Architecture

Component view. Solid boxes are code paths. External sources are their own nodes.

```mermaid
flowchart LR
  Browser["Browser"]

  subgraph Next["Next.js app"]
    Page["(app)/dashboard page.tsx (server, force-dynamic)"]
    Client["DashboardPageClient (client)"]
    Hero["HeroPortfolioCard: heroMetrics, heroRanges, LineChart, ReturnBadge"]
    Strip["IndexStrip, IndexCard: indexOrder"]
    Movers["MoverPanel x2"]
    Sip["HistoricalStockSipCard"]
    Alerts["CriticalAlertsCard: criticalAlerts"]
    Brief["StructuredBriefCard: briefAge, InlineKeySetup"]
    Ipo["IpoOpenCard"]
    Mask["MaskProvider (AppShell), useMask"]
    Enrich["lib/dashboard/enrichedHoldings.ts"]
    PHist["lib/dashboard/portfolioHistory.ts, portfolioSeries.ts, pricePeriods.ts"]
    Quotes["lib/dashboard/quotes.ts (getTopMovers, batched getQuotes)"]
    Fund["lib/dashboard/fundamentalsApi.ts (getCompany, getQuotes, getPrices, getIndices)"]
    Yq["lib/dashboard/yahooQuote.ts (fetchYahooQuotes) + quoteFreshness.ts"]
    IposApi["lib/dashboard/iposApi.ts (getIpos)"]
    StockSip["lib/dashboard/stockSip.ts (getTopHistoricalSips)"]
    Scr["lib/dashboard/screener.ts (getScreenerFacets)"]
    Notif["lib/notifications/store.ts (listNotifications)"]
    Holdings["lib/holdings.ts (listHoldings)"]
    Ai["lib/ai/userAiConfig.ts (resolveHasAiKey, getUserAiConfig)"]
    Ins["lib/insights.ts (getCachedInsight, getOrGenerate, hashInput)"]
    RPort["api/insights/portfolio (POST, ai tier)"]
    RSip["api/screener/sip (GET, used by the card)"]
    CurUser["lib/currentUserId.ts"]
  end

  subgraph FA["services/fundamentals-api (FastAPI)"]
    FCompany["/companies/{symbol}, /companies/{symbol}/prices"]
    FIdx["/indices"]
    FQuote["/quote?symbols= (fallback)"]
    FSip["/screener/sip, /screener/facets"]
    FIpo["/ipos (via iposApi)"]
  end

  DB[("MongoDB: holdings, notifications, insights, user AI config")]
  AI["AI provider (user's own key)"]
  Yahoo["Yahoo Finance (quote)"]

  Browser --> Page
  Page --> CurUser
  Page --> Enrich
  Page --> PHist
  Page --> Fund
  Page --> Quotes
  Page --> IposApi
  Page --> Notif
  Page --> Ai
  Page --> Ins
  Page --> StockSip
  Page --> Scr
  Page --> Client
  Client --> Hero
  Client --> Strip
  Client --> Movers
  Client --> Sip
  Client --> Alerts
  Client --> Brief
  Client --> Ipo
  Client --> Mask
  Hero --> Mask
  Sip -->|"GET ?tenure&sector (non-default)"| RSip
  Brief -->|"POST {force}"| RPort
  Enrich --> Holdings
  Enrich --> Fund
  Enrich --> Quotes
  PHist --> Fund
  Quotes --> Fund
  Quotes --> Yq
  Fund -->|"quotes fallback"| FQuote
  Yq --> Yahoo
  Fund --> FCompany
  Fund --> FIdx
  IposApi --> FIpo
  StockSip --> FSip
  Scr --> FSip
  RSip --> StockSip
  Holdings --> DB
  Notif --> DB
  Ins --> DB
  Ai --> DB
  RPort --> CurUser
  RPort --> Ai
  RPort --> Enrich
  RPort --> Ins
  RPort --> AI
  RSip --> FSip
```

Page-load sequence. The reads after holdings run in parallel, and the HTML is sent only after the last one settles.

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant P as page.tsx (server)
  participant M as MongoDB
  participant F as fundamentals-api
  participant Y as Yahoo (via yahoo-finance2)
  participant C as DashboardPageClient
  U->>P: GET /dashboard (hosted: sign-in via proxy.ts)
  P->>P: getCurrentUserId (self-host: "local")
  P->>M: listHoldings(userId)
  par Holdings enrichment (awaited, first)
    P->>F: getCompany per holding (cached 1 h)
    P->>Y: getQuotes(holdings), Yahoo first
    Y-->>P: quotes that are fresh (quoteFreshness)
    P->>F: /quote for symbols Yahoo missed
  end
  par Second round (awaited together, Promise.all of 9)
    P->>F: 5y prices per holding, stored rows first (#1069)
    P->>F: /indices (cached 5 min)
    P->>F: one batched quote call for the WATCHLIST (since #714)
    P->>F: /ipos open
    P->>M: listNotifications(userId, 20) (not guarded)
    P->>M: resolveHasAiKey (guarded, fails open)
    P->>M: getCachedInsight portfolio (guarded, null on error)
    P->>F: /screener/sip top 5 by 5Y XIRR (cached 5 min)
    P->>F: /screener/facets (sectors, cached 5 min)
  end
  P->>P: holdings-derived totals, alerts filter (type "alert")
  P-->>C: props (HTML streams once the page is rendered)
  C->>C: hero, movers, IPO card and brief render from props
  opt SIP tenure or sector changed
    C->>P: GET /api/screener/sip
  end
  opt Generate or Regenerate
    C->>P: POST /api/insights/portfolio {force}
  end
```

Brief generation and caching: the POST path, and what the page reads.

```mermaid
flowchart TD
  Click["User clicks Generate, Write a fresh brief or Regenerate"] --> Post["POST /api/insights/portfolio {force}"]
  Post --> Rate{"ai tier rate limit"}
  Rate -->|"over"| R429["429"]
  Rate -->|"ok"| Auth{"getCurrentUserId"}
  Auth -->|"none"| R401["401 Not authenticated"]
  Auth -->|"ok"| Body{"zod: optional force boolean (a bad body is treated as force false)"}
  Body --> Key{"getUserAiConfig: saved key (env fallback on self-host only)"}
  Key -->|"none"| R400a["400 no_ai_key"]
  Key -->|"found"| Hold["getEnrichedHoldings"]
  Hold -->|"no holdings"| R400b["400 No holdings to analyse yet"]
  Hold --> Facts["listAlerts (failure ignored), buildPortfolioFacts"]
  Facts --> Hash["hashInput v2: day change rounded to Rs 100, top contributor, top detractor, biggest holding, top sector, alerts near"]
  Hash --> Hit{"row for user, scope portfolio, same hash, under 6 h, and not force?"}
  Hit -->|"yes"| Cached["return stored brief, cached = true, no model call"]
  Hit -->|"no"| Gen["generateStructuredBrief: DASHBOARD_BRIEF_SYSTEM, DASHBOARD_SPEC"]
  Gen -->|"error"| R502["502 with the error text"]
  Gen --> Store["upsert: content (JSON string), model, generatedAt = now"]
  Store --> Done["200 {success, data: {content, model, generatedAt}, meta.cached = false}"]
```

Page read of the stored brief (no POST): `getCachedInsight` returns the row without checking the hash or the six-hour TTL. The card then applies its own 24-hour rule from `generatedAt` (`StructuredBriefCard.tsx:174-177`).

## 5. Domain rules

**Holdings and live prices (`enrichedHoldings.ts`).** Each holding is merged with its company name and sector (cached one hour) and a live quote. `ltp`, `dayChange` and the 52-week fields are null when no source has a fresh price. `dayChange` is null unless both the price and the previous close exist. The module never substitutes an end-of-day close. The movers and watchlist quotes follow the same rule: `Quote.change` and `changePct` are null when unknown, and are worked out from the previous close when only the percentage is missing (#770). A watchlist row with no change shows "Change not available", sorts last and is left out of the movers. `dayChangePct` is derived from the same price and previous close as `dayChange` (#714). `loadEnrichedHoldings` answers null when the holdings cannot be read; `getEnrichedHoldings` keeps answering an empty list for other callers.

**Quote sources (`fundamentalsApi.ts`, `yahooQuote.ts`, `quoteFreshness.ts`).** `getQuotes` asks Yahoo for the symbols (`.NS`, and the SME series suffixes when the plain line is stale, `yahooQuote.ts:77-90`). A Yahoo quote older than seven days is dropped (`isFreshQuote`, `MAX_QUOTE_AGE_DAYS = 7`). A quote with no time is kept. Symbols Yahoo does not return are asked of the service's `/quote` endpoint, (BSE only, and empty until a `bse_code` is populated, ADR 0126), which is not freshness-checked on the Next side (`fundamentalsApi.ts:198-210`). A symbol neither source returns is absent, never priced at zero.

**Hero figures (`heroMetrics.ts`).**
- Value = sum of quantity times price over priced holdings (`DashboardPageClient.tsx:56-57`).
- Today = sum of quantity times day change over priced holdings. Its percentage is today over (value minus today), so it is measured against yesterday's value. It is null when that base is not above zero.
- Total return = value minus the cost of priced holdings (`investedPriced`). Its percentage is null when the cost is not above zero.
- The "Invested" pill shows the cost of all holdings, priced or not (`DashboardPageClient.tsx:58`). See section 12, item 1.

**Value chart (`portfolioHistory.ts`, `portfolioSeries.ts`).** The series applies today's quantity of each holding to its past daily closes. It is not a transaction history; the code comment says so, and the card does not (section 12, item 6). A day is plotted only if every holding that has any price history has a close that day, so a missing day cannot draw a false dip (#441). A holding with no history at all is left out and named in `gaps.missing`. The series is built from one five-year fetch per holding, then sliced for 1M, 6M, 1Y and 5Y (`pricePeriods.ts`).

**Stored history first (#1069).** The dashboard and portfolio pages read prices through `readerPrices.ts`, not `getPrices`. When the service's stored rows are older than 4 hours it returns them at once (`defer_refresh=true`, header `X-History-State: refresh-due`) and the app makes a second, ordinary read after the response to refresh them; a symbol with nothing stored, or whose newest row is more than 10 days old, still waits. The read is `no-store`; answers are held per app instance for 5 minutes when current, 1 minute when not and 30 seconds when the read failed. Price requests for one view of N holdings with nothing held: N reads, plus one refresh for each stale one, with at most 20 refreshes started per minute per instance and 10 running at once (14 holdings: 14 to 28 requests; 30: 30 to 50; 150: 150 to 170, more than the service's 120 a minute for one address). These are price requests from one instance only: the page's company, quote and news reads, other visitors and other instances count against the same limit. A holding whose read failed (429 included) is named as not loaded. While a holding with history is not current the chart note gives the date the history runs to (`gaps.outdated`), promises an update only when each such holding's refresh has been started, and that holding's peak since purchase is left out. Alerts, AI, reports, MCP and `/api/stock/{ticker}/prices` use `getPrices` and wait for the refresh as before (`readerPrices.callers.test.ts`).

**Hero ranges (`heroRanges.ts`).** 1W is the last six points of the one-month series, not a separate fetch. There is no 1D tab because there is no intraday data.

**Movers (`quotes.ts`, `watchlist.ts`).** Gainers are the top five with a positive change percentage; losers are the bottom five with a negative one, reversed. Both come from the fixed 11-symbol `WATCHLIST` of large caps. SME stocks can never appear (ADR 0066, locked by `movers.test.ts`). The panel titles say "large caps" since #714 (they used to say "(watchlist)", which read as the user's own).

**Index order (`indexOrder.ts`).** NIFTY 50, SENSEX, NIFTY BANK and INDIA VIX first, in that order, then any others in their original order, at most four.

**Critical alerts (`criticalAlerts.ts`).** The card takes the notifications of kind `alert` (`page.tsx:38`), keeps those created in the last seven days, sorts unread first and then newest, and shows at most three. Severity is critical for STOP-LOSS and DRAWDOWN tags, and for PRICE TARGET, BIG MOVE or 52-WEEK tags whose title says the price fell, dropped or went below. Everything else is a warning.

**Brief age (`briefAge.ts`).** A brief is shown as "Generated N ago". It is marked expired at 24 hours (`BRIEF_MAX_AGE_MS.portfolio`). The card re-reads the age every 60 seconds. An expired brief is hidden, and the card offers a fresh one, with `force` set.

**Brief content (`briefPrompts.ts`, `briefSpecs.ts`, `prompts.ts`).** The server builds facts from the enriched holdings and the user's alerts: the day change in rupees, the top contributor and detractor, the biggest holding, the top sector, and any alert close to its trigger. The model returns three labelled items. The stored content is a JSON string; `readStoredBrief` accepts only content that starts with `{` and parses to the spec, so older prose briefs are ignored and shown as empty (`structuredBrief.ts:122-125`).

**Brief cache key.** The input hash (`hashInput`, version 2) includes the holdings fingerprint (symbol and quantity, added in #770, so a changed position rewrites the brief), the day change rounded to Rs 100, so a move of about Rs 100 in the portfolio's day change makes the POST regenerate, the top contributor and detractor, the biggest holding, the top sector and the alerts near threshold (`portfolio/route.ts:47-62`). The page read does not use the hash.

**SIP leaderboard (`stockSip.ts`, `HistoricalStockSipCard.tsx`).** Top five by the XIRR field for the chosen tenure, descending, from the precomputed service endpoint. The default card uses 5Y and no sector. Values are the whole-share, ₹5,000-a-month simulation the card's subtitle states. Corpus and XIRR come from the service rows (ADR 0088). The card footnote says past XIRR is on split-adjusted prices and does not guarantee future returns.

**IPO card (`IpoOpenCard.tsx`).** Shows the first five open IPOs. When the list cannot be read it says so, with a "Try again" button, instead of "No IPOs open" (#715). GMP is shown as an unofficial grey-market figure with a tooltip that says so; a negative GMP is coloured as a loss.

**Relative times.** Alert times and brief ages use `relativeTime` and `timeAgo` (`relativeTime.ts`, `notes/vault`). Both are computed from the clock passed in or the current time.

## 6. API reference

The dashboard page makes no HTTP call to its own API for its first render. It reads the libraries above directly on the server. Two routes are used by the client, and the page's data services are listed in section 7.

Public routes used by this page. Checked against `public/openapi.json` on 2026-12-25.

| Method and path | Used by | Auth | Responses (from code) | In `public/openapi.json` | Notes |
| --- | --- | --- | --- | --- | --- |
| POST `/api/insights/portfolio` | `StructuredBriefCard` (Generate, Write a fresh brief, Regenerate) | session (cookie or bearer, via `getCurrentUserId`) | 200 `{success, data: {content, model, generatedAt}, meta: {cached}}`; 400 `no_ai_key`; 400 `No holdings to analyse yet.`; 401 `Not authenticated`; 429 (ai tier); 502 (generation error, the route's `result.error`) | Lists 200, 400, 401, 429, 502 (502 added under #715). The 400 for "no holdings" shares the 400 code. The body is not described. | The `ai` tier limits it to 15 a minute signed in and 6 anonymous (`rateLimit.ts`, from the stock page doc). `force` is accepted; a malformed body is treated as `force: false` (`route.ts:26-27`). |
| GET `/api/screener/sip` | `HistoricalStockSipCard` for non-default tenure or sector | none in spec (`security: []`) | Envelope `{success, data: {rows}}` from the route; the card reads `data.rows` | Listed: 200, 400. Parameters listed include `tenure`, `sector`, `sort_by`, `order`, `limit`. | Route file exists (`src/app/api/screener/sip/route.ts`, with a test). Not read for this page. |

Routes the dashboard does not call, and where the spec was checked against them:

| Method and path | Relation to this page | In spec |
| --- | --- | --- |
| GET `/api/notifications` | Not called by the page; the page calls `listNotifications` directly. The card's data is the same collection. | Yes (200, 401). |
| GET `/api/markets/overview` | Not referenced anywhere in `src/` outside its own route. The index strip uses the service's `/indices` through `getIndices`. | Yes (200). |
| POST `/api/insights/market` | Not used by this page (the Markets page). Its cache scope `market` is separate from `portfolio`. | Yes. |
| GET `/api/holdings` | Not called by the page; holdings are read with `listHoldings`. | Yes (`get`, `post`). |

Internal fundamentals-api routes read by this page. Not in the public spec; the service's own auth was not read for this page.

| Method and path | Used by | Next-side cache (seconds) |
| --- | --- | --- |
| GET `/companies/{symbol}` | `getCompany` (holdings names, movers, brief helpers) | 3600 |
| GET `/companies/{symbol}/prices?period=5y&defer_refresh=true` | `getPricesForReader` (value chart, sliced to 1mo, 6mo, 1y, 5y) | no-store |
| GET `/indices` | `getIndices` (index strip) | 300 |
| GET `/quote?symbols=` | `fetchFundamentalsApiQuotes` (fallback for quotes Yahoo missed) | no-store |
| GET `/ipos?status=open` (via `iposApi`) | IPO card | not read in full |
| GET `/screener/sip` and `/screener/facets` | SIP leaderboard and sector list | 300 (`stockSip.ts`, `screener.ts`) |

## 7. Data model

Per-user data the page reads (owned by their own features):

| Data | Store | Read by | Notes |
| --- | --- | --- | --- |
| Holdings | MongoDB (`lib/holdings.ts`) | `getEnrichedHoldings`, `page.tsx` | Owned by the portfolio feature (ADR 0012). |
| Notifications (alerts and system notices) | MongoDB (`lib/notifications/store.ts`, `listRecentAlerts`) | `page.tsx`, `CriticalAlertsCard` | The page asks for alerts of the last 7 days only (up to 10). |
| Stored portfolio brief | MongoDB collection `insights`, scope `portfolio`, key `portfolio`, per user (`insights.ts:44-53`) | `getCachedInsight` on load, `getOrGenerate` on POST | Fields: `content` (JSON string), `model`, `generatedAt`, `inputHash`. |
| AI key state | MongoDB user AI config (`lib/ai/userAiConfig.ts`) | `resolveHasAiKey` | Only presence is read by the page. The key itself is not sent to the client. |

Shared data (fundamentals-api, Postgres per the stock page doc): companies, prices, indices, IPOs, screener SIP rows. The dashboard writes none of it.

Freshness that applies to this page:

| Figure | Source | Freshness |
| --- | --- | --- |
| Holding prices | Yahoo, then service `/quote` | Live request per page load. Yahoo quotes older than 7 days dropped. No as-of time shown. |
| History chart | Service prices, five years | 15-minute Next cache; the service's own refresh rules were not read. |
| Index values | Service `/indices` | 5-minute Next cache. |
| Company names and sectors | Service `/companies/{symbol}` | 1-hour Next cache. |
| Brief | `insights` row | Server reuses for 6 hours on a matching hash; page shows it up to 24 hours. |

## 8. External dependencies and channels

| Dependency | What is sent | Who sends it | Personal data | Notes |
| --- | --- | --- | --- | --- |
| Yahoo Finance via `yahoo-finance2` | Symbols with `.NS` (and SME suffixes) | Next server (`yahooQuote.ts`) | none | Unofficial, delayed quotes (stock page doc). Terms were not re-read for this page. |
| fundamentals-api | Symbols, statement and period names, index names, screener filters | Next server (`fundamentalsApi.ts`, `stockSip.ts`, `screener.ts`, `iposApi.ts`) | none beyond the symbols the user holds | The service's upstream sources are described in the stock page and screener pages. |
| MongoDB | User id in every query | Next server | Holdings, notifications, brief rows, AI key presence | Hosted per deployment. |
| AI provider (user's own key) | Portfolio facts: day change rounded, top holdings and sector, alert symbols and thresholds, system guardrail | Next server, `generateStructuredBrief` | No identity; no account number | Provider terms apply to the user's account. |
| Company logos (`CompanyLogo.tsx`) | The symbol, in a URL to a third-party logo host (`LOGO_URL`, line 11) | The browser, for each mover and SIP row | Symbol only | This is a request from the user's browser to a third party, which the page does not declare. See section 11. |
| Clerk | Session | Next proxy and `getCurrentUserId` on hosted | Account data | Hosted only (ADR 0005). |

Channels: the page only. The brief is not in the daily digest or email. Alerts shown here come from the alerts engine (ADR 0014) and are delivered through their own channels.

## 9. Configuration

Names only. Values are never recorded here.

| Name | Where read | Purpose |
| --- | --- | --- |
| `FUNDAMENTALS_API_URL` | `src/lib/dashboard/fundamentalsApi.ts:12`, `stockSip.ts:11`, `screener.ts` (same pattern) | Base URL of the service. Falls back to a localhost address without a warning. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `src/lib/deployment-mode.ts` through `isHosted()`, read by `currentUserId.ts:12` | Chooses Clerk or the single local user. |
| `MONGODB_URI` | `src/lib/mongodb.ts` through `getDb` (imported by `insights.ts:2`) | Database for holdings, notifications, briefs and AI key state. |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | `src/lib/ai/userAiConfig.ts`, self-host fallback only (per the stock page doc; lines not re-read for this page) | Fallback brief key on self-host. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `src/lib/rateLimit.ts` (per the stock page doc) | Rate-limit store for the `ai` tier. |
| `ADMIN_USER_IDS` | Not read by this page. The brief has no unrestricted mode. | n/a |

Fundamentals-api cache settings (`RATIOS_CACHE_TTL_HOURS` and related) are service-side; see the stock page doc, section 9.

## 10. Hosted vs self-host behaviour

- **Sign-in.** Hosted: `/dashboard(.*)` is behind sign-in in `src/proxy.ts:10`. Self-host: the proxy passes requests through and the user id is `'local'` (`currentUserId.ts:14-16`).
- **Empty user id.** If `getCurrentUserId` returns null, the page skips holdings, notifications, AI key and brief reads, and shows the "No holdings yet" card (`page.tsx:24`). On hosted the proxy should prevent this; the card does not offer sign-in.
- **Personal access tokens.** A token can only read a listed set of data routes ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)). The brief POST needs the browser session.
- **AI key.** Hosted: only the user's saved key. Self-host: the saved key, then the `AI_*` environment key (per the stock page doc).
- **Brief mode.** The dashboard brief has no unrestricted variant, so it is the same in both modes. No `ADMIN_USER_IDS` check applies.
- **Rate limit.** The `ai` tier applies to the brief POST on both modes as far as the code shows; whether self-host skips the limiter was not read in full.
- **Data.** Identical in both modes. The service has no `isHosted()` branch in the files read.

## 11. Security and privacy

- **Authorisation.** Every per-user read uses the id from `getCurrentUserId`. The brief POST checks it before the key or the holdings are read (`route.ts:23-24`). Holdings, notifications and the brief row are keyed by user id, so one user's data is not returned to another.
- **Brief key.** Read on the server only. The response never contains it, and `resolveHasAiKey` returns only a boolean.
- **Prompt content.** The prompt holds rupee figures, symbols, sector names and alert thresholds. No holding quantities are named except as the basis of those figures, and no identity, account or notes. Not verified: the body of `buildPortfolioFacts` (`src/lib/ai/briefPrompts.ts`) was not read, so whether holding quantities enter the prompt is an open question (section 12).
- **Untrusted text.** Symbols and names in the brief come from the user's holdings and the service. The brief text is rendered as text, not HTML, and tickers become links only through `splitTickers`.
- **Links.** Mover and SIP rows link to `/stock/{encoded symbol}`. Brief tickers are encoded with `encodeURIComponent` (`StructuredBriefCard.tsx:48`).
- **Logo requests.** The browser sends each symbol to a third-party logo host (`CompanyLogo.tsx:11`). That host is not declared in `docs/data-sources.md` in this review; the page sends the symbol only, but the request reveals which stocks the user's page shows. Open question (section 12).
- **Privacy in the browser.** Values are masked on request with the mask toggle. The mask is a display setting; the values are still in the page's HTML, so it hides them from the screen, not from someone reading the page source or the network response. This is the same as the other masked pages.
- **Rate limit.** The brief POST uses the `ai` tier (`route.ts:65`). Force is not limited beyond that tier (see the stock page doc, item 12).
- **Output.** The stored brief content is parsed with the spec's parser; a brief that does not parse is ignored and shown as empty.

## 12. Failure modes and degradation

Problems found in the code, with their location. None were reproduced against live data or a database. Items marked **Fixed (#714)** were fixed under issue #714; the rest are open and tracked in #715 to #718.

1. **"Invested" and "Portfolio value" use different holdings.** `DashboardPageClient.tsx:57` sums value over priced holdings only; `:58` sums the cost of all holdings. The "Invested" pill therefore includes the cost of unpriced holdings while the value does not. Nothing on the card says how many holdings have no price. **Fixed (#714).**
2. **A stored brief is shown for up to 24 hours, but the server reuses it for 6 hours.** `portfolio/route.ts:18` sets `TTL_MS` to 6 hours. `briefAge.ts:10` and the card's `maxAgeMs` use 24 hours. `getCachedInsight` (`insights.ts:44-53`) ignores the TTL and the hash, so the page shows a brief the POST would regenerate, from six hours to a day old, with no sign of it. **Open (#715).**
3. **The page never checks the input hash.** The stored row carries `inputHash`, but neither the page nor the card compares it with today's facts. A brief written before the holdings changed is shown as current until the user regenerates. **Open (#715).**
4. **Cache key moves with small day-change swings.** `portfolio/route.ts:47-62` rounds the day change to Rs 100. A regenerate after a move of about Rs 100 calls the model again, even within the TTL. Inferred from the code; the cost was not measured. The holdings part of the key was fixed in #770. **Open (#715).**
5. **"Top gainers (watchlist)" is not the user's watchlist.** `DashboardPageClient.tsx:102-103` titles the panels "(watchlist)". `quotes.ts:62` draws them from `WATCHLIST` (`watchlist.ts`, 11 fixed large caps). A user with a different watchlist will not see it here. Copy problem. **Fixed (#714).**
6. **The value chart is built from today's quantities, and the card does not say so.** Fixed in #770: `HeroPortfolioCard.tsx` shows the caption "Past values use what you hold today, not your transaction history." when the chart has more than one point. The history itself still uses today's quantities (`portfolioHistory.ts:8-11`).
7. **A failure in the notifications read fails the whole page.** `page.tsx:32` calls `listNotifications` without a catch, unlike `getCachedInsight` (`page.tsx:34`, which has one) and `resolveHasAiKey` (which catches internally). If MongoDB is unreachable, the dashboard errors. Inferred from the code; the error path was not run. **Fixed (#714).**
8. **The AI key check fails open.** `userAiConfig.ts:105-111` returns `true` when the key lookup throws. The card then shows "Generate brief", and the POST can fail. The card hides the `no_ai_key` reason and shows the generic message (`StructuredBriefCard.tsx:161`). **Open (#718).**
9. **Only the 20 newest notifications feed the alerts card.** `page.tsx:27-38` reads `listNotifications(userId, 20)` and then filters to alerts. If 20 newer system notices exist, a triggered alert from the last seven days is not shown. **Fixed (#714).**
10. **Stale service quotes are not labelled or checked.** The service stamps `as_of` with the time of the request (`ingestion/quotes.py:76`), so checking its age on the Next side would catch nothing; the service has to report the trade time. Yahoo quotes older than seven days are dropped (`yahooQuote.ts:83`, `:88`). The service's `/quote` fallback is used as is (`fundamentalsApi.ts:198-210`), and nothing on the page shows an as-of time. Whether the service checks freshness was not read. **Open (#715).**
11. **Movers make one service call per symbol.** `quotes.ts:62` calls `getQuote` for each of the 11 symbols. Each `getQuote` (`quotes.ts:17-18`) calls the service's `/quote` with a single symbol, and each `getCompany`. The batched `getQuotes` (`quotes.ts:35`) is not used for movers. Cost: about 22 requests and 11 separate quote calls on every uncached page load. Measured: no. **Fixed (#714).**
12. **The whole page waits for every read.** `page.tsx:24` runs holdings first, then the `Promise.all` at `:27-37` waits for all nine reads, including the 11 mover quotes and the per-holding five-year price fetches. The folder has no `loading.tsx` and no `Suspense` boundary, so the user sees nothing until the slowest read finishes. **Partly fixed (#714): reads now start together and failures degrade; no Suspense or loading.tsx yet (#716).**
13. **Unlisted 502 on the brief route.** The POST returns 502 when generation fails (`portfolio/route.ts:61`), which the spec did not list. **Fixed (#715).**
14. **Mask does not cover every figure.** The index strip, the movers and the SIP leaderboard show prices and percentages unmasked. The movers are market prices, so this is intended; the copy does not say so. Minor. **Open (#718).**
15. **"Live data" eyebrow overstates.** `DashboardPageClient.tsx:66` says "Live data". Quotes are delayed on Yahoo (stock page doc) and the page shows no as-of time. Copy. **Fixed (#714).**
16. **Unbounded wait on the AI provider.** The brief route sets `maxDuration = 300` (`route.ts:16`). The card shows "Thinking…" with no timeout of its own. A slow generation holds the card in the loading state for up to five minutes. **Open (#715).**
17. **Localhost fallback.** `fundamentalsApi.ts:12` and `stockSip.ts:11` fall back to a localhost address. Without `FUNDAMENTALS_API_URL` every index, price and SIP row is missing, and the page shows empty cards without a warning. Same as the stock page (item 8). **Open (#718).**
18. **Missing dashboard module names.** `src/lib/dashboard/dashboardLayout.test.ts` and `movers.test.ts` exist, but there is no `dashboardLayout.ts` or `movers.ts`. The tests cover `criticalAlerts`, `heroMetrics`, `heroRanges` and `indexOrder`, and `quotes.ts` respectively. This is a naming issue, not a defect. **Open (#718).**
19. **`ActivityCard.tsx` has no importer in `src/`.** A search found no import of it outside its own file and CSS. **Fixed: the component and its CSS were removed as dead code.**
20. **Fallback empty states hide errors.** `getPortfolioValueHistories`, `getIndices`, `getScreenerFacets` and `getTopHistoricalSips` return empty values on failure (`fundamentalsApi.ts:127-137`, `screener.ts:61-66`, `stockSip.ts:24-29`). The user sees "Index data is temporarily unavailable" or an empty leaderboard, not an outage. Same shape as the stock page's item 7. **Partly fixed (#714, #715): the history read falls back and logs, and the IPO card names an outage; an empty SIP leaderboard still looks like "not synced yet".**

Open questions: (a) whether the service's `/quote` checks freshness (item 10, #715); (b) which logo host serves `CompanyLogo` and whether it is in the data-sources list (section 11); (c) whether `buildPortfolioFacts` (`briefPrompts.ts`) includes quantities (section 11); (d) the production cost of items 4 and 11.

## 13. Testing

Tests were run for the fixes in #714 (full suite 4,669 passing, see section 15); the table lists the files.

| Area | File | Notes |
| --- | --- | --- |
| Hero arithmetic | `src/lib/dashboard/heroMetrics.test.ts`, `dashboardLayout.test.ts` | The second file tests `criticalAlerts`, `heroMetrics`, `heroRanges` and `indexOrder` together. |
| Hero ranges | `src/lib/dashboard/dashboardLayout.test.ts` | 1W derived from the monthly series. |
| Value chart | `src/lib/dashboard/portfolioSeries.test.ts` | Gaps, complete days only. |
| Price periods | `src/lib/dashboard/pricePeriods.test.ts` | |
| Movers and SME exclusion | `src/lib/dashboard/movers.test.ts` | Mocks `./fundamentalsApi`. Confirms no SME mover. |
| Critical alerts | `src/lib/dashboard/dashboardLayout.test.ts` | Selection and severity (`criticalAlerts.ts`). `activityTags.test.ts` exists but was not read. |
| Quote freshness | `src/lib/dashboard/quoteFreshness.test.ts`, `yahooQuote.test.ts` | |
| Index order | `src/lib/dashboard/dashboardLayout.test.ts` | |
| Brief age | `src/lib/ai/briefAge.test.ts` | |
| Brief route | not found by file name | Not read for this page. |
| Stock SIP | `src/lib/dashboard/stockSip.test.ts` | Not read for this page. |
| Stock SIP card states | `src/lib/dashboard/sipLeaderboard.test.ts` | Failed, empty and successful responses; which rows each state keeps (#886). |
| Screener SIP route | `src/app/api/screener/sip/route.test.ts` | Includes the uncached 503 for an outage (#888). |
| Stock SIP outage rendering | `src/components/screener/sipOutage.test.ts` | Server-rendered card and screener tab: unavailable and no-data states (#888). |

Gaps visible from the file list:
- No component test for `DashboardPageClient`, `HeroPortfolioCard`, `StructuredBriefCard` or `HistoricalStockSipCard`. The project's test environment is node only (per the stock page doc), so component behaviour is untested.
- Since #714: tests for `loadEnrichedHoldings` (failing store), `listRecentAlerts`, `settle`, `indexFigures`, `buildSparkline`, the unknown day change in `computeHero` and `portfolioTotals`, and `getRecentInsight`. Still none for `page.tsx` (#718).
- No test for the brief route's cache hit path on this route (`insights/portfolio` has no `route.test.ts` in the listing).
- `movers.test.ts` still passes with the batched call; the call count itself is not asserted.
- E2E coverage of the dashboard was not checked.

## 14. Related ADRs and archive

- [0042](../decisions/0042-dashboard-hero-layout.md): the dashboard hero layout (the card, its ranges and its order).
- [0037](../decisions/0037-top-level-app-routes.md): top-level app routes, including `/dashboard`.
- [0057](../decisions/0057-structured-widget-briefs.md): structured widget briefs, the shape the card renders.
- [0088](../decisions/0088-stock-sip-simulator-and-metrics.md): the Stock SIP metrics shown in the leaderboard.
- [0024](../decisions/0024-live-quote-yahoo-finance2-and-stock-aggregate-endpoint.md): live quotes through yahoo-finance2 with the service as fallback.
- [0066](../decisions/0066-sme-stocks.md): SME stocks, and why movers exclude them.
- [0010](../decisions/0010-deployment-mode-gate.md): the deployment-mode gate and the self-host `local` user.
- [0005](../decisions/0005-clerk-auth.md): Clerk on hosted.
- [0014](../decisions/0014-alerts-engine-scope.md): the alerts engine behind the critical alerts card.
- [0012](../decisions/0012-portfolio-holdings-and-real-data-wiring.md): holdings storage.
- [0053](../decisions/0053-personal-access-tokens.md): personal access tokens (which routes they reach is now [ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)).
- [0054](../decisions/0054-unrestricted-mitra-local-only.md) and [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md): mode rules. The dashboard brief has no unrestricted variant.
- Related pages: [stock page and brief](./stock-page-and-brief.md) (the same cache and age patterns, and the stock links), [portfolio and import](./portfolio-and-import.md) (holdings and the "Manage holdings" target), [screener](./screener.md) (the SIP leaderboard's source and the sector list), [news and sentiment](./news-and-sentiment.md), [IPO tracker](./ipo-tracker.md) (the IPO card), [alerts and notifications](./alerts-and-notifications.md) (the alerts card's source), [auth and hosted gate](./auth-and-hosted-gate.md).
- Archive: `docs/archive/` was not searched for a dashboard build note for this page.

## 15. Review log

Reviewed on 2026-12-25 under issue #714 by five read-only agents (code, security, design, senior developer,
performance). Each finding was checked in the code before a decision. **Fix now** = fixed in this PR; **Issue** =
filed for later; **Reject** = not a defect. Nothing was run against live data.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Unknown day change counted as 0, so Today reads flat with a wrong base (dashboard and portfolio page) | code, design, senior dev | High | Fix now | `portfolioTotals.todayKnown`, `computeHero`, `ReturnBadge` |
| 2 | Holdings with no price left out of the value while Invested counts them; all-unpriced shows a rupee zero | code, design, senior dev | High | Fix now | `HeroPortfolioCard` note and dash |
| 3 | Dashboard re-implemented the totals inline instead of using `portfolioTotals` | senior dev | High | Fix now | `DashboardPageClient.tsx` |
| 4 | A MongoDB failure on holdings shows "No holdings yet" | code, senior dev | High | Fix now | `loadEnrichedHoldings`, error card |
| 5 | One failed read (notifications, AI key, history) takes down the whole page; no source starts before holdings load | code, design, senior dev, perf | High | Fix now | `settle()`, early `Promise.all` |
| 6 | Alerts picked from the newest 20 notifications of any kind | code, senior dev, perf | Medium | Fix now | `listRecentAlerts` |
| 7 | Index card prints NaN or "+0.00" in green for missing data; sparkline NaN path | code, design | High / Low | Fix now | `indexFigures`, `buildSparkline` |
| 8 | Mover rows, "Open Markets", "Manage holdings" are buttons that push routes | design | High | Fix now | `next/link` |
| 9 | Movers: one quote and one company call per symbol; "(watchlist)" title; "Live data" eyebrow | code, perf, senior dev, design | Medium | Fix now | `getWatchlistQuotes`, copy |
| 10 | Brief routes load all inputs before checking the cache, and the hash moves with prices | perf, senior dev | Medium | Fix now (15 min reuse window) | `getRecentInsight` |
| 11 | Portfolio brief can link any tag the model invents | senior dev, security | Medium / Low | Fix now | `allowedTickers` |
| 12 | `dayChangePct` and `dayChange` come from different numbers | senior dev | Low | Fix now | `enrichedHoldings.ts` |
| 13 | AI badge not violet; tabs have no pressed state | design | Medium | Fix now | `StructuredBriefCard`, `PillTabs` |
| 14 | Chart stats and 1W slice; chart caption; movers freshness; IPO card; brief hash and TTLs; openapi 502 | code, design, senior dev | Medium / Low | Issue | #715 |
| 15 | Suspense, timeouts, batched Yahoo quotes, RSC payload, client islands, missing indexes | perf | High / Medium | Issue | #716 |
| 16 | Minus sign, mask leaks, as-of, tab semantics, chart a11y, 44 px, tokens, DOM order | design | High / Medium | Issue | #717 |
| 17 | Tests, error boundary, dead component, logo host in data-sources | senior dev, code, doc writer | Low / Medium | Issue | #718 |
| 18 | Alert severity from an English regex; brief freshness boundary; movers universe; history snapshots | senior dev | Medium | Issue (ADR or design call) | #715 |
| 19 | Per-user scoping, prompt inputs, key handling, XSS and SSRF checks | security | n/a | Reject: checked and sound (one low-value href check noted in #715) | `store.ts`, `briefPrompts.ts` |
| 20 | The mask is cosmetic (data is in the page payload) | security | Low | Reject: accepted; settings copy should say it hides on screen only | `MaskContext.tsx` |

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` (also with `MONGODB_URI` unset) and
`pytest` (no Python changed). Not run: `npm run build` (CI), a browser, and anything against live Yahoo or the database.
The page-level changes (`settle`, early reads, error card) have no component or page test.

**Production checks for the maintainer after deploy:** (1) the dashboard loads and the hero shows value, Today and
Total; (2) a portfolio with one unpriced holding shows the "left out of this value" note; (3) index cards show a
dash, not zero, if the data service is down; (4) a stop-loss alert shows even with many other notifications;
(5) mover rows open in a new tab on middle-click; (6) generating the brief twice within 15 minutes does not call
the model the second time.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#770 (part of #715):** the brief key includes the holdings (symbol and quantity), the movers and watchlist change rules, and the hero caption.
- **#774 (dead code):** `ActivityCard` and its CSS were removed (finding 19 above).
- **#776 (part of #680, #710, #716):** the holdings and per-holding reads run in parallel, the Yahoo quotes are batched, and each read has a time limit (see section 3 and section 4 above).
- **#717 (design & a11y pass, 2026-12-26):** raised all 25 sub-`12px` font sizes across 11 dashboard CSS modules to `12px`, switched `LineChart` `.frame:focus-visible` to `var(--focus-ring)`, upgraded card titles on `MoverPanel`, `IpoOpenCard` and `HistoricalStockSipCard` from `<p>` to `<h2>` (with sentence case on the SIP card), expanded `MB` to `Mainboard`, used real minus signs (`−`) for negative GMP values, and added an `aria-label` repeating the unofficial GMP caveat. Note: earlier `#717` work also fixed the masked chart change and percentage. Local dev server was unreachable during verification; verify `/dashboard` live after the next deploy.
- **#718 (tests & data-source docs, 2026-12-27):** added unit tests for `getPortfolioValueHistories` (`src/lib/dashboard/portfolioHistory.test.ts`) and `GET /api/markets/overview` (`src/app/api/markets/overview/route.test.ts`), and documented the browser-fetched `api.dharun.dev` company-logo host in `docs/data-sources.md`. (`ActivityCard` was already removed in `#774`.)
- **#715 (chart & data correctness, 2026-12-27):** `lastPoints` now preserves ISO `d` dates, `1W` slices by the trailing 7 calendar days when dates are present (falling back to `WEEK_POINTS` otherwise), `relativeTime` accepts an optional `now` timestamp, and `IpoOpenCard` formats GMP with `en-IN` grouping and guards `closeText` against ISO strings containing a time component or invalid dates. (Earlier `#770` fixed the brief hash, movers/watchlist rules, and hero caption; `portfolioSeries.ts` already uses `downsampleKeepingExtremes`.)
- **#715 (2026-12-29):** the IPO card tells an outage from an empty list; the index, quote-fallback and IPO responses are checked with Zod (`dataServiceRows.ts`, bad rows dropped, an unreadable body treated as a failed read); the brief route's 502 is in `openapi.json`. On the Markets page, an empty market overview is no longer cached (in the process or, with `no-store`, at the CDN) and the market brief allows no ticker tags.
- **#716 (partial, 2026-12-27):** added lazy non-unique MongoDB indexes on `holdings` (`user_created`, `{ userId: 1, createdAt: 1 }`) and `insights` (`scope_key_user`, `{ scope: 1, key: 1, userId: 1 }`), and added `Cache-Control: public, s-maxage=60, stale-while-revalidate=120` to `GET /api/markets/overview`.
- **#886 (2026-12-29):** a failed SIP leaderboard filter change now shows an error with a retry instead of the previous filter's rows (`sipLeaderboard.ts` and its test). The card itself was not checked in a browser.
- **Still open:** the brief cost and TTL items (#715, item 4 above), and the remaining #716 items (Suspense boundaries, RSC payload, client islands).
- **#899 (2026-12-30):** a sector filter that matches nothing no longer says the figures are still coming. The wording is unit tested; the card was not checked in a browser.
- **#888 (2026-12-30):** an outage of the data service no longer shows the "figures will appear after the post-close sync" text on the SIP card. Not checked in a browser.
