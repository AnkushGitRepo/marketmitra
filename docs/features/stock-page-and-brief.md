# Stock page and brief

## 1. Summary and status table

The stock page at `/stock/[ticker]` is the single-company view: identity, a live price in the header, a 52-week range, six key tiles, an interactive price chart with a Stock SIP simulator, the Mitra 360 brief, a computed data panel (signal matrix and valuation sensitivity), and a deep-dive tab bar (financials, peers, shareholding, news, filings, agent journal, the user's own thesis). It is server-rendered per request. Fundamentals come from `services/fundamentals-api`, prices and the live quote from Yahoo through `yahoo-finance2` (ADR 0024), and the page's news from the shared news feed.

The Mitra 360 brief is a model-written read of five fixed factors (quality, growth, valuation, ownership, risk). It is generated only when the user asks, with the user's own AI key, and cached per user, symbol and prompt mode for 24 hours. Every number the brief and the data panel show is computed in code from data the app already holds. A figure that cannot be computed is shown as "not available", never estimated.

| Item | Value |
| --- | --- |
| Owner area | Page: `src/app/(app)/stock/[ticker]/` (`page.tsx`, `StockPageClient.tsx`, `loading.tsx`, `opengraph-image.tsx`). Components: `src/components/stock/`. Pure logic: `src/lib/stock/`. Brief: `src/lib/ai/stockBrief.ts`, `stockInput.ts`, `stockSignalsServer.ts`. Routes: `src/app/api/stock/[ticker]/` (`route.ts`, `live`, `candles`, `prices`, `sip-history`), `src/app/api/insights/stock-brief/route.ts`, `src/app/api/insights/stock/route.ts`. Aggregate: `src/lib/dashboard/stockAggregate.ts`. Live quote: `src/lib/dashboard/yahooQuote.ts`, `src/lib/dashboard/fundamentalsApi.ts` (`getQuotes`). Charts: `src/components/pro-chart/` (`useCandles.ts`, `useChartBars.ts`). Service: `services/fundamentals-api/app/api/routes/companies.py`, `financials.py`, `prices.py`, `quote.py`, `documents.py`, `services/fundamentals_service.py`, `app/api/deps.py`. |
| ADRs | [0024](../decisions/0024-live-quote-yahoo-finance2-and-stock-aggregate-endpoint.md) (live quote, stock aggregate), [0031](../decisions/0031-stock-chart-workspace-lightweight-charts.md) (chart workspace), [0056](../decisions/0056-stock-brief-360.md) (360 brief), [0057](../decisions/0057-structured-widget-briefs.md) (structured widget briefs), [0066](../decisions/0066-sme-stocks.md) (SME stocks), [0073](../decisions/0073-ipo-brief-research-and-unrestricted-verdict.md) (verdict item pattern, shared with IPO), [0088](../decisions/0088-stock-sip-simulator-and-metrics.md) (stock SIP simulator). Mode rules: [0054](../decisions/0054-unrestricted-mitra-local-only.md), [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md). |
| Issue | [#707](https://github.com/AnkushGitRepo/marketmitra/issues/707) |
| Last reviewed | 2026-12-24, read from code. No database, network, test or environment calls were made for this page. ADR files were identified by name only and not read in full. The archive was not searched. Live Yahoo behaviour and the production data service were not inspected. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Header: name, SME badge, sector and industry, watchlist, board, "Set alert" | Built (`StockPageClient.tsx`, `WatchlistButton.tsx`, `ConvictionButton.tsx`, `AlertModal`). |
| Live price in the header, polled while the market is open and the tab is visible | Built (`useLiveQuote.ts`, `/api/stock/[ticker]/live`). Falls back to the last close when no live quote exists. |
| 52-week range bar | Built (`RangeBar.tsx`, `range52.ts`). Prefers the quote's range, falls back to the last 252 daily bars. |
| Six key tiles (market cap, P/E, P/B, peer median P/E, dividend yield, ROE) | Built (`KeyTiles.tsx`, `keyRatios.ts`). |
| Price chart: ProChart (lightweight-charts) with daily and intraday timeframes, and a mobile range strip | Built (`StockChart.tsx` dynamic import with `ssr: false`, `StockChartPanel.tsx`, `pro-chart/`). Intraday data depends on Yahoo. |
| Stock SIP simulator (10-year history, Nifty 50 benchmark) | Built (`StockSipSimulator.tsx`, `lib/stock/sip*.ts`, `/sip-history`). Caveats are shown on the page. |
| Mitra 360 brief: five points, cached 24 hours, regenerate on demand | Built (`MitraBrief.tsx`, `/api/insights/stock-brief`). Guarded by default. |
| Signal matrix and valuation sensitivity (no AI key needed) | Built (`SignalMatrix.tsx`, `SensitivityCard.tsx`, `signals.ts`, `sensitivity.ts`). |
| Financials: statement tables and charts (P&L, balance sheet, cash flow) | Built (`FinancialsPanel.tsx`, `StatementChart.tsx`, `lib/stock/finSeries.ts`, `chartScale.ts`). |
| Peers table (P/E, market cap, ROCE, growth) | Built (`PeersPanel.tsx`). |
| Shareholding pattern (promoter, FII, DII, others) | Built (`DeepDive.tsx`, `ShareholdingBarChart`). |
| Filings list (annual reports, links to BSE-hosted PDFs) | Built (`DeepDive.tsx`). Collapsed to four rows with "View all". |
| Stock news (six headlines, tone badges) | Built (`DeepDive.tsx`, `NewsList`). |
| Thesis and entry snapshot ("My journal") | Built (`ThesisCard.tsx`, `lib/stock/thesis.ts`). |
| Agent journal (analyst write-up) | Built, but owned by the analyst desk. Only the tab entry point is covered here (`DeepDive.tsx`, `DossierReader`). |
| Sensitivity: "Profit growth needed to reach the peer P/E" | Built. Arithmetic only, not a forecast. |
| Staleness shown for fundamentals, ratios or the brief's inputs | **Not built.** Only the brief's generated time and news headline times are shown (see section 12). |
| Brief input shows the price it was written at | **Not built.** |
| Concall commentary, management profiles, pledged shares, analyst reports, 5-year median multiples | **Not in our data.** The page says so (`STOCK_DATA_GAPS`, `sensitivity.ts:18`, SignalMatrix footnote). |

## 2. Goals and non-goals

Goals (as implemented):

- Every figure on the page comes from a stored or public source the app already reads, with arithmetic done in pure functions that have tests (`src/lib/stock/*.ts`).
- A missing figure is shown as "not available" or a dash. It is never zero and never estimated (`signalFormat.ts`, `keyRatios.ts` `DASH`, `sensitivity.ts`).
- The page renders without an AI key. The data panel, the sensitivity card and the chart need no model call. Only the brief needs a key.
- The brief is guarded by default. It describes factors and never gives a buy or sell view (`STOCK_BRIEF_SYSTEM`, `sanitizeBrief`). Valuation verdicts and an entry view exist only in unrestricted mode.
- The page streams. The live quote is not awaited on the server, so the rest of the page shows first (`page.tsx:107-111`, `Suspense` in `StockPageClient.tsx`). The signed-in user is read in parallel with the market data, not before it (#776).

Non-goals (as implemented today):

- No buy, sell or target-price advice. No forecast. The sensitivity lines say they are arithmetic.
- No intraday or tick-level data beyond what Yahoo's chart endpoint returns. The chart's 1-minute to 1-month timeframes depend on Yahoo.
- No historical 5-year median multiples. No pledged-share data. No concall or management text (see `STOCK_DATA_GAPS`).
- No per-company news ranking. The page shows the six newest stored headlines for the symbol.
- No write to fundamentals data from the page. Ingestion happens in the service on read, in the background jobs, or in the stock analysts' daily job (outside this page).

## 3. User flows

**Open a stock.** A user reaches the page from search, from a holding, a watchlist, a news tag or the Mitra chat. `/stock/[ticker]` is behind sign-in on hosted (`proxy.ts`, the protected list includes `/stock(.*)`). `page.tsx` upper-cases the segment and loads, in one round, the company, ratios, shareholding, peers, documents, six news items, the P&L, balance sheet and cash-flow statements, five years of daily prices, and the viewer's AI state (key present, cached brief, prompt mode). The header quote is started but not awaited. If the company is unknown or the service is down, the page shows a "Couldn't load data" card (`page.tsx:74-82`). The two cases look the same to the user.

**Read the header.** The first paint shows the server-side price (the live quote if it has already resolved, else the last close). While the market is open and the tab is visible, `useLiveQuote` calls `/api/stock/{symbol}/live` every `pollMs` (15 seconds hosted, about 7.5 seconds local, see section 5). A failed poll keeps the last value. The day change is the live price against the live previous close, or the stored previous close.

**Read the data panel.** The signal matrix and the sensitivity card are computed on the server from the same loaded data, once the live quote has resolved (`page.tsx:125-140`). They need no key and make no model call.

**Get the Mitra brief.** The brief shows any cached brief for this user, symbol and mode (`page.tsx:87-97`). A user with no key sees the key set-up prompt (`InlineKeySetup`). "Generate" posts `{ symbol, force }` to `/api/insights/stock-brief`. "Regenerate" posts with `force: true`. The flow is in section 4. Since #707 a brief written in the last 24 hours in the same mode is returned by `POST` before any data is loaded, and the card shows when it was written.

**Chart.** The chart loads five years of daily bars from the page (`prices?period=5y`), and switches to the timeframe candles from `/candles` on demand, polling the newest bars on the timeframe's cadence (`useCandles.ts`). The range tabs (1M to ALL) set the window. The page's Mitra context follows the chosen range (`CONTEXT_PERIOD`, `StockPageClient.tsx:38-46`).

**Stock SIP simulator.** A tab in the chart panel. The user picks an amount (2,000, 5,000, 10,000 or 25,000 rupees), a period (1, 3, 5 or 10 years), a frequency (monthly or weekly) and a yearly step-up (0, 10 or 15 percent). The client fetches `/sip-history` once and computes the whole-share simulation in the browser (`sip.ts`).

**Watch, board and alert.** "Add to watchlist" and "Add to board" use the watchlist and conviction routes. The board button renders nothing until the board has been read, or if it cannot be read (`ConvictionButton.tsx:27`). "Set alert" opens `AlertModal` for the symbol. The alert link is `/alerts?new=1&symbol=`.

**Thesis.** The "My journal" tab shows the user's note titled `Thesis: SYMBOL`, the snapshot from their most recent buy entry and the unrealised return against it (`ThesisCard.tsx`, `thesis.ts`).

## 4. Architecture

Component view. Solid boxes are code paths. External sources are their own nodes.

```mermaid
flowchart LR
  Browser["Browser"]

  subgraph Next["Next.js app"]
    Page["(app)/stock/[ticker] page.tsx (server)"]
    Client["StockPageClient (client)"]
    LiveSec["LiveSection: header price, RangeBar, KeyTiles"]
    Brief["MitraBrief, SignalMatrix, SensitivityCard"]
    Chart["StockChartPanel, StockChart (ProChart), StockSipSimulator"]
    Deep["DeepDive: FinancialsPanel, PeersPanel, shareholding, news, filings, ThesisCard"]
    Btns["WatchlistButton, ConvictionButton, AlertModal"]
    Live["useLiveQuote (poll)"]
    Pure["lib/stock: signals, sensitivity, keyRatios, range52, finSeries, chartScale, sip, sipHistory, thesis"]
    Agg["lib/dashboard/stockAggregate.ts (GET /api/stock/{ticker})"]
    RAgg["api/stock/[ticker] (aggregate)"]
    RLive["api/stock/[ticker]/live"]
    RCandles["api/stock/[ticker]/candles"]
    RPrices["api/stock/[ticker]/prices"]
    RSip["api/stock/[ticker]/sip-history"]
    RBrief["api/insights/stock-brief (POST, ai tier)"]
    RStock["api/insights/stock (POST, not used by the page)"]
    BriefLib["lib/ai/stockBrief.ts (parse, sanitise, prompt)"]
    SigBundle["lib/ai/stockSignalsServer.ts (loadSignalBundle)"]
    Input["lib/ai/stockInput.ts (gatherStockInput)"]
    Cache["lib/insights.ts (getOrGenerate, getCachedInsight)"]
    Mode["lib/ai/promptModeStore.ts, lib/auth/privilegedModes.ts"]
    Yq["lib/dashboard/yahooQuote.ts (getQuotes)"]
    Yc["lib/dashboard/yahooCandles.ts"]
    Ysip["lib/stock/sipHistory.ts"]
    News["lib/dashboard/newsApi.ts"]
    FApi["lib/dashboard/fundamentalsApi.ts"]
  end

  subgraph FA["services/fundamentals-api (FastAPI)"]
    Companies["companies.py: /companies/{symbol}, ratios, shareholding, peers"]
    Fin["financials.py: /financials/{statement_type}"]
    Pr["prices.py: /prices?period="]
    Qt["quote.py: /quote?symbols= (fallback)"]
    Docs["documents.py: /documents"]
    Svc["services/fundamentals_service.py (TTL refresh on read)"]
    Pg[("Postgres: companies, ratios, financial_line_items, prices, shareholding, peers, documents")]
  end

  AI["AI provider (user's own key)"]
  Yahoo["Yahoo Finance (quote, chart)"]
  Tiers["Upstream tiers: BSE, Screener.in, Yahoo (service side)"]
  Gnews["Google News RSS and RSS feeds (via news service)"]

  Browser --> Page
  Page --> Client
  Client --> LiveSec
  Client --> Brief
  Client --> Chart
  Client --> Deep
  Client --> Btns
  LiveSec --> Live
  Live -->|"GET live, every pollMs"| RLive
  Chart -->|"GET candles, GET prices"| RCandles
  Chart -->|"GET prices 5y (client fallback)"| RPrices
  Chart --> RSip
  Brief -->|"POST {symbol, force}"| RBrief
  Page -->|"server reads"| FApi
  Page --> News
  Page --> Yq
  Page --> BriefLib
  Page --> Pure
  Brief --> Pure
  RAgg --> Agg
  Agg --> FApi
  Agg --> Yq
  RLive --> Yq
  RCandles --> Yc
  RPrices --> FApi
  RSip --> Ysip
  RBrief --> Mode
  RBrief --> SigBundle
  RBrief --> Cache
  RBrief --> BriefLib
  RBrief --> AI
  RStock --> Input
  RStock --> Cache
  SigBundle --> Pure
  SigBundle --> FApi
  SigBundle --> Yq
  Input --> FApi
  Input --> News
  Yq --> Yahoo
  Yc --> Yahoo
  Ysip --> Yahoo
  Yq -->|"fallback for unresolved symbols"| Qt
  FApi --> Companies
  FApi --> Fin
  FApi --> Pr
  FApi --> Docs
  Companies --> Svc
  Fin --> Svc
  Pr --> Svc
  Docs --> Svc
  Svc --> Pg
  Svc --> Tiers
  News --> Gnews
  Cache --> Pg
```

Main-request sequence: a page load, including the deferred live quote and the first poll.

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant P as page.tsx (server)
  participant F as fundamentals-api
  participant Y as Yahoo (via yahoo-finance2)
  participant C as StockPageClient
  participant L as /api/stock/{t}/live
  U->>P: GET /stock/RELIANCE (hosted: sign-in via proxy.ts)
  P->>P: getCurrentUserId, then AI state (key, cached brief, mode)
  par Server round (awaited)
    P->>F: company, ratios, shareholding, peers, documents
    P->>F: news (6 items, lazy news refresh may run)
    P->>F: P&L, balance sheet, cash flow
    P->>F: prices 5y
  end
  P->>P: toBars, latest and previous close, briefInitial (mode must match)
  P-->>U: HTML streams (quote, signals and brief are promises)
  par Deferred quote (not awaited by the page)
    P->>Y: getQuotes([symbol]), Yahoo first, service /quote for gaps
    Y-->>P: price, prev close, 52-week range
  end
  P->>P: buildSignals (after quote), range52, sensitivity inputs
  P-->>C: streamed props resolve (LiveSection, BriefSection)
  C->>C: useLiveQuote starts, first tick after 15 s
  loop while market open and tab visible
    C->>L: GET /live
    L->>Y: one quote, shared per process (2 s local, 7 s hosted)
    Y-->>L: quote
    L-->>C: price, prevClose, pollMs, marketOpen
    C->>C: setQuote if changed, next tick after pollMs
  end
```

Brief generation and caching: the POST path and what it reads and writes.

```mermaid
flowchart TD
  Click["User clicks Generate or Regenerate"] --> Post["POST /api/insights/stock-brief {symbol, force}"]
  Post --> Rate{"ai tier: 15 per min authed, 6 anon"}
  Rate -->|"over"| R429["429"]
  Rate -->|"ok"| Auth{"getCurrentUserId"}
  Auth -->|"none"| R401["401"]
  Auth -->|"ok"| Body{"zod: symbol 1 to 20 chars, force boolean"}
  Body -->|"bad"| R422["422"]
  Body -->|"ok"| Key{"getUserAiConfig: own key; env key only on self-host"}
  Key -->|"none"| R400["400 no_ai_key"]
  Key -->|"found"| Mode["resolvePromptMode: guarded unless admin on hosted or local on self-host with the preference on"]
  Mode --> Bundle["loadSignalBundle: company, ratios, peers, P&L, BS, CF, shareholding, news 10, prices 5y, quote"]
  Bundle -->|"no company"| R502a["502 Could not load data"]
  Bundle --> Sig["buildSignals (live price, 52-week range, news tone)"]
  Sig --> Hash["hashInput of signals, news titles, mode (sha256, 32 hex chars)"]
  Hash --> Hit{"row for user, symbol, scope exists, same hash, under 24 h, and not force?"}
  Hit -->|"yes"| Cached["return cached brief, meta.cached = true, no model call"]
  Hit -->|"no"| Gen["generateInsightText: STOCK_BRIEF_SYSTEM (guardrail), buildBriefPrompt, 12000 max output tokens"]
  Gen -->|"provider error"| R502b["502 with provider error"]
  Gen --> Parse{"parseBrief: JSON, or salvage of complete point objects"}
  Parse -->|"unreadable"| Log1["log warn, 502 message"]
  Parse -->|"cut off and under 4 points"| Log2["log warn, 502 cut-off message, not cached"]
  Parse -->|"ok"| San["sanitizeBrief: guarded drops valuation and entry"]
  San --> Store["upsert row: content {brief, mode}, model, generatedAt"]
  Store --> Done["return brief, mode, generatedAt, meta.cached = false"]
```

State diagram: the lifecycle of a stored brief row.

```mermaid
stateDiagram-v2
  [*] --> None: no row for user, symbol, scope
  None --> Fresh: generate succeeds (content, hash, generatedAt)
  Fresh --> Fresh: POST with same hash under 24 h (served from cache)
  Fresh --> Stale: 24 h pass (page still shows it, POST regenerates)
  Fresh --> Replaced: POST with a different hash (price, news or mode changed) regenerates
  Stale --> Replaced: POST regenerates
  Replaced --> Fresh: generation succeeds
  Fresh --> Replaced: force true
```

Rows are updated in place, so a row never returns to `None` once written.

## 5. Domain rules

**Live quote and header.** `getQuotes` asks Yahoo first (`yahoo-finance2`, the symbol with `.NS`, and for SME the `-SM.NS` or `-ST.NS` suffix when the plain line is stale, `yahooQuote.ts:77-90`). Symbols Yahoo does not return are asked of the service's `/quote` endpoint (BSE only, `quote.py`, which returns nothing until a `bse_code` is populated, ADR 0126, so Yahoo is the only working source). A symbol neither source resolves is absent, never priced at zero. The live route's own cache is per process: 7 seconds hosted, 2 seconds local (`live/route.ts:12-13`). `pollMs` is the Day timeframe's poll (30 seconds hosted) halved, so 15 seconds hosted and at least 5 seconds local (`timeframes.ts:153-156`). The client polls only while `isMarketOpen` is true and the tab is visible.

**Price used for valuation.** The page's signals use the live price when it has resolved, else the last close (`page.tsx:131`). The brief route uses the live price, else the last close (`stockSignalsServer.ts:43-45`). P/B and the 200-day and 52-week distances therefore move with the live price. P/E, market cap and the other key tiles come from the stored ratios (see below).

**Header day change (#770).** `headerCloses` (`src/lib/stock/headerCloses.ts`): a live price is compared only with its own previous close. A live price without one shows no day change, and the stored pair is used together. Before #770 a live price could be compared with a stored close one or two sessions back.

**52-week range.** `resolveRange52` uses the quote's 52-week high and low when both are present and the high is above the low. Otherwise it uses the high and low of the last 252 daily bars (`range52.ts:27-38`). `rangePosition` clamps to 0 to 100 and labels the ends within 10 points as "Near its 52-week high" or "Near its 52-week low" (`range52.ts:40-49`).

**Key tiles (`keyRatios.ts`).** Market cap (stored ratio, crore), P/E (stored ratio `Stock P/E`, 1 decimal), P/B (price divided by stored book value, shown only when book is above zero), peer median P/E (median of non-target peers with a positive P/E, `keyRatios.ts:25-34`), dividend yield and ROE (stored ratios). A missing value is an em dash. Note that P/E and market cap come from the stored ratios, which are refreshed at most every 24 hours (`ratios_cache_ttl_hours`), while P/B moves with the live price. The tiles do not say so (section 12).

**Signal matrix (`signals.ts`).**
- Valuation: P/E from `Stock P/E`. P/B as price over book value (null when book is zero or below). Peer median P/E as above. P/E versus peers is `(pe / median - 1) * 100`, shown only when the median is above zero. A zero or negative P/E is treated as not available (`peFromRatios`), so a loss-maker is never shown as cheap (#707).
- Quality: ROCE and ROE from stored ratios. Debt/equity is latest Borrowings over (Equity Capital plus Reserves), and is null for a financial company or when net worth is not above zero. The latter is flagged (`noNetWorth`, from the balance sheet, or a negative book value when there is none), and the page and the brief prompt say that net worth is zero or negative (#893). Free cash flow is the latest `Free Cash Flow` value. A financial company is detected by `financ`, `bank` or `insur` in the sector or industry text (`signals.ts:107`), and shows no debt or free-cash-flow figure.
- Growth: sales CAGR and profit CAGR over the last four annual points (three intervals). A CAGR is shown only when the first and last of those points are exactly three years apart on the same year-end month (`spansYears` in `src/lib/periodSpan.ts`, #955, the data service's rule), and it needs positive endpoints. The Financials chart view's 5-year sales growth likewise needs columns five financial years apart. Otherwise the 3y figure is not available, never a figure labelled 3y from a different span. Sales labels tried in order: `Sales`, `Revenue from Operations`, `Revenue`. Latest-quarter sales and profit growth come from the peer row flagged as the target. Only annual rows are used: quarterly filing rows share the statements and can share a period end with the annual figure, so they are ignored (#707). A filed quarter or half year is stored as `quarterly` or `irregular`, never `annual`, even when the filing's subject also says "year" (#965: `filing_discovery.py` labels the P&L by its first column, and the cash flow and balance sheet by the year to date). The Financials table shows the annual figure where both end on one date, and the headline P&L summary given to AI prompts uses annual rows only.
- Ownership: promoter, FII and DII percentages from the latest quarter, with the change against the previous quarter. Promoter change over four quarters compares with the same quarter a year earlier. A change is not available when the quarter it compares with is missing (`rowQuartersBefore` in `src/lib/periodSpan.ts`, #929). A half-yearly (SME) filer therefore has no previous-quarter change, only the year-on-year one. "Others" is 100 minus the three.
- News tone: the share of positive and negative headlines in the list passed in. Neutral is the remainder.
- Technical: distance from the 52-week high, and distance from the 200-day average (the mean of the last 200 daily closes). The distance from the 52-week high is zero or negative by definition, so it is never coloured as a loss (#770).
- Coverage: count of financial years, headlines and shareholding quarters, shown in the brief's "Built from" line.

**Sensitivity (`sensitivity.ts`).** Four lines, all arithmetic:
- Premium: P/E versus the peer median, as a percentage.
- Profit growth needed over three years to reach the peer P/E with the price unchanged: `(pe / median) ^ (1/3) - 1`. If the result is not above zero it reads "Already at or below the peer median".
- PEG: P/E divided by the three-year profit CAGR (percent). Needs a positive CAGR and a positive P/E.
- Profit growth less sales growth in the latest quarter, in points. Positive means profit grew faster than sales. One quarter can be unrepresentative, and the note says so.

Its guard requires P/E and median above zero. `buildSignals` and the key tiles now read the P/E through the same `peFromRatios`, so a negative P/E is a dash everywhere on the page (#707).

**Peer P/E.** The peers table comes from the service (`/companies/{symbol}/peers`), which takes it from Screener.in's peer table by column header (data-sources, Screener section). The median excludes the target row and ignores missing or non-positive P/Es. A stock with no usable peers gets "not available" for the median and the premium.

**Brief content.** The model gets one text block with the company name, sector and industry, the last close, and five labelled lines: QUALITY, GROWTH, VALUATION, OWNERSHIP, NEWS TONE, TECHNICAL, and up to ten headlines wrapped as untrusted text (`buildBriefPrompt`, `stockBrief.ts:171-190`). Each figure is either a number or "not available". The valuation line also states that historical five-year medians are not available. The prompt does not include the company's About text (`about: null` in `loadSignalBundle`), the raw ratios, holdings in the user's portfolio or any user identity.

**Brief output.** The model is asked for JSON with a `points` array. Keys are `quality`, `growth`, `valuation`, `ownership`, `risk`, at most one point each (`POINT_KEYS`). Signals are `strength`, `neutral` or `concern`, and unknown words read as neutral. Text is cut at 320 characters. Keys are normalised from titles by topic word (`KEY_TOPICS`). If the whole reply does not parse, complete point objects with a `text` field are salvaged. Points are sorted into the fixed key order. A brief with fewer than four points is logged as unexpected, and a cut-off reply with fewer than four points is not cached (`stock-brief/route.ts:74-85`).

**Modes.** Guarded (default): points only. Unrestricted (ADR 0054, 0070): may also carry `valuation` (one of undervalued, fairly valued, overvalued, unclear) and an `entry` sentence. `sanitizeBrief` removes the verdict fields in guarded mode, and the guarded system prompt tells the model not to write them. Labels: guarded shows "Strength", "Concern", "Neutral"; unrestricted shows "Bullish", "Bearish", "Neutral" (`signalLabel`). Mode is resolved on the server: a non-admin on hosted is always guarded, and self-host is unrestricted only when the user's preference is on (`promptModeStore.ts`, `privilegedModes.ts`).

**Chart and candles.** Candles come from Yahoo's chart endpoint. The full-history cache is 60 seconds hosted and 5 seconds local. The tail cache used for polling is 2 seconds local (the hosted tail value was not read). Bars are oldest first, and a still-forming bar is snapped to its bar start so the next poll replaces it (`yahooCandles.ts:36-60`). Intraday offsets are applied for 30-minute and 1-hour bars (`BAR_OFFSET_S`). `/candles` accepts `last` between 1 and 50 for the poll.

**Part-year columns (#972).** A Financials table date with no annual figure is headed "(quarter)" when its rows are all quarterly, or "(not 12m)" when any is irregular. Charts and the summary above them leave both out and name them (`pivotFinancials`, `annualColumns`). A cash flow or balance sheet quarter that closes the financial year runs from its start, so it is the year's and is not marked. The closing month is read from the annual periods of the statement and the profit and loss, and is March when there are none (#988, #1007).

**Chart scale and financials.** Statement charts use `niceScale` for the axis, with zero included on request. Charts can be grouped, stacked or lines (`finSeries.ts`, `chartScale.ts`). Phones show the latest four periods (`MOBILE_PERIODS`) with a way to show all (`finView.ts`). Rows that are mostly empty are split out (`splitSparseRows`).

**Stock SIP (ADR 0088).** Whole shares only. Each instalment buys the largest whole number of shares the amount allows, and the leftover cash carries forward. Amounts are fixed: 2,000, 5,000, 10,000 and 25,000 rupees. Years: 1, 3, 5 and 10. Frequency: monthly or weekly. Step-up: 0, 10 or 15 percent a year. XIRR and dates reuse `lib/funds/sip`. The benchmark is the Nifty 50 (`^NSEI`) over the same dates. The history is split-adjusted closes with no dividends, and the page labels the result as a price-return approximation. The server loader covers ten years plus a 21-day buffer (`sipHistory.ts:16`). Symbols try the plain `.NS` line, then the SME series suffixes.

**Thesis and entry snapshot (`thesis.ts`).** The thesis is the user's note with title `Thesis: SYMBOL` and that symbol tag. The newest one wins. The entry snapshot is the newest journal entry with event `buy`. Unrealised return is `(ltp - avg price) / avg price` in percent, null without a price or with a non-positive cost.

**SME (ADR 0066).** `is_sme` comes from the service's company master. The header shows an SME badge and a note: smaller, thinner trading, and half-yearly results, so some figures may be missing. Yahoo quotes for SME use the series-suffixed tickers. SME rows have no market cap or P/E from Yahoo, so those come from the stored ratios.

**Watchlist and board.** The watchlist button creates a default list when none exists and adds the symbol. The board button adds the stock to the conviction board (kind `stock`). Both are per user. Their rules are in their own feature pages.

## 6. API reference

Public routes (Next app). Checked against `public/openapi.json` on 2026-12-24. Responses are the status codes the route code returns.

| Method and path | Auth | Parameters | Responses (from code) | In `public/openapi.json` | Notes |
| --- | --- | --- | --- | --- | --- |
| GET `/api/stock/{ticker}` | none (public, default rate tier on hosted) | `ticker` (`parseTicker`, section 11), `sections` (comma list from `STOCK_AGGREGATE_SECTIONS`) | 200 bare JSON, 400 `invalid_sections`, 404 bare JSON with `found: false` | 200, 400, 404 listed; `invalid_ticker` is not described. `sections` has no enum in the spec. 429 not listed. | Not used by the page. Shares `getStockAggregate` with the MCP `get_company_fundamentals` tool (ADR 0024). Bare JSON, not the `{success, data, error}` envelope, on purpose (`route.ts` comment). |
| GET `/api/stock/{ticker}/live` | none (default tier) | `ticker` (`^[A-Za-z0-9&._-]{1,20}$`) | 200 envelope with `price`, `prevClose`, `changePct`, `asOf`, `pollMs`, `marketOpen`; 400 `invalid_ticker`; 404 `unknown_symbol` (#775, see below); 502 `quote_unavailable` | 200, 400, 502. 404 `unknown_symbol` is listed in `openapi.json` (#775). The description's cadence (15 s hosted, about 7.5 s local) matches the code. 429 not listed. | |
| GET `/api/stock/{ticker}/candles` | none (default tier) | `ticker`, `interval` (1m, 5m, 15m, 30m, 1h, 1d, 1w, 1mo), `last` (1 to 50) | 200 envelope with `bars`, `pollMs`, `marketOpen`; 400 `invalid_ticker`, `invalid_interval`, `invalid_last`; 404 `unknown_symbol` (#775); 502 `candles_unavailable` | 200, 400, 502. The `interval` enum matches. 429 not listed. | |
| GET `/api/stock/{ticker}/prices` | none (default tier) | `ticker`, `period` (1mo, 6mo, 1y, 5y; default 5y) | 200 envelope with `bars` and a 30 s `max-age` cache header; 400 `invalid_ticker`, `invalid_period`; 502 `price_history_unavailable` | 200, 400, 429, 502 | The page fetches 5 years of bars on the server through the service, and the client uses this route only as a fallback. |
| GET `/api/stock/{ticker}/sip-history` | none (default tier) | `ticker` | 200 envelope with 10-year closes and a Nifty benchmark, 5-minute `max-age` cache header; 400 `invalid_ticker`; 404 `unknown_symbol` (#775); 502 `sip_history_unavailable` | 200, 400, 429, 502 | Cache TTL in code is 15 minutes hosted, 1 minute local (`sipHistory.ts:19`). `docs/data-sources.md` says 12 hours (section 12). |
| POST `/api/insights/stock-brief` | session (cookie or bearer, via `getCurrentUserId`) | body `{ symbol: string 1 to 20 chars, force?: boolean }` | 200 `{success, data: {brief, mode, generatedAt}, meta: {cached}}`; 400 `no_ai_key`; 401; 422 bad body; 429 (ai tier); 502 (no company, generation failed, cut-off or unreadable reply) | 200, 400, 401, 429 listed. 422 and 502 not listed. | The page's only brief call. Mode is resolved server-side and cannot be set by the body. |
| POST `/api/insights/stock` | session | body `{ symbol, force? }` | 200 `{success, data, meta}`; 400 `no_ai_key`; 401; 422 bad body (zod, `stock/route.ts:32`); 429; 502 (no company or generation failed) | 200, 400, 401, 429 listed. 422 and 502 not listed. | No page calls it (`stock/route.ts` header). Kept as a documented API. The spec says "Requires the user's own AI key". On self-host the env key is accepted (`userAiConfig.ts:85-87`), so the spec is incomplete. |

Internal fundamentals-api routes read by this page. Not in the public spec, and no auth is enforced in the service (`app/api/deps.py`, no bearer dependency on these routes in the files read):

| Method and path | Used by | Notes |
| --- | --- | --- |
| GET `/companies/{symbol}` | page, aggregate, brief | 404 unknown symbol; 422 invalid symbol (`_SYMBOL_RE`, 1 to 30 characters); 502 resolve failure. The About text is fetched once and cached indefinitely (`get_about`). |
| GET `/companies/{symbol}/ratios` | page, brief, aggregate | Stored ratios, refreshed at most every `ratios_cache_ttl_hours`. |
| GET `/companies/{symbol}/shareholding` | page, brief, aggregate | Stored quarterly rows. |
| GET `/companies/{symbol}/peers` | page, aggregate, brief | Peer rows with the target flagged. |
| GET `/companies/{symbol}/documents` | page, aggregate | Annual report and filing links (BSE-hosted PDFs). Cached 24 hours on the Next side. |
| GET `/companies/{symbol}/financials/{statement_type}` | page, brief, aggregate | `profit_and_loss`, `balance_sheet`, `cash_flow`. Cached 6 hours on the Next side. |
| GET `/companies/{symbol}/prices?period=` | page, brief, sip, candles fallback | `1mo`, `6mo`, `1y`, `5y`. Cached 15 minutes on the Next side. |
| GET `/quote?symbols=` | `getQuotes` fallback | Comma list. Empty list returns `[]`. |

## 7. Data model

Shared Postgres tables read by the page (owned by `services/fundamentals-api`; the models are in `app/db/models.py`, not read for this page). The stock page writes none of them.

| Data | Read from | Freshness rule (fundamentals-api settings) |
| --- | --- | --- |
| Company master and profile (name, sector, industry, About, source tier, SME flag) | `companies`, `company_master` | About is cached indefinitely. Name is corrected from the master when the stored name is only a symbol. |
| Ratios (P/E, P/B inputs, ROCE, ROE, market cap, dividend yield, book value) | ratio rows | `ratios_cache_ttl_hours` (default 24). Refreshed on read when stale. |
| Financial line items (P&L, balance sheet, cash flow, ratio-section items) | `financial_line_items` | `financials_cache_ttl_hours` (default 168). |
| Daily prices | price rows | `prices_cache_ttl_hours` (default 4). Refreshed on read when the newest row is stale. An answer with nothing, or nothing as new as what is stored, is not asked for again for 15 minutes, per instance (`_PRICE_MISS_RETRY`, #951). |
| Shareholding | shareholding rows | Refreshed with the ratios TTL. |
| Peers | peer rows | Refreshed with the ratios TTL. |
| Documents | document rows | Next side caches the read for 24 hours. The service's own TTL for documents was not read. |
| Quote (live) | none stored | In-process cache of 60 seconds in the service. The Next side reads Yahoo directly first. |

Per-user data the page reads or writes (owned by their own features): the brief cache row (scope `stock_brief`, key symbol, user id, content JSON `{brief, mode}`, model, input hash, generated time), the older `stock` insight scope (`/api/insights/stock`), the watchlist, the conviction board and the user's notes and journal.

The brief cache is one row per user, symbol and scope. Writes are `updateOne` with upsert. A row is fresh only if its input hash matches and it is under 24 hours old (`insights.ts:74-100`).

## 8. External dependencies and channels

| Dependency | What is sent | Who sends it | Personal data | Terms and notes (from `docs/data-sources.md`) |
| --- | --- | --- | --- | --- |
| Yahoo Finance via `yahoo-finance2` (quote, chart, SIP history) | symbol with `.NS`, `-SM.NS` or `-ST.NS`, and `^NSEI` for the benchmark | Next server (quote, candles, sip-history) | none | Unofficial, no SLA. Delayed quotes. The data-sources entries cite ADR 0011 and ADR 0024 as the accepted trade-off. Yahoo's own terms were not re-read for this page. |
| Fundamentals-api (BSE quotes, Screener.in tier 3 scraping and shareholding, Yahoo tier 2) | symbol and statement type | Next server, through `fundamentalsApi.ts` | none | Screener.in is a scrape of a community site; `data-sources.md` records it as accepted under ADR 0011 and isolated in one module. BSE endpoints are unofficial. NSE's website refuses the service and is not asked (ADR 0126). |
| Google News RSS and the four RSS feeds (headlines, via the news service) | per-symbol query by company name, on stale read | the service, triggered by the page's six-item news read | none | See the news feature page and `data-sources.md` (Google News terms are a maintainer decision, #702). |
| AI provider (user's own key) | the brief prompt (section 5): computed figures, untrusted headline text | Next server, `generateInsightText` | no user identity, holdings or portfolio data in the prompt | Per-provider terms apply to the user's own account. |
| Clerk | session | Next proxy and `getCurrentUserId` on hosted | account data | Hosted only (ADR 0005). |
| Upstash or KV rate-limit store | counter keys per tier and user | Next, via `withRateLimit` and `proxy.ts` | none beyond the user id | Shared with other routes (see `mutual-funds.md`). |

Channels: the page only. The header price, chart, brief and data panel are shown on this page. The brief is not in the daily digest, email or alerts. The Mitra chat reads the page context (`setPageContext`: ticker and range) and can read fundamentals through its own tools, which are outside this page.

## 9. Configuration

Names only. Values are never recorded here.

| Name | Where read | Purpose |
| --- | --- | --- |
| `FUNDAMENTALS_API_URL` | `src/lib/dashboard/fundamentalsApi.ts:12` (falls back to `http://localhost:8420`) | Base URL of the service for every server read on this page. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `src/lib/deployment-mode.ts` through `isHosted()` | Changes the live poll cadence, the SIP cache TTL, the candle cache TTLs, the AI key fallback and the sign-in gate. |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | `src/lib/ai/userAiConfig.ts:66-70` | Self-host fallback key for the brief (not used on hosted). |
| `ADMIN_USER_IDS` | `src/lib/auth/admin.ts` | Hosted admins who may use unrestricted mode. Empty means nobody. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `src/lib/rateLimit.ts:21-22` | Rate-limit store. Their absence was not traced for this page (`rateLimit.ts` read in part only). |
| `RATIOS_CACHE_TTL_HOURS`, `FINANCIALS_CACHE_TTL_HOURS`, `PRICES_CACHE_TTL_HOURS`, `ANNOUNCEMENTS_CACHE_TTL_HOURS`, `QUOTE_CACHE_TTL_SECONDS` | `services/fundamentals-api/app/config.py:43-51` (field names; environment form assumed, not verified) | Service freshness rules (section 7). |
| `CRON_SECRET` | none on the stock routes | Not used by this page. Listed because the stock analysts' job is adjacent. |

## 10. Hosted vs self-host behaviour

- **Sign-in.** Hosted: `/stock(.*)` is behind sign-in in `src/proxy.ts`. Self-host: the proxy passes requests through and the user is `'local'` (see the auth page).
- **Rate limits.** Hosted: default tier on every `/api/*` route that is not `mcp`, `insights`, `ai` or `cron` (`proxy.ts:37-42`): 120 requests a minute signed in, 30 anonymous. The brief route uses the `ai` tier: 15 a minute signed in, 6 anonymous (`rateLimit.ts:40-44`). Self-host: the proxy comment says self-host is never throttled. Whether `withRateLimit` also skips on self-host was not read in full, so the brief's self-host limit is unverified.
- **Live quote cadence.** Hosted: 15 seconds on the client, 7 seconds of server cache. Local: about 7.5 seconds on the client (floor 5 seconds), 2 seconds of server cache.
- **Candle caches.** Hosted: 60 seconds of history cache. Local: 5 seconds of history and 2 seconds of tail.
- **SIP history cache.** Hosted: 15 minutes. Local: 1 minute.
- **Brief key.** Hosted: only the user's own saved key (`getUserAiConfig` passes `allowEnv: !isHosted()`). Self-host: the saved key, then the `AI_*` environment key.
- **Prompt mode.** Hosted: unrestricted only for a user in `ADMIN_USER_IDS`. Self-host: the single local user can use unrestricted mode when the preference is on (`privilegedModes.ts`: `isAdminUser` returns true when not hosted).
- **Data.** Identical in both modes. The service behaves the same in both (no `isHosted()` branch in the service files read for this page).

## 11. Security and privacy

- **Unknown symbols (#775).** The live, candles and sip-history routes ask the data service whether the symbol is listed (`isListedSymbol`, `src/lib/security/listedSymbol.ts`, a 1.5-second lookup) and answer 404 `unknown_symbol` when it says no. An outage or a slow answer counts as listed, so live prices do not stop with the service. The per-process cache of the route answers now drops expired entries and keeps at most 500 (#775). Text that cannot be a symbol is refused without asking (#1016). These public routes ask only the company list (#712), so an ETF is still answered 404 here, while watchlist and board writes also accept a symbol with a live price (`isPriceableSymbol`, `src/lib/alerts/symbolCheck.ts`).
- **Ticker validation.** Every entry point validates with the shared `parseTicker` (`src/lib/stock/ticker.ts`: `^[A-Za-z0-9&._-]{1,20}$`, upper-cased): the live, candles, prices and sip-history routes (each with its own copy of the pattern), the aggregate route (400 `invalid_ticker`), the page and its metadata (a plain message), the share image (generic card) and both insight bodies (422). Before #707 the aggregate route, the page and the share image passed the raw segment into `/companies/{symbol}`. The service validates again (`_SYMBOL_RE`, 1 to 30 characters, 422 on mismatch). A well-formed but unknown symbol reached Yahoo on the live, candles and sip-history routes before #775, which now answers 404 for a symbol the data service does not know (#712).
- **Path building.** `getJson` puts the symbol into the service path without encoding (`fundamentalsApi.ts:127-129`, for example `/companies/${symbol}`). Values with a slash or a query character change the path. The service's GET routes are public, so the effect is limited to other public GET reads. Not exercised.
- **Unknown symbols are not stored.** The service creates a company row only for a symbol in the official listing or already held (`deps.py:30-39`). This stops junk rows.
- **AI key.** Read server-side only. The response never includes it. The brief is never generated with the operator's key on hosted.
- **Untrusted text.** Company name, sector and industry, and headlines are wrapped as untrusted text in the prompt (`untrusted`, `wrapUntrusted`). Brief text is cut to 320 characters and rendered as text with figures emphasised (`emphasizeNumbers`), not HTML.
- **Links.** Filing links go through `safeHref` and open with `rel="noopener noreferrer"` (`DeepDive.tsx`).
- **Privilege.** Unrestricted mode is decided on the server from the session user id and `ADMIN_USER_IDS` (ADR 0070). It cannot be set from the request body. The cached brief is checked against the current mode before use (`page.tsx:87-97`), so a mode change never shows the other mode's verdict.
- **Cache isolation.** Brief rows are keyed by user id, so one user's brief is not served to another.
- **Privacy.** The prompt holds public and derived figures and headlines only. It does not hold the user's holdings, alerts, notes, journal or identity. The thesis, board and watchlist data are per user and not in the prompt.
- **Output.** The brief's JSON is parsed with zod-free manual code (`extractJson`, `salvageObjects`). Unknown keys and signals are dropped or normalised (section 5).

## 12. Failure modes and degradation

Problems found in the code, with their location. None were reproduced against live data. Items marked **Fixed** were fixed under #707; the rest are open and tracked in the issues named.

1. **Fixed (#707).** **The brief cache key includes live-price-derived figures.** `stock-brief/route.ts:55` hashes `bundle.signals`. `signals.ts:149` (P/B) and `signals.ts:175-176` (distance from the 52-week high and from the 200-day average) depend on the live price. So the hash changes whenever the price moves, and a generate click after a price move calls the model again, even with no new news or filings. The page load does not check the hash (item 3). Inferred from the code; the cost was not measured. Now a fresh brief is served before any data is loaded, which also removes the effect of price on the hash within the 24 hours.
2. **Fixed (#707).** **Cache check comes after the full data load.** `stock-brief/route.ts:47` calls `loadSignalBundle` (ten upstream reads, including the Yahoo quote and five years of prices) before `getOrGenerate` at `:50` checks the cache. A cache hit saves the model call but not the data calls. Logic is in the code; not measured.
3. **Partly fixed (#707).** **Old briefs are shown on page load.** `page.tsx:87-97` returns a stored brief when only the mode and the shape match. It does not check the 24-hour TTL or the input hash, so a brief from weeks ago is shown until the user regenerates. Its age is shown only as `generatedAt`, if the component prints it (not verified in `MitraBrief.tsx`). The card now prints when the brief was written; the page still does not apply the 24-hour limit to a stored brief (#709).
4. **"Built from N headlines" and the brief disagree.** The page passes six news items to the signals (`page.tsx:65`), and the data panel's news tone and the "Built from ... recent headlines" line use those six. The brief route uses ten (`stockSignalsServer.ts:11`). The model reads a different set from the one the panel describes. Open (#709).
5. **Key tiles mix stale and live data.** `keyRatios.ts:46-47` uses the live price for P/B, while P/E (`:53`) and market cap (`:52`) come from ratios refreshed up to 24 hours ago. Nothing on the page says which figure is which. Open (#711).
6. **Fixed (#707).** **Negative P/E is not treated as missing.** `signals.ts:113` and `keyRatios.ts:53` take the stored P/E as is. `pe.ts:3-7` says a zero or negative P/E must be null, and `peFromRatios` is used on the markets page and in alerts, but not on this page. The `peVsPeersPct` and the signal matrix would show a negative P/E as a number. Whether the service ever stores a negative P/E was not verified.
7. **Outage looks like "not found".** `page.tsx:74-82` shows the same "Couldn't load data" card for an unknown symbol and for a service outage (`getJson` returns null for every failure, `fundamentalsApi.ts:127-137`). The card's text says both are possible. Open: a discriminated result and a 503 on outage need an ADR (#708).
8. **Localhost fallback.** `fundamentalsApi.ts:12` falls back to `http://localhost:8420` without a warning. A deployment without `FUNDAMENTALS_API_URL` shows every stock as unavailable.
9. **No freshness shown for fundamentals.** The page shows no as-of date for ratios, statements, shareholding, peers or prices. Only the brief's `generatedAt` and each news headline's relative time are shown. Open (#711).
10. **Open (#710).** **Timer runs when the market is closed.** `useLiveQuote.ts:56` reschedules every poll interval even when `isMarketOpen` is false. The fetch is skipped, so the cost is a timer, not a request.
11. **Concurrent generation.** `insights.ts:70-100` has no single-flight lock. Two requests for the same user and symbol can both call the model and write the same row. Open (#710).
12. **Force is not rate-limited beyond the `ai` tier.** `force: true` skips the cache. Only the `ai` tier (15 a minute) limits it, and the user's own key pays. There is no cooldown.
13. **Cut-off and unreadable replies.** A cut-off reply with four or more points is cached as complete (`stock-brief/route.ts:85`). The log is written, and the points are a subset. Not verified against real replies.
14. **Open (#709).** **SIP cache TTL disagrees with the data-sources entry.** `sipHistory.ts:19` uses 15 minutes hosted, 1 minute local. `docs/data-sources.md` (Stock SIP section) says 12 hours. One of them is wrong; the code is the more likely current state.
15. **Live polling wait.** `useLiveQuote.ts` keeps the last price when a poll fails, and the header then shows an older price with no sign that it is old. Not a bug as such; there is no staleness flag. Open (#711).
17. **Fixed (#707). Quarterly rows mixed into annual series.** `signals.ts` `series` keyed values by period end only. Filing-derived quarterly rows share the three statements with Screener's annual history and a March quarter has the same period end as the March year, so a quarter could replace the annual value: with one extra quarter in a test, a 10% sales CAGR became -42%, and a June-quarter borrowings row became the latest debt. Annual rows only now, as the Python scraper and the advisor screen already do. Found by the senior-developer review; the production data was not inspected.
18. **Fixed (#707). SME SIP fallback and benchmark cache.** The plain `.NS` Yahoo chart call had no catch, so an SME stock threw before its `-SM`/`-ST` fallback; a failed Nifty fetch was cached as empty for the TTL. See #708 for the remaining SME freshness check.
19. **Open (#712).** Unknown but well-formed symbols probe Yahoo on live, candles and sip-history and grow the per-process caches without bound.
20. **Open questions.** (a) Whether `NEXT_PUBLIC_DEPLOYMENT_MODE` is `hosted` in production, which decides the cache TTLs and the sign-in gate. (b) Whether the service stores negative P/E values (item 6). (c) The real cost of item 1 and item 2 in production. (d) Answered in #707: it did not; it does now. (e) Whether the service's refresh-on-read is slow for a fresh company (the loading page says it can take several seconds, `loading.tsx`).

## 13. Testing

Tests exist but were not run for this page.

| Area | File | Notes |
| --- | --- | --- |
| Signals and formats | `src/lib/stock/signals.test.ts`, `signalFormat.test.ts` | Vitest, node environment. |
| Sensitivity | `src/lib/stock/sensitivity.test.ts` | |
| Key ratios and median P/E | `src/lib/stock/keyRatios.test.ts`, `pe.test.ts` | |
| 52-week range and range position | `src/lib/stock/range52.test.ts`, `chartRange.test.ts` | |
| Thesis and entry | `src/lib/stock/thesis.test.ts`, `href.test.ts` | |
| Financial series and tables | `src/lib/stock/finSeries.test.ts`, `finView.test.ts`, `chartScale.test.ts` | |
| SIP simulator and history | `src/lib/stock/sip.test.ts`, `sipChart.test.ts`, `sipHistory.test.ts` | |
| Brief (parse, sanitise, prompt) | `src/lib/ai/stockBrief.test.ts` | Not read for this page. |
| Candles route | `src/app/api/stock/[ticker]/candles/route.test.ts` | |
| SIP history route | `src/app/api/stock/[ticker]/sip-history/route.test.ts` | |
| Stock brief route | `src/app/api/insights/stock-brief/route.test.ts` | Not read for this page. |
| Live quote helpers | `src/lib/dashboard/yahooQuote.test.ts`, `yahooCandles.test.ts` | Not read for this page. |

Gaps visible from the file list:
- No test for `StockPageClient`, `MitraBrief`, `SignalMatrix`, `DeepDive`, `useLiveQuote` or the header. No component tests under `src/components/stock/`.
- Since #707 the aggregate route has a test (`route.test.ts`); `/live` and `/prices` still have none (#709).
- Since #707 the brief route test covers the cache-first path and forced, expired and other-mode regeneration; the page's brief check is untested.
- No test for `getOrGenerate` concurrency (item 11).
- Since #707 `buildSignals` and the key tiles are tested with a negative P/E, with mixed quarterly and annual rows, and `sipHistory` with a throwing Yahoo client (`ticker.test.ts` covers the parser).
- The fundamentals-api stock routes have tests in `services/fundamentals-api/tests/`, not read for this page.

## 14. Related ADRs and archive

- [0024](../decisions/0024-live-quote-yahoo-finance2-and-stock-aggregate-endpoint.md): live quote through yahoo-finance2 with the service as fallback, and the stock aggregate endpoint.
- [0031](../decisions/0031-stock-chart-workspace-lightweight-charts.md): the chart workspace on lightweight-charts.
- [0056](../decisions/0056-stock-brief-360.md): the 360 brief, its five points and the data panel.
- [0057](../decisions/0057-structured-widget-briefs.md): structured widget briefs (the shape the brief follows).
- [0066](../decisions/0066-sme-stocks.md): SME stocks, the series-suffixed quotes and the SME note.
- [0073](../decisions/0073-ipo-brief-research-and-unrestricted-verdict.md): the verdict-item pattern, per user and never shared, also used for stock briefs.
- [0088](../decisions/0088-stock-sip-simulator-and-metrics.md): the stock SIP simulator and its price-return caveats.
- Mode rules: [0054](../decisions/0054-unrestricted-mitra-local-only.md) (unrestricted Mitra, local only) and [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md) (admins on hosted).
- Related pages: [news and sentiment](./news-and-sentiment.md) (the six headlines and tone), [IPO tracker](./ipo-tracker.md) (the same brief pattern), [screener](./screener.md) (the screener's SIP metrics), [auth and hosted gate](./auth-and-hosted-gate.md).
- Archive: `docs/archive/` was not searched for a stock-page build note for this page.

## 15. Review log

Reviewed on 2026-12-24 under issue #707 by five read-only agents (code, security, design, senior developer,
performance). Each finding was checked in the code before a decision. **Fix now** = fixed in this PR; **Issue** =
filed for later; **Reject** = not a defect. No finding was run against live data.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Growth and debt figures key values by period end only; quarterly filing rows overwrite annual ones (CAGR -42% in a test) | senior dev | High | Fix now | `signals.ts` annual rows only |
| 2 | A negative P/E reads as a discount to peers and as "-12.3x"; the page skipped its own `peFromRatios` guard | code, senior dev | Medium / High | Fix now | `signals.ts`, `keyRatios.ts` |
| 3 | A cached brief is shown with no date | senior dev, design | High | Fix now (date, AI tag, cost note); TTL on page load in #709 | `MitraBrief.tsx` |
| 4 | Brief hash moves with the live price and the cache is read after ten data loads | perf, code, senior dev | Medium | Fix now | `stock-brief/route.ts` |
| 5 | Aggregate route, page, share image and insight bodies do not validate the ticker (unencoded into upstream paths) | security, code, senior dev | Medium | Fix now | `ticker.ts` and callers |
| 6 | SME SIP fallback dead (plain call has no catch); failed Nifty fetch cached empty | code, senior dev | Medium | Fix now | `sipHistory.ts` |
| 7 | Live hook keeps the old symbol's price on navigation; double timer chain after a visibility change | code | Low | Fix now | `useLiveQuote.ts` |
| 8 | Day change has hyphen minus, no rupee grouping, glyph read aloud | design | High | Fix now | `StockPageClient.tsx` |
| 9 | No AI label on the brief; unrestricted badge in loss colours; key prompt hides a cached brief | design | High / Medium | Fix now | `MitraBrief.tsx` |
| 10 | Sentiment tag in the brief prompt not sanitised; live route has no CDN cache header; peer link not encoded | security, perf, code | Low | Fix now | `stockBrief.ts`, `live/route.ts`, `PeersPanel.tsx` |
| 11 | Outage looks like not found (and the public route answers 404); price OHLC upsert and adjustment policy; Screener fetched ~7 times with a spoofed User-Agent; identity; SIP parity | senior dev, perf | Medium | Issue, **maintainer decision** on the User-Agent | #708 |
| 12 | Tests, openapi gaps, docs drift, 6 vs 10 headlines, pledge data, 52-week colour, previous-close fallback | senior dev, code | Low / Medium | Issue | #709 |
| 13 | SIP fetched on mount, 11 awaits before first byte, RSC payload, indexes, poll sharing | perf | High / Medium | Issue | #710 |
| 14 | As-of and market state, tab semantics, chart alternatives, tiles, 44 px, tokens | design | High / Medium | Issue | #711 |
| 15 | Unknown-symbol probing and unbounded caches; watchlist symbol format; fail-open rate limit check | security | Medium / Low | Issue | #712 |
| 16 | Guarded-mode verdict fields are removed server-side; no SQL, XSS, SSRF or key-handling defect found; unrestricted gate is server-side and admin only | security, design | n/a | Reject: checked and sound | `sanitizeBrief`, `promptModeStore.ts` |
| 17 | The brief card must hide `valuation` and `entry` in guarded mode | design | Medium | Reject: the server already drops them (`sanitizeBrief`) | `stockBrief.ts:152` |

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` (also with `MONGODB_URI` unset) and
`pytest` (no Python code changed). Not run: `npm run build` (CI), a browser, and anything against live Yahoo or the
database; the Yahoo client is mocked in the new tests. The hook change has no test (the suite is node-only).

**Production checks for the maintainer after deploy:** (1) open a stock: the header change reads like "▼ −₹12.50
(−0.35%) vs previous close" and moving to a peer never shows the old price; (2) a company with growth figures shows
sensible CAGRs (compare one with Screener); (3) an SME stock's SIP simulator loads; (4) `/api/stock/..%2Fx` answers 400;
(5) with an existing brief, opening the page shows "AI-generated" and when it was written, and Generate returns at
once without a model call; (6) a loss-making company shows a dash for P/E.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#770 (part of #715):** the 3y growth rule, the 52-week distance colour and the header day change (see sections 5 and 3 above).
- **#775 (part of #712):** unknown symbols get 404 on the live, candles and sip-history routes, with the 1.5-second listed check. Watchlist symbols must be letters, digits, `&`, `.`, `_`, `-` or space, up to 30 characters, or the route answers 422 (`src/app/api/watchlists/[id]/symbols/route.ts`, #775). Conviction symbols were handled in the same PR.
- **#776 (part of #680, #710, #716):** the company, price and quote reads have timeouts (15 s for every data-service read, the quote fallback included since #894; it was 8 s for live values), and the page reads the signed-in user in parallel with the market data.
- **#711 (design & a11y pass, 2026-12-27):** renamed `"Smart money"` to neutral `"Ownership"` in `SignalMatrix`, moved the financial-company note out of `<dl>`, and added `"Descriptive data, not investment advice."` below the matrix. In `StockSipSimulator`, replaced the four `<p>` elements inside `<dl>` with `<dd>` elements and switched negative Nifty 50 alpha to a typographic minus sign (`−`). Replaced raw hex colours (`#fff`, `#c58a1b`, `#8a5a0b`) with theme tokens and raised all 30 sub-`12px` font sizes across 12 Stock CSS modules to `12px`.
- **#709 (tests & docs drift, 2026-12-27):** added route tests for `GET /api/stock/[ticker]/live` (`src/app/api/stock/[ticker]/live/route.test.ts`), clarified the pledged-shares footnote in `SignalMatrix` (`"not systematically reported in our free data"`), and documented the `yahoo-finance2` live-quote/candles path in `docs/data-sources.md`.
- **#712 (completed, 2026-12-27):** watchlist (`POST /api/watchlists/[id]/symbols`) and conviction (`PUT /api/conviction`) writes now verify stock symbols via `isListedSymbol` (returning `404` when definitively unknown, failing open on timeout/outage), completing the hardening pass alongside the bounded `createTtlCache`, `#775` stock-route symbol checks, and `#670` status-page visibility when hosted rate limiting is off. `docs/data-sources.md` now notes that `yahoo-finance2` is an unofficial client using Yahoo's cookie/crumb handshake.
- **#1016 (2026-12-31):** watchlist and conviction writes use `isPriceableSymbol`, so ETFs are accepted, and malformed text no longer passes as an outage. A conviction P/E level on a tracked index answers 422.
- **Still open:** the review findings 12 to 14 in section 15 (tests and docs, the SIP fetch on mount, the state and tab semantics). The stock brief route and its cache were not in the diff of #764 to #776 (checked against the file list).

