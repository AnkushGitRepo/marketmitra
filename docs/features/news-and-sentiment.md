# News and sentiment

## 1. Summary and status table

The news feature shows recent Indian-markets headlines at `/news`, with a per-story headline-tone badge, topic tags, ticker tags and a holdings filter. The same feed feeds the stock page, the index page, the portfolio page, a three-theme "Mitra news pulse" brief, the Mitra chat and stock-brief context, the MCP `get_news` tool, and the retrieval corpus that Mitra's `search_context` tool reads.

Headlines come from free RSS feeds: four Indian business-desk feeds for the market stream, one Google News RSS query per company name for stock-level stories, and three regulator press feeds (RBI, TRAI, SEBI) that are stored but kept out of the public feed. Only the title, a plain-text summary, the link and the publish time are kept. No article body is fetched.

A headline's tone is a word-list score (VADER) at ingestion. The operator may set an optional Gemini Decision 2 key, in which case each new headline is re-read once at ingestion and the tone it gets is recorded as `sentiment_source = gemini` (ADR 0105). A signed-in user can also re-read the tones of the headlines on screen with their own Gemini key. The tone is a read of the wording of a headline. It is not an analyst rating, not a price signal and not advice, and every surface says so.

The feed is lazy. There is no scheduled ingestion in this repository. A read of `GET /news` in `services/fundamentals-api` refreshes the rows inline when the newest row is older than a TTL (a first page only, inside a time budget: section 5). A page a person reads (News, stock, index, portfolio) does not wait for that: it gets the stored rows and the refresh runs in a follow-up request (section 5, "Stored first"). Every other reader waits.

| Item | Value |
| --- | --- |
| Owner area | Page and components: `src/app/(app)/news/` (`page.tsx`, `NewsFeedClient.tsx`), `src/components/news/` (`StoryCard`, `TickerPill`, `NewsFilters`, `TrendingTickers`). Logic: `src/lib/news/feed.ts`, `src/lib/news/topics.ts`, `src/lib/dashboard/newsApi.ts`. Next routes: `src/app/api/news/route.ts`, `src/app/api/insights/news/route.ts`, `src/app/api/insights/news-tone/route.ts`. Service: `services/fundamentals-api/app/services/news_service.py`, `app/ingestion/news.py`, `app/ingestion/news_decision.py`, `app/ingestion/regulators.py`, `app/api/routes/news.py`. Tables: `app/db/models.py` (`NewsItemORM`, `NewsItemSymbolORM`), migrations `31f04c1b3507_add_news_tables.py` and `c4d8a1f6e290_add_news_sentiment_source.py`. Corpus: `src/app/api/cron/index-corpus/route.ts`, `src/lib/rag/indexer.ts`. Workflow: `.github/workflows/index-corpus.yml`. |
| ADRs | [0015](../decisions/0015-news-feed-scope.md) (feed scope, VADER tone, free RSS only), [0047](../decisions/0047-news-page-curated-feed.md) (curated news page), [0105](../decisions/0105-news-tone-with-decision-2-at-ingestion.md) (Gemini Decision 2 tone at ingestion). |
| Issue | [#701](https://github.com/AnkushGitRepo/marketmitra/issues/701) |
| Last reviewed | 2026-12-24, read from code. No database, network, test or environment calls were made for this page. The live `index-corpus` schedule, the deployed Cloud Run settings and the production `NEWS_DECISION_API_KEY` state were not inspected. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| `/news` page: hero story, trending tickers, feed, "All markets" and "My holdings" tabs, four topic chips, load more | Built (`page.tsx`, `NewsFeedClient.tsx`, `NewsFilters.tsx`). Topic filter is client-side over loaded stories only. |
| Broad market stream (four RSS feeds) | Built (`news.py`, `BROAD_FEEDS`). |
| Per-company stream (Google News RSS, one query per name) | Built (`news.py`, `google_news_rss_url`). |
| Regulator notices (RBI, TRAI, SEBI) stored for retrieval, hidden from the feed | Built (`regulators.py`, ADR 0015 amendment #365). |
| Headline-tone badge (VADER) at ingestion | Built. |
| Gemini Decision 2 tone at ingestion (operator key) | Built, off with no key (ADR 0105). Production state not verified. |
| Gemini Decision 2 tone re-read on request (user key) | Built (`/api/insights/news-tone`). |
| Mitra news pulse (three themes, cached one hour, shown as stale after six hours) | Built (`/api/insights/news`). |
| Topic tags | Built, deterministic keyword rules on the title (`topics.ts`). |
| Ticker tags | Built at ingestion: exact by construction for Google News, name-match for broad items. |
| Stock, index and portfolio news blocks | Built. |
| Retrieval corpus (news chunks for `search_context`) | Built, rebuilt by a two-hourly job (`index-corpus.yml`). |
| Daily digest with news | **Not built.** The digest carries indices, NIFTY 50 movers and open IPOs only (`send-digest/route.ts`, `lib/mailings/digest.ts`). |
| Freshness or "last updated" indicator on the feed | **Not built.** Each story shows its relative time only. |
| Scheduled warm-up of tracked symbols | **Not wired.** `refresh_all()` exists but nothing calls it (see section 12). |

## 2. Goals and non-goals

Goals (as implemented):

- A free, public feed with no article bodies and no scraping. Only title, plain-text summary, link and publish time are stored (`news.py`, `_clean_summary`, `entry_to_item`).
- One row per URL. Dedup is on `url` (`news_items` unique key; `_store` uses `on_conflict_do_nothing`, and locks an already stored row until it has linked the symbols, so a concurrent prune cannot remove it in between, #896).
- Tone is labelled as headline tone everywhere: the badge tooltip (`feed.ts`, `TONE_VIEW`), the MCP tool description (`mcp/tools.ts:146`) and the OpenAPI description.
- Regulator notices are stored for retrieval but are not headlines, so the public feed and MCP `get_news` leave them out by default (`news_service.py`, `include_regulatory`).
- Gemini tone is optional and never required. Any failure keeps the VADER tone (`news_decision.py`, `apply_tones`).

Non-goals (as implemented today):

- No article reading and no full-text search over news on the page. Whether any alert rule reads news was not checked for this page; the alert files were out of scope.
- No sentiment history, no per-ticker sentiment time series. The stock page's "news tone" counts are computed from the last ten headlines only (section 5).
- No ranking by importance. The hero is the newest story, and the code says so (`feed.ts`, `pickHero`).
- No news in the daily digest.

## 3. User flows

**Read the feed.** `/news` is server-rendered per request (`dynamic = 'force-dynamic'`, `page.tsx:20`). It reads the first 50 stories from the fundamentals service, the viewer's holdings (signed-in only) and, for the top five trending tickers, the day's change from the quotes source. The client (`NewsFeedClient`) then reveals 20 stories at a time from what is loaded, and calls `/api/news` for the next page when it runs out.

**Holdings filter.** The "My holdings" tab is enabled only when the viewer has holdings (`NewsFilters.tsx:28`). It reloads the feed from `/api/news?symbols=…`, which passes the holding symbols to the service. With no holdings the tab is disabled, so the empty symbols case does not arise from the UI.

**Topic filter.** Four chips (Earnings and results, Macro and economy, Technical patterns, Regulatory). They filter the stories already loaded, on the client. A story with no matching keyword is untagged and appears only under All. The empty state says so ("Try Load more, or pick All").

**Re-read tone with Gemini.** A button above the feed posts up to 30 visible headlines to `/api/insights/news-tone` (`NewsFeedClient.tsx`, `RESCORE_MAX = 30`). Headlines already sent in this visit are skipped, so a second press reads the next ones and, when none are left, says so without a request (#704). The returned tones replace the badges for those headlines in the browser only. Nothing is written back. The note reports how many got a confident reading.

**Mitra news pulse.** The card on `/news` (`StructuredBriefCard surface="news"`) shows the cached pulse. Its generate action posts to `/api/insights/news`, with `force` set when the user asks for a new read (`StructuredBriefCard.tsx`, `generate(force)`). The cached brief is reused for one hour even when new headlines arrive; only that hour or `force` regenerates it (#704). Without an AI key it shows the no-key text. The card shows the brief's age and marks it expired after six hours (`briefAge.ts`, `BRIEF_MAX_AGE_MS.news`).

**Stock, index and portfolio pages.** Each reads the feed with a filter and shows the stories inline. The stock page asks for six stories for the symbol (`stock/[ticker]/page.tsx:65`). The index page asks for six broad stories and labels them "General Indian-markets news, not specific to {name}" (`IndexPageClient.tsx:126`). The portfolio page asks for eight stories for the holdings and links to `/news` (`portfolio/page.tsx:74`, `PortfolioPageClient.tsx:110`).

**Ticker pill.** Each tag opens a quick-view popover that fetches `/api/stock/{symbol}?sections=company,quote` (`TickerPill.tsx:32`). The pill is marked "held" when it is in the viewer's holdings.

**Mitra and MCP.** Mitra's chat context adds up to ten headlines from the holdings and the broad feed (`portfolioContext.ts`, `chatContext.ts`, `MAX_NEWS = 10`). The `get_news` MCP tool returns the same page shape (`mcp/tools.ts:141-170`). `search_context` reads the retrieval corpus, not the feed (section 4).

## 4. Architecture

Component view. Solid boxes are code paths. External sources are their own nodes.

```mermaid
flowchart LR
  Browser["Browser"]
  Gha["GitHub Actions: index-corpus.yml (every 2 h, POST, bearer)"]

  subgraph Next["Next.js app"]
    NewsPage["(app)/news page.tsx and NewsFeedClient"]
    Pages["stock, index, portfolio pages"]
    Comps["components/news: StoryCard, TickerPill, NewsFilters, TrendingTickers"]
    Feed["lib/news: feed.ts, topics.ts (pure)"]
    NewsApi["lib/dashboard/newsApi.ts (getNews)"]
    RouteNews["api/news (GET, public proxy)"]
    RoutePulse["api/insights/news (POST, user AI key)"]
    RouteTone["api/insights/news-tone (POST, user Gemini key)"]
    Brief["lib/ai: briefPrompts, briefSpecs, structuredGenerate, insights cache"]
    Chat["Mitra: chatContext, portfolioContext, stockInput, stockSignalsServer"]
    Mcp["MCP get_news tool"]
    Decision["lib/ai/decision: tasks.ts, use.ts (Gemini Decision)"]
    Cron["api/cron/index-corpus (CRON_SECRET)"]
    Indexer["lib/rag/indexer.ts (news chunks, 45-day prune)"]
  end

  subgraph FA["services/fundamentals-api (FastAPI)"]
    Route["routes/news.py: GET /news"]
    Svc["services/news_service.py (get_news, lazy refresh, prune)"]
    Ingest["ingestion/news.py (RSS, VADER, tagging)"]
    Reg["ingestion/regulators.py (RBI, TRAI, SEBI)"]
    Dec["ingestion/news_decision.py (Gemini batches)"]
  end

  Pg[("Postgres: news_items, news_item_symbols")]
  Chunks[("MongoDB: chunks (userId null)")]
  Rss["RSS: Economic Times, LiveMint, BusinessLine, Moneycontrol"]
  Gnews["Google News RSS (per company name)"]
  RegFeeds["RBI, TRAI, SEBI press feeds"]
  GemDec["Gemini Decision 2 endpoint (operator key)"]
  Gemini["Gemini Decision 2 endpoint (user key)"]
  AI["AI provider (user key)"]
  Costs["COST_CONTROLS_URL (operator AI switch)"]

  Browser --> NewsPage
  Browser --> Pages
  NewsPage --> Comps
  Comps --> Feed
  NewsPage --> Feed
  NewsPage -->|"getNews"| NewsApi
  Pages -->|"getNews"| NewsApi
  NewsPage -->|"client: load more, holdings"| RouteNews
  NewsPage -->|"client: re-read tone"| RouteTone
  NewsPage -->|"client: pulse"| RoutePulse
  NewsApi --> Route
  RouteNews --> NewsApi
  RoutePulse --> NewsApi
  RoutePulse --> Brief
  Brief --> AI
  RouteTone --> Decision
  Decision --> Gemini
  Chat --> NewsApi
  Mcp --> NewsApi
  Gha -->|"POST"| Cron
  Cron --> Indexer
  Indexer -->|"getNews includeRegulatory"| NewsApi
  Indexer --> Chunks
  Route --> Svc
  Svc --> Ingest
  Svc --> Reg
  Svc --> Dec
  Svc --> Pg
  Ingest --> Rss
  Ingest --> Gnews
  Reg --> RegFeeds
  Dec --> GemDec
  Dec --> Costs
```

Main-request sequence: a page load of `/news`, including a stale read that refreshes the rows. The stale branch is the only path that contacts the sources.

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant P as /news (Next, SSR)
  participant N as newsApi.getNews
  participant F as fundamentals-api GET /news
  participant S as news_service.get_news
  participant DB as Postgres
  participant R as RSS and Google News
  U->>P: open /news
  P->>N: getNews({ limit: 50, deferRefresh: true })
  N->>F: GET /news?limit=50&defer_refresh=true (not in Next's data cache, one per minute per query)
  F->>S: get_news(symbols=None, defer_refresh=True)
  S->>DB: MAX(published_at) over all rows
  alt nothing stored yet (a follow-up request runs the same steps after the response)
    S->>DB: ensure company master
    S->>R: fetch 4 broad and 3 regulator feeds together (6 s each, 2 MB cap)
    S->>DB: read all names
    S->>S: VADER tone, tag symbols by name match
    S->>S: Gemini tones for new URLs (only if key and switch allow)
    S->>DB: insert new items and tags (already stored ones are skipped)
    S->>S: rows past retention pruned
    S->>DB: insert new notices, prune
  end
  S->>DB: select newest 51 rows, join tags, cursor on (published_at, id)
  DB-->>S: rows
  S-->>F: { items, next_cursor, refresh_due }
  F-->>N: JSON
  N-->>P: page
  P->>P: hero = newest, trending top 5 over 24 h of the 50 loaded
  P-->>U: feed (client reveals 20 at a time)
  opt refresh_due (rows older than 30 min)
    N->>F: after the response, GET /news?limit=50 (not cached, nobody waits)
    F->>R: the refresh above
  end
```

Ingestion and tone flow: how a headline becomes a stored row.

```mermaid
flowchart TD
  Feed["RSS entry (title, summary, link, date)"] --> Shape["entry_to_item: strip tags, cap length, drop if no title or link"]
  Shape --> Vader["VADER compound on title plus summary: positive at 0.05, negative at -0.05, else neutral"]
  Vader --> Tag{"Broad feed?"}
  Tag -->|"yes"| Match["tag_symbols: whole-phrase match of company names (suffixes stripped, at least 10 characters and 2 words)"]
  Tag -->|"no, Google News per name"| Fixed["tag = the symbol asked for"]
  Tag -->|"regulator"| Neutral["sentiment forced to neutral, no symbols"]
  Match --> New{"URL already stored?"}
  Fixed --> New
  Neutral --> New
  New -->|"yes"| Skip["not re-scored; symbols re-linked on conflict"]
  New -->|"no, and broad or per-name"| Key{"NEWS_DECISION_API_KEY set and COST_CONTROLS_URL allows (cached 60 s)?"}
  Key -->|"no, or switch not clearly yes"| Keep["keep VADER tone"]
  Key -->|"yes"| Batch["up to NEWS_DECISION_MAX_PER_REFRESH headlines, batches of 30, concurrent"]
  Batch --> Conf{"choice answer with confidence at least 0.6?"}
  Conf -->|"no, or HTTP error, timeout, bad JSON"| Keep
  Conf -->|"yes"| Gem["sentiment = Gemini label; score = confidence, signed (+ positive, - negative, 0 neutral); sentiment_source = gemini"]
  Keep --> Store["insert on url conflict do nothing"]
  Gem --> Store
  Store --> Prune["prune: non-regulator older than NEWS_RETENTION_DAYS, regulator older than REGULATOR_RETENTION_DAYS"]
```

Tone at request, from the user's own key (`/api/insights/news-tone`):

```mermaid
flowchart LR
  Click["Re-read tone click (visible headlines, max 30)"] --> Post["POST /api/insights/news-tone"]
  Post --> Auth["getCurrentUserId (no PAT) and rate limit tier ai"]
  Auth --> Key["getGeminiKey: user's saved Gemini key, or self-host env key"]
  Key -->|"none"| E422["422 no_gemini_key"]
  Key -->|"found"| Call["Gemini Decision 2, 15 s timeout, input = titles and 200-char summaries"]
  Call --> Filter["keep answers at confidence 0.6 or more"]
  Filter --> Back["tones returned to browser; nothing stored"]
```

## 5. Domain rules

**Sources and fetch.**

| Source | Used for | Code |
| --- | --- | --- |
| Economic Times Markets, LiveMint Markets, BusinessLine Markets, Moneycontrol Business (RSS) | Broad market stream | `news.py`, `BROAD_FEEDS` (4 entries) |
| Google News RSS, `"<company name>" NSE`, `hl=en-IN&gl=IN` | Per-company stories | `news.py`, `google_news_rss_url` |
| RBI, TRAI, SEBI press feeds | Regulator notices, retrieval only | `regulators.py`, `REGULATOR_FEEDS`, `is_policy_item` |
| Gemini Decision 2 (`gemini-decision-2`) | Optional tone at ingestion and on request | `news_decision.py` (`ENDPOINT`), `src/lib/ai/decision/` |

Each feed is parsed on its own. A failing feed is logged and skipped (`news.py`, `fetch_broad_items`). Google News is fetched only for the company being read.

**Dedup.** Dedup is on the full link (`url`, up to 1024 characters). An item already stored with its symbols is not written again (#942). The same story from two outlets with two links is stored twice. Titles are not compared.

**Symbol tagging.**
- Broad items: a company's name, with corporate suffixes stripped, must appear as a whole phrase in the title or summary. Names shorter than 10 characters or with a single word are never matched, so tickers such as ITC or LT are not matched as words (`matcher_name`). The index is built from the company master for every refresh (`_build_name_index`).
- Google News items: tagged to the symbol they were fetched for, which is exact by construction.
- Regulator notices: no symbols.

**Tone (VADER).** Compound score on title plus summary. At 0.05 or more the label is positive, at -0.05 or less negative, otherwise neutral. The score is rounded to four places (`score_sentiment`). Tone is a word-list read; it misses context and sarcasm, and it reads the headline words only, not what the stock did.

**Tone (Gemini Decision 2).** One `choice` question per headline with criteria for positive, neutral and negative, the same wording as the Next-side task (`tasks.ts`). A reply counts only when the label is one of the three and the confidence is at least `MIN_CONFIDENCE = 0.6` (`news_decision.py`, `parse_tones`; `tasks.ts:12`). The stored score is the confidence, signed by the label. The VADER compound is on the same -1 to 1 range, so the column mixes two methods; `sentiment_source` says which one wrote the row. Neutral answers get a score of 0.

**Impact on a holding's news (portfolio news view, `src/lib/portfolio/newsView.ts`).** `classifyImpact` gives each linked story `high`, `material` or `routine` (#770). Neutral tone is always `routine`. For a VADER story, `high` needs a strength of at least 0.5 and a position of at least 10% of the book, and `material` needs a strength of at least 0.3. A Gemini score is the model's confidence in the label, not the strength of the news (never below 0.6), so for a Gemini story only the position size counts: `material` at 10% or more, otherwise `routine`, and never `high`. Before #770 every non-neutral Gemini story was `material`, and `high` on a 10% position.

**Topics.** Keyword rules, first match wins, on the title only (`topics.ts`): regulatory (SEBI, penalty, probe, ban and similar), then earnings (results, quarterly, PAT, dividend and similar), then technical (pattern, RSI, MACD, moving average, support and similar), then macro (RBI, inflation, crude, Fed, rupee and similar). An untagged story is shown only under All.

**Trending tickers.** Counted over the loaded stories published in the last 24 hours, once per symbol per story, top five by count (ties: most recent, then name) (`feed.ts`, `trendingTickers`). The count is over the loaded page of 50, not the whole table.

**Hero.** The newest loaded story (`pickHero`). The data has no importance score.

**Stale-read rule.** `_is_stale` returns true when there is no row for the scope or when the newest row is older than the TTL: 30 minutes for the broad stream (`NEWS_BROAD_CACHE_TTL_MINUTES`) and 60 minutes per symbol (`NEWS_SYMBOL_CACHE_TTL_MINUTES`). Reads of a symbol with no stored stories are therefore always stale (section 12). Only a first page refreshes: a read with a cursor asks for older news (#942).

**Stored first (#942).** Only the page renders of News, a stock, an index and the portfolio pass `deferRefresh`, which sends `defer_refresh=true` (a test keeps that list). Anything with stored rows is answered from them at once, and `refresh_due: true` makes `newsApi.ts` repeat the read without the flag through `after()` (60 s limit). It is a second request and not a background task in the service because Cloud Run gives CPU only while a request is being answered. `refresh_due` is never returned to browsers or agents.

Everything else waits for the refresh as before, because it reasons from the headlines or hands them on: the AI market and news briefs, the chat's portfolio context, stock signals and the analyst agents, the MCP news tool, `GET /api/news` (which the News page's "My holdings" filter and "Load more" call) and the retrieval indexer. These keep the 300 s Next data cache.

A deferred answer is **not** in Next's data cache: an expired entry there is served once more while it is refetched, so new headlines would take several visits to show. `newsApi.ts` holds the answer itself for 60 s per query and per app instance, and replaces it with what the follow-up returns. A failed read is not held. An admin clear of the `news` tag does not reach this hold, which lapses within a minute anyway.

| Requests to the data service, per query and app instance, while pages are being opened | Before | Now (deferred pages) |
| --- | --- | --- |
| Reads | at most 1 per 300 s | at most 1 per 60 s |
| Follow-up refresh | none | at most 1 per 60 s, only when the service says one is due |

So the pages can ask up to about five times as often as before for reads that only look up stored rows. This counts against the service's limit of 120 requests a minute per IP (where the limiter is configured), and the app reaches it from few IPs. Each company's stock page and each distinct set of holdings is its own query. The limit is unchanged.

| Case | What the reader sees |
| --- | --- |
| Fresh rows | The stored headlines. |
| Stale rows | The stored headlines, each with its age. Once the refresh has finished, opening the page again shows the newer ones (up to about a minute later on another app instance). |
| Stale rows and the follow-up fails or is lost | The same stored headlines. A failure, including 429 or 5xx, is logged as `[news] follow-up refresh failed`, without the query. |
| Nothing stored (first read of a company, or an empty table) | Waits for the refresh as before, inside the budget below; if that exceeds the app's 15 s, "Could not load" or the empty state. |

**Refresh time budget (#942).** When a refresh runs inside a read that someone waits on, the app gives it 15 s. Constants, not settings:

| Limit | Value | Where |
| --- | --- | --- |
| One feed download, start to finish | 6 s | `news.py`, `FEED_DEADLINE_SECONDS` |
| Market and regulator feeds | all seven at once | `news_service._refresh_broad` |
| Company feeds in flight | 4 | `SYMBOL_FETCH_CONCURRENCY` |
| All company feeds of one read | 7 s | `SYMBOL_FETCH_BUDGET_SECONDS` |
| No further company is stored after | 9 s | `SYMBOL_REFRESH_BUDGET_SECONDS` |
| Tone scoring requests (per socket operation) | 5 s | `news_decision.py`, `TIMEOUT_SECONDS` |

A company whose feed times out, that misses the budget, or that is left unprocessed by an error is forgotten from the attempt memory, so the next read tries it. An empty answer or a refusal (such as a 429) is remembered for the TTL. The budget does not cover container start-up: a read that lands on a new Cloud Run instance also waits for that.

**Cursor.** Keyset pagination on `(published_at, id)`, base64 JSON, newest first. Page size 1 to 50, default 20 (`news_service.py`, `_encode_cursor`). A malformed cursor is ignored and the first page is returned.

**Symbol list.** The Next route `/api/news` accepts at most 10 well-formed symbols (`^[A-Z0-9&.-]{1,20}$`, #701); the service accepts up to 25 per read, upper-cased (`_MAX_SYMBOLS_PER_READ`). A symbol that is not in the company master refreshes nothing and returns whatever is stored for it.

**Regulator exclusion.** `GET /news` leaves the regulator sources out unless `include_regulatory=true`, which only the retrieval indexer sends (`indexer.ts:125`).

**Pulse.** The three-theme brief is generated from the newest 20 headlines (`HEADLINES = 20`). Themes are earnings, macro and sector. Tickers are allowed only when they appear in square brackets in a headline (`buildNewsBriefPrompt`, `sanitizeTickers`), so the model cannot introduce a ticker.

**Pruning (#704).** Old rows are deleted at most once an hour per service instance, after a market refresh that fetched something (`_prune_if_due`).

**One read per stock (#704).** The stock insight, brief and signals ask the service for the same ten headlines and cut them to what they need (`lib/news/stockNews.ts`), so they share one cached read. The stock page's own deferred read is separate.

**Stock-page tone counts.** The stock brief's "NEWS TONE" line (`stockBrief.ts:186`) counts positive and negative percentages over the stock's recent headlines. It mixes VADER and Gemini tones, and it is computed from at most ten stories. It is labelled as a tone count, not a signal.

## 6. API reference

Public routes (Next app) and the internal service route. Checked against `public/openapi.json` on 2026-12-24.

| Method and path | Auth | Parameters | Response | In `public/openapi.json`? | Notes |
| --- | --- | --- | --- | --- | --- |
| GET `/api/news` | none (public) | `symbols` (comma list), `limit` 1 to 50 (default 20), `cursor` | `{ items, next_cursor }` | Yes, under "Market data" | Matches the Next route. The `items` schema in the spec is an untyped object, so `sentiment_source` and the field list are not documented. No rate limit on this route. |
| POST `/api/insights/news` | session or PAT, own AI key | body `{ force? }` | `{ success, data: { content, model, generatedAt }, meta: { cached } }` | Yes, under "AI" | Spec lists 400, 401, 429 and 503. The code also returns 502 when generation fails or the model returns unreadable output (`route.ts:48`), and the spec does not list it. |
| POST `/api/insights/news-tone` | session only (no PAT), Gemini key | body `{ items: [{ id, title, summary? }] }`, 1 to 30 | `{ success, data: { tones: [{ id, sentiment, confidence }], requested }, error: null }` | Yes, under "AI insights" | Spec matches the code on the 422 `no_gemini_key`, 400 and 401. The spec lists 200, 400, 401, 422, 429 and 502, and the code returns each. The 502 covers `invalid_key`, `unavailable`, `provider_error` and `bad_response` (`route.ts` STATUS map). The spec's 429 text says "per-user AI limit"; the route's limit is the `ai` tier. |
| GET `/news` (fundamentals-api) | none in code | `symbols`, `limit`, `cursor`, `include_regulatory` | `NewsPageOut` | No. Internal service route, consumed by `newsApi.ts` and the retrieval indexer. | `include_regulatory` is not in the public spec and is not in the Next proxy. No auth is enforced in the service code read. |
| MCP `get_news` | MCP key | `symbols` (up to 20), `limit`, `cursor` | Same page shape | Not an OpenAPI path. Described in the tool definition (`mcp/tools.ts:141`). | Tool text says VADER tone and no article bodies. |

Where the spec and the code disagree: the `/api/news` item schema is untyped and omits `sentiment_source`, and the `/api/insights/news` entry does not list the 502 that `route.ts:54` returns when generation fails. Everything else in the table matched on the fields read. This page does not edit the spec.

Internal service contract, from `app/api/routes/news.py`: `NewsItemOut` has `url`, `title`, `summary`, `source`, `published_at`, `sentiment`, `sentiment_score`, `sentiment_source` (default `vader`) and `symbols`.

## 7. Data model

Tables in Postgres (`services/fundamentals-api/app/db/models.py`, migrations `31f04c1b3507` and `c4d8a1f6e290`):

| Table | Columns (main) | Keys and indexes | Notes |
| --- | --- | --- | --- |
| `news_items` | `id`, `url` (1024), `title` (512), `summary` (2000, nullable), `source` (128), `published_at` (timestamptz), `sentiment` (16), `sentiment_score` numeric(6,4), `sentiment_source` (16, default `vader`), `fetched_at` | Unique `url` (migration name `uq_news_item_url`; ORM uses `unique=True`). Index `ix_news_items_published_at`. | Shared table, not per user. No user column. |
| `news_item_symbols` | `id`, `news_item_id` (FK, cascade delete), `symbol` (32) | Unique `(news_item_id, symbol)` (`uq_news_item_symbol`). Index `ix_news_item_symbols_symbol`. | Many-to-many tags. An item with no tags is valid. |

Retention is applied in `news_service._prune`: non-regulator items older than `NEWS_RETENTION_DAYS` (30) and regulator items older than `REGULATOR_RETENTION_DAYS` (180) are deleted. Pruning runs only after a refresh that fetched something. A read never filters by age, so stale rows stay visible until a refresh runs and prunes them (section 12).

Chunks in MongoDB (`chunks` collection, retrieval corpus): news chunks have `docType: 'news'`, `userId: null`, `sourceUrl`, `title` and `publishedAt` (`indexer.ts`, `newsMeta`). See section 12 for the prune interaction.

No news data is written by the Next app to Postgres. The Next app reads the feed through the service and writes only to the Mongo corpus, the insight cache and the user's own tables.

## 8. External dependencies and channels

| Dependency | Purpose | Auth | Cost | Rate limit or cadence | ToS and notes |
| --- | --- | --- | --- | --- | --- |
| Economic Times, LiveMint, BusinessLine, Moneycontrol RSS | Broad stream | none | free | none published; polled at most every 30 min on read | `docs/data-sources.md` lines 93 to 99. Business Standard and NDTV Profit feeds were dropped (403 and off-topic). The code sets no explicit User-Agent for these feeds (`news.py:139`), unlike the regulator fetch. |
| Google News RSS | Per-company stories; also used by the research agent's `web_search` | none | free | none published; one request per symbol per stale read (60 min) | `docs/data-sources.md` lines 102 to 110. Google's notice limits the feed to personal, non-commercial feed-reader use. Entries are `news.google.com` redirect links. MarketMitra keeps headline, summary, link and time only. The research agent's use is recorded in the same section. |
| RBI, TRAI, SEBI press feeds | Regulator notices (retrieval) | none | free | fetched with the 30-min broad refresh | `docs/data-sources.md` lines 112 to 116. Neutral tone, no tags, 180-day retention. |
| Gemini Decision 2 (operator key, ingestion) | Tone at ingestion | operator key in a header (`x-goog-api-key`), never logged | operator-paid, per token | at most 60 headlines per refresh (default) in batches of 30 | `docs/data-sources.md` lines 229 to 241. ADR 0105 holds the cost reasoning. Off without the key. |
| Gemini Decision 2 (user key, on request) | Tone re-read on `/news` | the user's own saved key | the user's account | `ai` tier, 15 per minute per signed-in user | Only the headline text and short summary are sent, and only when the user presses the button. Nothing is stored by MarketMitra. |
| AI provider (user key) | News pulse brief | user's own key | the user's account | `ai` tier, 15 per minute; brief cached one hour | Sends up to 20 headline titles with their source and bracketed tickers, inside an untrusted block. Summaries are not sent. |
| AI provider (user key) | Stock brief and stock signals | user's own key | the user's account | as above | Sends up to 5 (`stockInput.ts:16`) or 10 (`stockSignalsServer.ts:11`) headline titles with their tone. |
| AI provider (user key) | Mitra chat, portfolio context | user's own key | the user's account | per chat rules | Sends up to 10 headlines (`chatContext.ts`, `MAX_NEWS`) with tone labels. |
| Cost controls endpoint (`COST_CONTROLS_URL`) | Operator AI kill switch for ingestion tone | none in code | n/a | answer cached 60 s | If set, scoring runs only when the answer is clearly `allowed: true`; anything else, including errors, means no scoring. |
| Corpus indexer | `search_context` passages | Mongo and embeddings as in ADR 0020 | free (local embeddings) | every two hours (`index-corpus.yml`) | Embeds the newest 150 items with `includeRegulatory: true` and prunes news chunks older than 45 days, regulator notices older than 180. A source whose stored windows already match is skipped before embedding (#701), so only new or changed items cost CPU. Changed items are embedded together, up to 32 windows a request, to stay within the data service's rate limit (#995). Items already older than the 45 days are not embedded. |

Channels (where news appears): `/news` page; stock page `DeepDive`; index page; portfolio page; Mitra chat context and tools; stock brief; MCP `get_news`; retrieval corpus. Not in: the daily digest (`lib/mailings/digest.ts` has no news input), email notifications, alerts.

## 9. Configuration

Names only. Values are never documented here. Service settings are named as the field names in `services/fundamentals-api/app/config.py` in upper case; whether an environment prefix applies is not verified.

| Name | Where read | Default in code | Purpose |
| --- | --- | --- | --- |
| `FUNDAMENTALS_API_URL` | `src/lib/dashboard/newsApi.ts:6` | `http://localhost:8420` | Base URL of the service that serves `/news`. |
| `NEWS_BROAD_CACHE_TTL_MINUTES` | service config | 30 | Broad stream staleness. |
| `NEWS_SYMBOL_CACHE_TTL_MINUTES` | service config | 60 | Per-symbol staleness. |
| `NEWS_RETENTION_DAYS` | service config | 30 | Prune age for non-regulator items. |
| `REGULATOR_RETENTION_DAYS` | service config | 180 | Prune age for regulator notices. |
| `NEWS_DECISION_API_KEY` | service config | empty (off) | Enables Gemini tone at ingestion. Set as a secret, never in the repo. |
| `NEWS_DECISION_MAX_PER_REFRESH` | service config | 60 | Cap on headlines scored per refresh. |
| `COST_CONTROLS_URL` | service config | empty (no switch) | URL of the app's operator AI switch. |
| `CRON_SECRET` | Next (`index-corpus` route), `index-corpus.yml` secret | none | Bearer for the corpus job. In production the route refuses to run without it. |
| `INDEX_CORPUS_URL` | `index-corpus.yml` repo variable | production URL | Overrides the job's target. |
| `RAG_FILING_SYMBOLS` | indexer | built-in list of ten symbols | Filing symbols for the same corpus job (not news, listed because the job is shared). |

## 10. Hosted vs self-host behaviour

- **Feed and headlines.** Identical in both modes. The feed is public and global (`/api/news` needs no session). Nothing in the feed depends on `isHosted()` (ADR 0010).
- **Holdings filter, holdings news on the portfolio page, the stock page's per-user blocks.** Use `getCurrentUserId()`. Hosted uses the signed-in user (Clerk, ADR 0005). Self-host uses the single local user (`'local'`).
- **Mitra news pulse and tone re-read.** Use the signed-in user's AI key. The tone re-read reads the key through `getGeminiKey` (`src/lib/ai/decision/use.ts`), which falls back to the environment key through `getUserAiConfig`. The pulse route calls `getUserAiConfig(userId)` without the `allowEnv` option that the IPO route passes (`src/app/api/insights/news/route.ts:29`). Whether that helper falls back to an environment key by default was not verified, so whether self-host and hosted differ for the pulse is open.
- **Operator tone at ingestion.** Process-wide, so it applies to both modes whenever the service has the key. It is one operator key for everyone.
- **Corpus job.** Runs against the deployed app with `CRON_SECRET`. Self-hosters run their own scheduler (the route's comment says so).
- **Admin-only features.** None in this area.

## 11. Security and privacy

- **Untrusted headlines.** Titles and summaries come from third-party feeds. The brief prompt wraps them in an untrusted block and says they are data (`buildNewsBriefPrompt`, `untrusted`). The stock brief wraps them too (`stockBrief.ts:177`). Tickers the model writes are unwrapped unless they are in the allowed set (`sanitizeTickers`).
- **Links.** Story links go through `safeHref` and open with `rel="noopener noreferrer"` (`StoryCard.tsx`).
- **Summaries as text.** Summaries are cut and stripped of tags and entities in the browser (`cleanExcerpt`) and of tags in the service (`_clean_summary`). The UI renders them as text, not HTML.
- **Keys.** The operator key goes in a header and is not logged; failure logs record only the exception type or the HTTP status (`news_decision.py`). The user's Gemini key is used server-side only. The response never includes it.
- **Input limits.** The tone route caps items at 30, titles at 500 characters and summaries at 2000 (zod). The service caps `limit` at 50, symbols at 25 and cursor decoding fails closed.
- **Authorization.** `GET /api/news` and the service are public by design. The per-user routes check the session. The tone route refuses PAT tokens (`allowPat: false`). The pulse route calls `getCurrentUserId()` with no options, and the helper accepts a PAT unless `allowPat` is false (`currentUserId.ts`), so the pulse route accepts a PAT.
- **Cron.** `index-corpus` requires `CRON_SECRET` in production. Outside production, with no secret set, it runs without auth (`route.ts`, `authorize`). That is intentional and documented in the route, but it is a difference from `authorizeCron` used by the digest, which always requires the secret.
- **Service network exposure.** The fundamentals service code read has no auth middleware (`app/main.py`). Whether it is reachable only from the app is a deployment question, not verified here.
- **Privacy.** Holdings symbols are sent to the service only for the holdings filter, and as part of the page's server render. The Gemini re-read sends public headlines only. Mitra prompts with news include the user's own holdings context; that is covered by the chat page.
- **Rate limits.** `ai` tier (15 per minute per signed-in user, 6 per minute anonymous, `rateLimit.ts:42`) applies to the pulse and tone routes. `GET /api/news` has no route-level limit.

## 12. Failure modes and degradation

| Failure | What the user sees | Notes |
| --- | --- | --- |
| Feed or service down | The server page still renders an empty feed (`getNews`), but `/api/news` now answers 502 and the client shows "Could not load the news" with Try again, keeping its cursor (#701). The first server render still reads as "No news right now" (#705). | Errors are swallowed in `newsApi.ts` (the empty state is honest but gives no reason). |
| Broad refresh fails everywhere | Stale rows keep being served. | *Fixed in #701:* a refresh is attempted at most once per TTL per key in a process (`_should_refresh`), and the broad freshness check looks only at the broad feeds. A cold instance still retries (#702). |
| A symbol has no Google News hits | Stock block shows nothing. | *Fixed in #701:* the empty result is remembered for one TTL per process (`_attempts`), so it is not re-queried on every read; a timeout is not remembered (#942). A persisted state is in #702. |
| A read with many stale symbols | Some companies' newest stories appear only on a later read. | *Changed in #942:* fetched four at a time inside a budget (section 5). The per-symbol cap is 25. |
| Slow or blocking feed host | One feed is skipped and logged; the others still load. | *Fixed in #701:* feeds are downloaded with httpx (honest User-Agent, 2 MB cap, status check) and parsed from the bytes. *Changed in #942:* the broad and regulator feeds are downloaded together, each with a 6 s deadline. |
| Gemini Decision ingestion fails | Items keep VADER tone; no error shown. | Batch failures lose only that batch (`score_items`). |
| Tone key missing | Badges show VADER; the page's note says Gemini needs a key. | `/api/insights/news-tone` returns 422 `no_gemini_key`, shown as a message. |
| Tone re-read fails | A specific message for `rate_limited`, `invalid_key` or `unavailable`; a generic message otherwise. | `NewsFeedClient.tsx`, `RESCORE_ERRORS`. |
| Pulse has no headlines | 503 "No headlines are available right now." | The card shows the error. |
| Pulse brief is old | Shown with its age; marked expired after six hours. | `briefAge.ts`. The stored brief is not regenerated on read. |
| A database connect stalls | The read takes about 10 s longer, then carries on. | `app/db/session.py`, `connect_with_retry` (every route of the data service, #896). A second stall fails the request. |
| The database drops a connection mid-query | That one read fails with a 500; the next one works. | Seen once (26 December 2026, "server conn crashed?"). Not retried. |
| Feed has rows older than retention | Old rows stay visible until a refresh that fetches something prunes them. | No age filter in `get_news` (`news_service.py`, `get_news`). |
| One stored row is refused by the database | That story is left out and logged; the rest are stored (#703). | `news_service._store`, SQLSTATE classes 22 and 23 only. A lost connection still fails the refresh. |
| The data service is down during a corpus run | The run reports "the data service did not answer" in `errors` (#703). | `indexer.ts`, `fetchRecentNews`. |
| Corpus chunks outlive their source rows | A story the feed has dropped after 30 days can still be retrieved until its chunk passes 45 days. | Two retention clocks: `NEWS_RETENTION_DAYS` (30) in Postgres and the indexer's 45 days in Mongo. Not reconciled for news. Regulator notices are kept 180 days in both (#703), told apart by the link's host (`rbi.org.in`, `trai.gov.in`, `sebi.gov.in`). |

Staleness and missing sentiment, as shown:
- Each story shows its relative time (`relativeTime`) and an ISO `dateTime` attribute. There is no banner for an old feed.
- `sentiment` is always set in the API (VADER scores every headline). The UI never shows a blank badge. The badge tooltip says whether Gemini or VADER read it (`toneTitle`).
- A regulator notice is forced to `neutral` at ingestion, but its `sentiment_source` is left at the default `vader`, so the tooltip would read as a VADER read. The notice is hidden from the feed, so this shows only in retrieval output.

Open questions:
1. Is `refresh_all()` meant to be called by a scheduler? The service README says a warm-up cron is optional and that reads do not need it, but it also says tracked symbols always get Google News. Both cannot be true as the code stands.
2. Answered in #701 (in-process negative cache, #702 for a persisted one).
3. Timeout added in #701; moving refresh off the read path is #702.

## 13. Testing

Tests exist; none were run for this page (the brief did not allow it).

| Area | File | Notes |
| --- | --- | --- |
| Feed helpers (tone copy, excerpt, hero, trending, topic filter, rescored tones) | `src/lib/news/news.test.ts` | Vitest, node environment, about 16 cases by a grep of `it(` and `test(`. |
| News-tone route | `src/app/api/insights/news-tone/route.test.ts` | Route-level test. |
| Ingestion (RSS, VADER, tagging) | `services/fundamentals-api/tests/test_news.py` | pytest. |
| Refresh deadlines, concurrency and budget | `services/fundamentals-api/tests/test_news_refresh_time.py` | pytest, offline. |
| Storing, and storing during a prune | `services/fundamentals-api/tests/test_news_store_db.py` | pytest, needs a throwaway Postgres (`NEWS_TEST_DATABASE_URL`). |
| Gemini Decision at ingestion | `services/fundamentals-api/tests/test_news_decision.py` | pytest. |
| Regulator notices and DB behaviour | `services/fundamentals-api/tests/test_news_regulatory_db.py` | pytest, touches the database; not run. |
| Corpus indexer | `src/lib/rag/indexer.test.ts` | Vitest. |
| News read, paging and a refused row | `services/fundamentals-api/tests/test_news_read_db.py` | pytest, real SQL; runs in CI. |
| Decision prompt, app and service | `tests/fixtures/news_tone_contract.json`, checked by `test_news_decision.py` and `toneContract.test.ts` | Change the prompt in both. |

Not covered as far as the files read show: the news page client (`NewsFeedClient`) and the components have no test file in `src/components/news/`. The retention prune against real Mongo chunks and the stale-read path against live feeds are not tested here.

## 14. Related ADRs and archive

- [0015 news feed scope](../decisions/0015-news-feed-scope.md): free RSS only, VADER headline tone, no article bodies, lazy TTL.
- [0047 news page curated feed](../decisions/0047-news-page-curated-feed.md): the curated page, holdings filter and trending tickers.
- [0105 news tone with Decision 2 at ingestion](../decisions/0105-news-tone-with-decision-2-at-ingestion.md): optional operator key, confidence cut-off, `sentiment_source`.
- Related ADRs (not copied here): ADR 0020 for the retrieval corpus, ADR 0104 for the user-key Decision model, ADR 0054 and 0070 for the unrestricted-mode rules that do not apply to news.
- Archive: [`docs/archive/news-feed.md`](../archive/news-feed.md) holds the build detail of the shipped feed. Other archive files mention news in passing (`api-surface.md`, `insight-card.md`, `rag-chat.md`, `multi-agent-analysis.md`); they were not read for this page.

## 15. Review log

Reviewed on 2026-12-24 under issue #701 by five read-only agents (code, security, design, senior developer,
performance). Every finding was checked against the code before a decision. **Fix now** = fixed in this PR;
**Issue** = filed for later; **Reject** = not a defect or already handled.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Feeds fetched by feedparser's own downloader: no timeout, size cap, User-Agent or status check; a 403 looks like an empty feed | code, security, senior dev | High | Fix now | `fetch_feed_bytes` (httpx, 20 s, 2 MB) |
| 2 | An empty symbol is re-queried on every read; the broad stream looks fresh when a per-company item is fresh | code, security, senior dev, performance | High | Fix now (once per TTL per process, broad-only check); persisted state in #702 | `news_service.py` |
| 3 | Future-dated item pins the feed and looks fresh; items older than retention are stored, pruned and re-scored | code, senior dev | Medium | Fix now | clamp to now, drop expired before store |
| 4 | Non-http(s) links (`javascript:`) stored and served to API and MCP consumers | security | Low | Fix now | `entry_to_item` |
| 5 | `/api/news` forwards any symbol list; an outage returns an empty 200; client treats a non-OK reply as an empty page, loses its cursor, and a stale response is appended after a view switch | security, code, senior dev, design | High / Medium | Fix now | route (10 symbols, regex, 502), `NewsFeedClient.tsx` |
| 6 | Scraped titles and retrieval passages go raw into Mitra chat, stock insight and passage prompts | security | Medium | Fix now | `untrusted()` in `chatContext.ts`, `insightPrompts.ts` |
| 7 | Corpus indexer embeds all 150 items every two hours before comparing hashes | performance | High | Fix now | `sourceMatchesWindows` |
| 8 | Portfolio news says Bullish and Bearish; ADR 0047 rejects it; explainer says VADER when Gemini read it | senior dev, code | High / Low | Fix now (copy) | `newsView.ts`, `PortfolioNews.tsx`, `page.tsx` |
| 9 | Persisted fetch state, no scheduled ingest, serial fetches, story identity and canonical URLs, tagging misses and false hits, Google query recall, tone versioning and the impact scale mix, holdings cap | senior dev, code | High / Medium | Issue | #702 (ADRs needed) |
| 10 | Google News terms: the 2026-09-06 review allows storing and re-serving; the 2026-11-25 note says personal, non-commercial use | senior dev | High | Issue, **maintainer decision** | #702 |
| 11 | Real-SQL tests never run in CI; bulk store; corpus retention clocks; index-corpus auth without a secret | senior dev, security, performance | Medium | Issue | #703 |
| 12 | Page awaits serially, card re-renders, pulse hash churn, cache keys differ across callers | performance | Medium / Low | Issue | #704 |
| 13 | Error and stale states, skeleton, tabs semantics, URL state, 44px targets, tokens, link cue, tone badge, popover focus, AI card labelling | design | High / Medium | Issue | #705; tab keys, popover focus, touch targets and result announcement fixed |
| 14 | No XSS, SQL injection, SSRF or XML risk found; cron auth, key handling, brief cache per user | security | n/a | Reject: checked and sound | `safeHref`, `cronAuth.ts`, `news_decision.py` |

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` (also with `MONGODB_URI` unset) and
`pytest`. Not run locally: `npm run build` (CI). The Python tests are offline (a mock transport and fixture feeds);
the store, staleness queries and pruning were not run against a database, and no feed was fetched.

**Production checks for the maintainer after deploy:** (1) `/news` lists headlines and "Load more" works; (2) with
the data service stopped briefly, the page shows "Could not load the news" and Try again, not an empty feed; (3) the
next `index-corpus` run is much faster (check its logs for `changed` close to 0 on a quiet run); (4) the portfolio
news filters read Positive tone and Negative tone.

**Update, 2026-12-30 (#942):** reads that refreshed took up to 40 s against the app's 15 s. Cloud Run logs showed, on a warm instance, about 5.5 s between the last market feed and the next call (name tagging ran about 2,300 regexes per headline on the event loop, plus the parse, one query and the cost switch), about 4 to 5 s of regulator feeds fetched in turn, one company fetched and stored at a time, and a full refresh on "Load more" reads. All four were changed (sections 5 and 12). Checked with the offline tests, the real-SQL store tests and one timed local run against real feeds; **not** checked on Cloud Run. Container start-up (3 to 20 s in the same logs) is unchanged.

**Update, 2026-12-31 (#942):** the News, stock, index and portfolio pages now get stored rows first and the refresh follows (section 5). Checked with offline tests only; **not** run against Cloud Run. Needs a data service deploy; an app deployed ahead of it behaves as before.

**Update, 2026-12-31 (#703, part):** a refused row no longer loses the batch; the symbol read is a semi-join with no `DISTINCT`; regulator chunks are kept 180 days (a chunk already pruned at 45 days returns only if its item is still among the newest 150); the corpus run reports an unreachable service; the Decision prompt has a shared contract fixture. Open on #703: the `(published_at, id)` index (needs a migration), bulk insert, indexing a story under every symbol (needs a change to the chunk schema and vector filter), and the nested-name tagging case (with #702). The cron route's no-secret path is self-host development only and `GET` is kept, both on purpose. Checked with offline tests and a throwaway Postgres.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#770 (part of #715):** the impact labels above. A Gemini-scored story is no longer rated material or high for every non-neutral tone; only the position size counts.
- **#776 (part of #680, #710, #716):** the news read from the data service has a 15-second budget (`DATA_SERVICE_TIMEOUT_MS`, `src/lib/dashboard/newsApi.ts`). A timeout takes the same path as an unreachable service: the feed shows its empty state.
- **Still open:** the review findings in section 15 that are not listed here.

**Update, 2026-12-26 (#705, completed):** `#797` added external-link cues (`↗` + sr-only), IST timestamps on hover, `"Headline tone:"` sr-only prefix, focus-preserving `Load more` (`aria-busy`/`aria-disabled`), end-of-feed text, plain empty copy, and Gemini Google disclosure; this PR switches `NewsFilters` from incomplete `tablist` to `aria-pressed` buttons, puts `.feed` first in DOM order, renames `"Markets news"` → `"Market news"`, labels `TrendingTickers` honestly (`"Most mentioned in the latest 50 headlines"`, neutral zero change, real minus sign `−`, dash on unavailable), and removes all remaining raw hex and sub-`12px` rules across News CSS modules (`TickerPill` `44px` coarse targets). Server-persisted refresh-timestamp freshness (`"Updated ..."` / stale chip) depends on `#702`.

**Update, 2026-12-31 (#704, rest):** the filtered and re-read lists on `/news` are memoized; a re-read skips headlines already sent; the pulse is no longer hashed by headline URLs (the one-hour TTL alone decides); stock AI readers share one ten-headline read; per-symbol freshness is one `GROUP BY` query; pruning runs at most hourly. The `TickerPill` popover already renders and fetches only once opened, so nothing changed there. Checked with offline tests and a throwaway Postgres; speed was not measured.

**Update, 2026-12-27 (#704, partial):** `src/app/(app)/news/page.tsx` now starts `listHoldings`, `getNews`, `resolveHasAiKey` and `getCachedInsight` in parallel via `Promise.all` (only `dayChanges` waits for the trending symbols from the feed), and `StoryCard` is wrapped in `React.memo` to avoid unnecessary card re-renders during filtering and rescored-tone updates.

