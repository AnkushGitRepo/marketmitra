# Screener

## 1. Summary and status

The Screener filters the NSE universe (main board and SME) by fixed financial fields: market cap, P/E, P/B, ROE, ROCE, dividend yield, debt/equity and 3-year sales and profit growth. It has two modes on one page at `/screener`. **Fundamentals** is a server-filtered table with URL-synced filters, presets, sorting, paging and CSV export. **Stock SIP** is a precomputed table of historical whole-share SIP returns (`?tab=sip`). Both read data that background jobs wrote earlier. No screen runs a scrape on the read path. Mitra, the AI assistant, uses the same filter contract through the `run_screener`, `get_screener_options` and `open_screener` tools.

The data is served by `services/fundamentals-api` from one Postgres table, `screener_metrics`. Price fields come from a Yahoo bulk job, and fundamentals come from a rotating Screener.in scrape.

| Item | Value |
| --- | --- |
| Owner area | Screener (`src/app/(app)/screener`, `src/app/api/screener`, `src/lib/screener`, `src/lib/dashboard/screener*.ts`, `src/lib/dashboard/stockSip.ts`, `src/components/screener`, `src/app/api/cron/refresh-screener-quotes`, `services/fundamentals-api/app/api/routes/screener.py`, `services/fundamentals-api/app/services/screener_service.py`, `services/fundamentals-api/scripts/refresh_screener_universe.py`) |
| ADRs | [0025](../decisions/0025-screener-bulk-ingestion-and-shared-filter-schema.md) (bulk ingestion and shared filter schema), [0033](../decisions/0033-screener-hybrid-refresh-and-ranked-search.md) (hybrid refresh and ranked search), [0034](../decisions/0034-mitra-screener-assistant.md) (Mitra as screening assistant), [0045](../decisions/0045-screener-live-filters-and-mobile-cards.md) (live filters and mobile cards). Related: [0066](../decisions/0066-sme-stocks.md) (SME boards), [0088](../decisions/0088-stock-sip-simulator-and-metrics.md) (Stock SIP). |
| Issue | #683 |
| Last reviewed | 2026-12-24 (read from code; no database, network, test or environment calls were made for this page) |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Fundamentals table, filters, presets, sort, paging | Built. Default screen depends on how many companies have scraped fundamentals (section 5). |
| URL sync and shareable links | Built. The client writes the URL with `history.replaceState`. |
| CSV export | Built. Up to 5,000 rows, formula-injection guard. |
| Board selector (main board, SME, all) | Built (ADR 0066). |
| Facets (sector and industry lists) | Built. Cached 300 s. |
| Stock SIP tab | Built. Precomputed in fundamentals-api; the refresh script is `scripts/refresh_stock_sips.py` and was not read for this page. |
| Bulk quote refresh (Yahoo, daily, Mon to Fri) | Built. Cron route plus GitHub Actions workflow. |
| Incremental fundamentals scrape (Screener.in, daily) | Built. `scripts/refresh_screener_universe.py`, run by GitHub Actions. |
| Mitra screener tools | Built. `run_screener`, `get_screener_options` (MCP), `open_screener` (chat only). |
| Free-form expressions or saved screens | Not built (deliberately deferred by ADR 0025). |

## 2. Goals and non-goals

Goals:

- One filter contract (`screenerSchema.ts`) shared by the page, the API, the CSV export, Mitra and the MCP tools, so none of them can express a filter the others cannot.
- Filters and sort run on the server over the whole matching set, not over the visible page (`screener_service.py` `query_screener_page`, `_order_by`).
- A row never shows a fabricated number. A dash means "not available yet", not zero (page intro copy, `toScreenerQuoteRow` in `bulkQuotes.ts`).
- Yahoo prices never overwrite a live quote with an older scrape (`_QUOTE_OWNED_FIELDS`, `screener_service.py:41`).
- A failed scrape never counts as "no data" (`fetch_status != 'failed'`, `screener_service.py:259`).

Non-goals (as implemented today):

- No per-user data. The screener has no saved screens and no per-user rows. The page itself sits behind sign-in in hosted mode (section 10).
- No free-form query language, no OR across fields, no sector-pair query. Mitra runs one sector at a time (`prompts.ts:305`).
- No intraday prices. The price fields are a daily snapshot.
- No investment advice. Every Mitra result carries `NOT_ADVICE` (`mcp/tools.ts:36`).
- No plan or paid gating.

## 3. User flows

**Open the page.** `page.tsx` runs on the server. With no URL filters it picks a default screen (section 5), then renders the first page of results. The browser gets the rows and the facets in the HTML. The first SIP page is fetched by the server only for `?tab=sip`; switching to the tab loads its code and rows then (#686). A page past the end shows the last page that has rows, and with no `sort_by` the table marks market cap, high to low, which is the order the service uses.

**Change a filter.** A dropdown (board, sector, industry) applies at once. A number or text field waits 300 ms (`ScreenerPageClient.tsx:37`). `buildFilters` in `draft.ts` validates the draft. An error (not a number, minimum above maximum) is shown and no request is sent. A valid draft calls `load()`, which fetches `/api/screener?...` and writes the same query to the URL. A stale response is dropped by `requestId` (`ScreenerPageClient.tsx:63-64`, `84`, `92`).

**Apply a preset.** Seven presets in `presets.ts` (`quality`, `value`, `dividend`, `growth`, `debt-free`, `large-cap`, `small-cap`). A preset that needs scraped fundamentals is flagged `needsFundamentals`.

**Sort and page.** Sort options are generated from the range fields (`view.ts` `SORT_OPTIONS`, high-to-low and low-to-high). Page sizes are 25, 50, 100 and 200, default 50 (`pageMath.ts`). Paging changes `offset` in the URL.

**Export CSV.** The "export" link points at `/api/screener/export?<current filters>`. The file has every matching row, up to 5,000 (section 6).

**Switch to Stock SIP.** `ScreenerTabsShell` sets `?tab=sip` with `replaceState` and renders `ScreenerSipView`. The fundamentals view, once shown, stays mounted and hidden, so its filters and results are unchanged on the way back and match the URL; a screen that finishes meanwhile keeps `tab=sip` in the URL (#1091, `e2e/screener.spec.ts`). `ScreenerSipView` fetches `/api/screener/sip` on each filter change. Defaults: 5Y tenure, main board, minimum market cap ₹1,000 Cr, minimum average volume 50,000 shares per day.

**Ask Mitra.** A user asks a screening question in chat. Mitra calls `get_screener_options` to get exact sector names, runs `run_screener` a few times to tune the bounds, then calls `open_screener` once. That last call returns a `to` URL and the matches, and `AiWidget` navigates the page there (`AiWidget.tsx:185-187`).

## 4. Architecture

Component view. Solid boxes are code paths. External services are drawn as their own nodes.

```mermaid
flowchart LR
  Browser["Browser"]
  Mitra["Mitra chat (ai/chat route)"]
  Gha["GitHub Actions schedules"]

  subgraph Next["Next.js app"]
    Page["(app)/screener page.tsx (server)"]
    Client["ScreenerPageClient, ScreenerSipView (client)"]
    ApiScreen["api/screener route, export, facets"]
    ApiSip["api/screener/sip route"]
    Cron["api/cron/refresh-screener-quotes"]
    Params["lib/screener/params.ts parseScreenerParams"]
    Schema["lib/dashboard/screenerSchema.ts (filter contract)"]
    Dash["lib/dashboard/screener.ts runScreenerPage, getScreenerFacets, getScreenerStats"]
    SipLib["lib/dashboard/stockSip.ts runStockSipPage"]
    Mitra2["lib/screener/mitra.ts screenForModel, screenerUrl"]
    Bulk["lib/screener/bulkQuotes.ts refreshScreenerQuotes"]
    Yq["lib/dashboard/yahooQuote.ts"]
  end

  subgraph FA["services/fundamentals-api (FastAPI)"]
    Routes["routes/screener.py"]
    Svc["services/screener_service.py"]
    SipSvc["services/stock_sip_service.py"]
    Script["scripts/refresh_screener_universe.py"]
  end

  Pg[("Postgres: screener_metrics, company_master, stock_sip_metrics")]
  Yahoo["Yahoo Finance (yahoo-finance2)"]
  Screener["Screener.in company pages"]
  AI["AI provider (BYO key)"]

  Browser --> Page
  Page --> Dash
  Page --> SipLib
  Client -->|"/api/screener, facets, export"| ApiScreen
  Client -->|"/api/screener/sip"| ApiSip
  ApiScreen --> Params
  ApiSip --> Params
  ApiScreen --> Dash
  ApiSip --> SipLib
  Params --> Schema
  Dash -->|"HTTP GET /screener..."| Routes
  SipLib -->|"HTTP GET /screener/sip"| Routes
  Routes --> Svc
  Routes --> SipSvc
  Svc --> Pg
  SipSvc --> Pg
  Mitra --> Mitra2
  Mitra2 --> Dash
  Mitra2 --> Schema
  Gha -->|"Mon-Fri 11:00 UTC, POST"| Cron
  Cron --> Bulk
  Bulk --> Yq
  Yq --> Yahoo
  Bulk -->|"POST /screener/quotes"| Routes
  Gha -->|"daily 20:30 UTC"| Script
  Script -->|"2 req/s"| Screener
  Script -->|"POST /screener/ingest"| Routes
  Mitra -->|"tool results and chat"| AI
```

Main-request sequence: a filter change in the fundamentals table.

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant C as ScreenerPageClient
  participant R as api/screener route
  participant P as lib/screener/params
  participant D as lib/dashboard/screener
  participant F as fundamentals-api /screener
  participant DB as Postgres screener_metrics

  U->>C: change a filter
  C->>C: buildFilters (validate draft, 300 ms debounce)
  C->>R: GET /api/screener?filters&limit&offset
  R->>P: parseScreenerParams (400 on bad input)
  R->>D: runScreenerPage(filters)
  D->>F: GET /screener?query (Next fetch cache 300 s)
  F->>DB: one page query with the total as COUNT(*) OVER()
  DB-->>F: rows and total
  F-->>D: JSON array, X-Total-Count header
  D-->>R: rows and total (an error returns an empty page marked unavailable)
  R-->>C: JSON array, X-Total-Count
  C->>C: setData, history.replaceState, drop stale responses
```

State diagram: lifecycle of one `screener_metrics` row. The `fetch_status` values are `ok`, `partial`, `failed` and `quote_only` (`screener.py` docstring; `models.py:408-412`, `screener_service.py:54`, `:141`). Only the bulk quote feed writes `quote_only`. A `failed` row is never written by the refresh script, so it can only come from an older writer.

```mermaid
stateDiagram-v2
  [*] --> NoRow
  NoRow --> QuoteOnly: quote feed for a known NSE symbol (ingest_quotes)
  NoRow --> Ok: Screener.in scrape ok (ingest_screener_metrics)
  QuoteOnly --> Ok: first successful scrape (fundamentals filled, quote fields kept where present)
  Ok --> Ok: quote feed refreshes price fields daily
  Ok --> Ok: next scrape overwrites fundamentals
  Ok --> Partial: scrape parsed a page but a section failed
  Partial --> Ok: later full scrape
  Failed --> Ok: later successful scrape
  Ok --> Failed: fetch_status set to failed (not written by refresh script)
  Failed --> Failed: excluded from every query
```

## 5. Domain rules

**Filter contract.** `RANGE_FIELD_DEFS` in `screenerSchema.ts:15-25` lists nine numeric fields. Each gets `<key>_min` and `<key>_max`. Sector, industry, `q` (up to 64 characters), `board`, `sort_by`, `order`, `limit` (1 to 500) and `offset` (0 to 100,000) complete the schema. Percentages are raw numbers (`15` means 15%). Market cap is in ₹ crore.

**Parsing.** `parseScreenerParams` (`params.ts`) is shared by `/api/screener` and the export route, so both reject the same inputs. Numbers must be finite, and a minimum above its maximum is refused. `board` accepts `mainboard`, `sme` or `all`. `sort_by` must be a range field. Text is trimmed and cut to 128 characters, or 64 for `q`.

**The data service refuses what it cannot honour (#685).** `GET /screener` answers 422 for an unknown `sort_by`, a NaN or infinite bound, a minimum above its maximum, or a sector or industry over 128 characters. Unknown query parameters are still ignored. The field, board, limit and row-field lists exist in both languages; `services/fundamentals-api/tests/fixtures/screener_contract.json` states them and both `test_screener_contract.py` and `src/lib/screener/contract.test.ts` assert it.

**Replies are checked (#685).** `lib/dashboard/screener.ts` parses rows, facets and stats with Zod. A bad page of rows counts as `unavailable`; bad facets or stats count as none. Unknown keys are kept.

**Ingest rows (#685).** The bearer token is checked before the body is validated, so an anonymous caller cannot make the service validate or log anything. `app/services/screener_rows.py` models each row of `/screener/ingest` and `/screener/quotes`: unknown keys are refused (422), at most 500 rows per request, long text is cut to the column length, and a number that is not finite or does not fit its column is stored as NULL (and logged, cut to 80 characters), never clamped. Rows that write the same columns share one multi-row upsert. A symbol repeated in a batch is merged. The refresh script carries on after a failed batch, stops after three in a row, and exits non-zero if any batch was lost.

**Board.** `mainboard` is the default at every layer: API (`screener.py:98`), SQL (`screener_service.py:260`), page (`page.tsx:63`). A URL without `board` means main board, as before ADR 0066. `board` is resolved through `company_master.is_sme`, since `screener_metrics` has no board column (`screener_service.py:247-253`).

**Default screen.** `page.tsx:16-25`. If at least 300 companies have fundamentals (`MIN_FUNDAMENTALS_FOR_DEFAULT`), the default is board `all`, ROE at least 15, debt/equity at most 1, sorted by ROE. Otherwise it is board `all`, market cap at least ₹5,000 Cr (`QUOTE_ONLY_MIN_MARKET_CAP`), sorted by market cap. The size floor is dropped when the user picks SME (`ScreenerPageClient.tsx:131`, `defaults.ts`).

**Negative net worth in Mitra results** (#914). `run_screener` and `open_screener` rows with a negative debt/equity, P/B or book value carry `debt_to_equity: null` and a `debt_to_equity_note` giving the reason (`screener/mitra.ts`), so the model cannot read the ratio as low debt. The page, the CSV export and `/api/screener` still return the stored figure, except a positive P/B beside a book value of zero or less: P/B comes from the daily quote and book value from the slower scrape, so the data service returns it blank and filters and sorts it as blank (`shown_pb`, #911).

**Sort and nulls.** Sort is server-side over the whole match set. NULLs sort last. A negative debt/equity or P/B means negative net worth, not a low value: a maximum filter on either (zero or above, with no negative minimum) leaves those companies out, and a low-to-high sort puts them after the real values (#883). Market cap desc and symbol break ties (`screener_service.py:195-206`). The query builder still falls back to market cap for an unknown `sort_by`, but both APIs refuse one first.

**Banks have no debt/equity** (#946, maintainer decision 2026-12-31). A bank's balance sheet labels the line `Borrowing`, which leaves out deposits, so the scraper does not read it: the column is blank, the row is stored as `partial`, and any debt/equity filter (the default screen's included) leaves banks out.

**Exclusion.** Rows with `fetch_status = 'failed'` are excluded from the page, the count and the facets (`_filtered`, `get_screener_facets`).

**Quote fields (Yahoo).** `bulkQuotes.ts`:
- Main board: one request per 100 symbols, plain `SYMBOL.NS` ticker (`QUOTE_CHUNK_SIZE`, line 9).
- SME: only the series-suffixed ticker (`SYMBOL-SM.NS` or `SYMBOL-ST.NS`, `seriesTicker`, lines 75-79) and only a quote that passes `isFreshQuote`. The plain ticker is deliberately not a fallback (comment, lines 81-84).
- Market cap is converted from rupees to crore (`/ 1e7`, line 46).
- Non-positive P/E and P/B are dropped, so a loss-maker cannot match "P/E under 20" (lines 33-34).
- Dividend yield above 25% is treated as a units glitch and dropped (`MAX_PLAUSIBLE_YIELD_PCT`, line 13).
- Ingest is batched at 500 rows per POST (`INGEST_BATCH_SIZE`, line 10).

**Ownership of fields.** Quote-owned fields are `market_cap`, `current_price`, `pe`, `pb` and `dividend_yield`. On a main-board symbol with a live quote, a Screener.in scrape fills them only where the quote left them empty (`_scrape_update_cols`). For an SME share only `current_price` is quote-owned, so the scrape keeps its valuation current (#684). A quote clears a stored P/E, P/B or yield only for a main-board company and only when it carries at least one valuation figure; a price-only quote clears nothing (#766). Every other field comes from the scrape. An SME placeholder name never replaces a real name (`is_placeholder_name`, line 68).

**Stale-first scrape.** `stale_symbols` returns companies with the oldest or missing fundamentals first, with bigger companies first inside a tier. SME gets at most 25% of a run (`_SME_STALE_SHARE`, `screener_service.py:45`, `blend_stale`).

**Freshness (#684).** A quote older than 7 days is not stored on either board, so a suspended share keeps its old price and old date. After a successful or low-coverage run the cron route expires the app's `screener` cache tag. The page says how many companies the latest price run covered and how old the oldest fundamentals are (`lib/screener/freshness.ts`), shows a warning instead when no price run has stored anything for more than four days, and writes "as of <date>" beside a price that is more than 6 hours older than the newest one.

**Health check.** `refresh_screener_universe.py` exits non-zero when the main-board failure rate is above 20% (`_FAILURE_RATE_THRESHOLD`, line 57; line 167). SME failures do not count toward it.

**Facets.** `sector_counts` and `industry_counts` count companies from `screener_metrics`. `industries` narrows to the chosen sector when one is given (`screener_service.py:316-317`).

**Stats.** `GET /screener/stats` returns `universe` (from `company_master`), `by_board`, `with_quotes`, `with_fundamentals`, `quotes_current` (priced within 6 hours of the newest quote, so a company the latest run missed is not counted), `fundamentals_oldest_at` and the two freshness timestamps. The page uses these for the coverage line.

**Stock SIP defaults.** `sipSchema.ts:33-37` and `withStockSipDefaults` (lines 118-134). Tenure 5Y, sort by the matching XIRR, minimum market cap ₹1,000 Cr, minimum average volume 50,000, limit 50, board main. The fixed disclaimer is `SEBI_SIP_DISCLAIMER` (lines 39-40). It says the figure is historical and not a forecast.

**CSV.** Formula-leading cells (`= + - @` and tab, carriage return) get a leading apostrophe (`csv.ts:29-38`). Rows are CRLF, with a UTF-8 BOM. Numbers are written bare.

## 6. API reference

The table below lists the public Next.js routes and the fundamentals-api routes they call. The openapi column says whether `public/openapi.json` lists the route.

| Method and path | Auth | Response | In openapi.json | Notes |
| --- | --- | --- | --- | --- |
| `GET /api/screener` | none (public) | bare JSON array; header `X-Total-Count`; 400 `{error, message}`; 502 `{error: 'data_unavailable', message}` when the data service is down | yes | `limit` 1 to 500 and `offset` are validated by `params.ts`. With no `limit`, fundamentals-api uses its own default of 100 (`screener.py:123`). Rate-limited in hosted mode. |
| `GET /api/screener/export` | none | `text/csv`, attachment, every match up to 5,000 | yes | `limit` and `offset` ignored. Cache-Control `no-store`. 400 JSON on bad input; 502 when the data service is down (no partial file). |
| `GET /api/screener/facets` | none | `{sectors, industries, sector_counts, industry_counts}` | yes | On a backend failure it answers 502 `{error: 'data_unavailable'}` and is not cached (#913). |
| `GET /api/screener/sip` | none | `{success, data: {rows, total, appliedFilters, note}, error}`; header `X-Total-Count` | yes | `Cache-Control: public, max-age=300, stale-while-revalidate=3600`. 400 envelope on bad input. 503 envelope with `no-store` when the data service is down. `force-dynamic`. |
| `GET` or `POST /api/cron/refresh-screener-quotes` | bearer `CRON_SECRET` (503 when unset, except on a self-host development run, which needs none) | `{success, data: {universe, quoted, ingested, skipped, ms}}` | yes | Refreshes the whole universe from Yahoo. Paused by the cost job switch (`pausedJob`). |
| `GET /screener` (fundamentals-api) | none | array; `X-Total-Count` | internal (not in openapi) | Called only by the Next app. |
| `GET /screener/facets`, `GET /screener/stats` | none | JSON | internal | |
| `GET /screener/sip` | none | array; `X-Total-Count` | internal | |
| `POST /screener/ingest`, `POST /screener/quotes`, `GET /screener/stale`, `POST /screener/sip/ingest` | bearer `SCREENER_INGEST_TOKEN` (503 when unset) | JSON | internal | Write or queue endpoints. `require_bearer` in `app/security.py`. |

**Disagreements between code and `public/openapi.json`:**

1. **SIP search parameter.** openapi documents `search` only. The parser also accepts `q` as an alias (`sipSchema.ts:34`).
2. **SIP tenure case.** openapi shows the enum `1Y, 3Y, 5Y, 10Y` with no note. The parser upper-cases the value first (`sipSchema.ts:24`), so `5y` is accepted.
3. **Limits not in openapi.** The `/api/screener` `limit` cap of 500 and default of 20 are not in its parameter schema (the cap is enforced in `params.ts:9`, `MAX_PAGE_SIZE`). The page's own default size of 50 is a UI choice.

Everything else matched: the parameter names and enums for `/api/screener`, `/api/screener/export`, `/api/screener/sip` and `/api/screener/facets`, the 400 responses, the CSV content type and the 5,000-row export cap (openapi description, `export/route.ts:9`).

Mitra's `run_screener` MCP tool advertises `limit` and `offset` but ignores them. See section 12.

## 7. Data model

**`screener_metrics`** (`services/fundamentals-api/app/db/models.py:373`). Primary key `symbol` (String 32). Columns:

- Text: `name` (256), `sector` (128, indexed), `industry` (128, indexed), `fetch_status` (16, default `ok`), `source_tier` (default `tier3_screener_bulk` for scrapes, `yahoo_bulk_quote` for quote-only rows).
- Numeric, indexed: `market_cap`, `pe`, `pb`, `dividend_yield`, `roce`, `roe`, `debt_to_equity`, `sales_growth_3y_cagr`, `profit_growth_3y_cagr`. All `Numeric`.
- Numeric, not indexed: `current_price`, `book_value`, `face_value`.
- Timestamps: `fetched_at`, `fundamentals_updated_at`, `quote_updated_at`. Each is set by its own writer.

Design note from the model's docstring: this table is not an EAV shape (one row per ratio). It exists so the whole universe can be filtered and sorted in one indexed query.

**`company_master`** (read here through `CompanyMasterORM`). Supplies `symbol`, `name` and `is_sme`. The universe is `company_master`, and the board filter joins on `is_sme`. Its own indexes were not checked.

**`stock_sip_metrics`** (read by `stock_sip_service.py`, not opened). Columns used by the API are listed in `screener.py:205-226`.

No migration for `screener_metrics` was opened for this page. Mark the index list as "from the model" only.

## 8. External dependencies and channels

**What leaves the system.** This is the complete list from the code.

| Channel | What is sent | Who sends it | Personal data |
| --- | --- | --- | --- |
| Yahoo Finance (via `yahoo-finance2`) | NSE symbols as tickers: `SYMBOL.NS` for main board, `SYMBOL-SM.NS` or `-ST.NS` for SME. Chunks of 100 per call. Nothing about users. | Next server, cron route, daily Mon to Fri | none |
| Screener.in | GET requests for ~2,570 company pages, at 2 requests per second. Nothing about users. | GitHub Actions job running `refresh_screener_universe.py` (not the user's request path). Daily 20:30 UTC, stalest 400 by default; full backfill on manual dispatch. | none |
| AI provider (user's own key: Gemini, Anthropic or OpenRouter, per AGENTS.md) | Mitra's chat turns and tool results. Tool results are compact public rows (symbol, name, sector, ratios, price, count), the applied filters and a coverage note. `screenForModel` takes no user input and does not add a user id. Whatever the chat transport sends is outside this page. | Mitra chat route | The user's own chat text and filter wording reach the provider. The chat transport and provider retention were not checked. |
| Browser | Nothing beyond the page's own API calls. No analytics or third-party script was found in the screener files. | client | none |

**Internal channels.** Next to fundamentals-api over HTTP (`FUNDAMENTALS_API_URL`). `getJson` and `runScreenerPage` send no auth header for reads, so the read endpoints depend on the service not being publicly reachable, or on it being public by design. Not verified (section 12).

**Data sources and their rules.** Yahoo's terms and Screener.in's terms were not read for this page. See `docs/data-sources.md` for the project's own record.

## 9. Configuration

Variable names only. Values are not shown.

| Name | Where read | Purpose |
| --- | --- | --- |
| `FUNDAMENTALS_API_URL` | `screener.ts:9`, `stockSip.ts:14`, `fundamentalsApi.ts:12`, cron `route.ts:38`, `refresh_screener_universe.py:94` | Base URL of fundamentals-api. The Next code falls back to `http://localhost:8420` silently when unset (section 12). |
| `SCREENER_INGEST_TOKEN` | cron `route.ts:31`; fundamentals `config.py:81` (`screener_ingest_token`); refresh script `:95`; workflow secret | Bearer for `/screener/ingest`, `/screener/quotes`, `/screener/stale`, `/screener/sip/ingest`. |
| `CRON_SECRET` | cron `route.ts:20` | Bearer for the Next cron route. Required in production (503 otherwise). |
| `REFRESH_SCREENER_QUOTES_URL` (GitHub repo variable) | `refresh-screener-quotes.yml:37` | Overrides the cron target URL. Default is the production site. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `rateLimit.ts:21-22` | Hosted rate-limit store. Not screener-specific. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `deployment-mode.ts` (not read here) | Hosted or self-host. |
| `FUNDAMENTALS_API_URL` (workflow variable for the scrape) | `refresh-screener.yml` | Scrape job target. Required: there is no default host, and the job fails with an error naming the variable when it is unset (#769, closes #767). |

No other screener-specific variables were found. The Screener.in scraper's own settings were not read.

## 10. Hosted vs self-host behaviour

- **Hosted.** `proxy.ts` applies the default rate-limit tier to every `/api/*` route, including the screener routes (`proxy.ts:33-42`, `:52-70`). `/screener` is a protected app page, so signed-out visitors are sent to sign-in (`proxy.ts:13`). The screener API routes themselves are public and do not require a user. The page itself is behind the app layout.
- **Self-host.** No proxy rate limit, and no sign-in. The same routes work. The fundamentals-api and its database must be running for any data to appear.
- **Cron.** The cron route checks `CRON_SECRET` the same way in both modes. In production it returns 503 when the secret is unset.
- **Board default.** Same in both modes.

## 11. Security and privacy

- **Public read API.** `/api/screener`, `/api/screener/export`, `/api/screener/facets` and `/api/screener/sip` need no login. The data is public market data, so no user content is exposed. Their rate limit in hosted mode is the default tier: 120 per minute for a signed-in user, 30 per minute per IP for an anonymous caller (`rateLimit.ts:41`).
- **Input validation.** Every query goes through `parseScreenerParams` or `parseStockSipParams`, and the fundamentals-api routes use FastAPI `Query` patterns and bounds (`screener.py:76`, `:87`, `:121`, `:123`, `:124`). `sort_by` is checked against an allow-list before it reaches SQL (`screener_service.py:202`). The LIKE pattern for `q` is escaped (`_escape_like`, line 243).
- **SQL.** Parameterised through SQLAlchemy. No string interpolation was found.
- **CSV injection.** Guarded (section 5).
- **Write endpoints.** Four fundamentals-api routes write or queue work and are bearer-protected by one shared token. Comparison is done by `require_bearer` (`app/security.py`), not read here.
- **Cron.** `bearerMatches` (`lib/security/secrets`) compares the header with the secret.
- **No secrets in the page.** The page HTML contains rows and facets only.
- **Logging.** Cron success and failure are written to the event log (`logEvent`, `route.ts:44`, `:48`). The error message is returned to the caller on failure (`route.ts:49`), which can include the backend HTTP status but no token.

## 12. Failure modes and degradation

Problems found in the code, with their location. Items 1, 2 and 5 were fixed by the #683 review (the text says what changed); the rest are open and tracked in section 15. None were reproduced against live data.

1. **Backend outage vs no matches (fixed in #683 for results).** `runScreenerPage` now marks an empty page `unavailable` when the data service errors or does not answer. `/api/screener` and the export answer 502 `{error: 'data_unavailable'}` (a later failed export page fails the whole export), the page opens with an error banner, and `screenForModel` returns `unavailable: true` with a hint not to loosen filters. A real empty result is still 200 and `[]`. `runStockSipPage` marks its pages the same way (#888): `/api/screener/sip` answers 503 without caching, and the Stock SIP tab says the data is not available, with a "Try again" button, instead of "no match". A real empty result says no stocks match; only a local install with no sector, tier, price cap or search set also names `scripts/refresh_stock_sips.py` (#912, `sipEmptyState.ts`). `getScreenerFacets` marks its empty lists `unavailable` (#913): the facets route answers 502, and the sector and industry dropdowns say the list could not load.
2. **Yahoo failures (partly fixed in #683).** `fetchYahooQuoteChunk` and `fetchYahooTickerQuotes` still return `[]` on any error (`yahooQuote.ts:118-124`, `:129-135`). `refreshScreenerQuotes` now throws when a non-empty universe yields no usable quote, so a full outage fails the cron (500, error event, red job). A partial outage (some chunks failing) stores the quotes it got and then fails the cron when under 80% of the main board was quoted (`LowQuoteCoverageError`, #684); SME shares are not counted.
3. **Silent localhost fallback.** Four modules use `process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420'` (`screener.ts:9`, `stockSip.ts:14`, `fundamentalsApi.ts:12`, cron `route.ts:8`, `:38`). A hosted deployment without the variable reads from localhost, gets an error, and shows empty data with no warning.
4. **Mitra's `limit` and `offset` (fixed).** `run_screener` passes both on, capped at 20 rows; `open_screener` offers neither. `get_screener_options` takes `board` (#686).
5. **Mitra's coverage note board (fixed in #683).** `screenForModel` now asks for the stats of the screen's own board (main board when none is given).
6. **Facets race (fixed in #686).** The dropdown lists follow the chosen board and sector (`useScreenerFacets`), and a newer choice aborts the request before it; a newer screen aborts the older results request.
7. **Export truncation.** Exports stop at 5,000 rows (`export/route.ts:9`, `:24`). A cut file carries the response header `X-Truncated: true` (#686); the CSV text itself has no marker.
8. **Export fan-out.** One export request makes up to 10 backend calls (`export/route.ts:24-28`). An anonymous caller at 30 per minute can cause up to 300 backend calls per minute per IP. The Next fetch cache (300 s) absorbs repeats. Not measured.
9. **Ingest (fixed in #685).** Rows are validated and upserted in a few multi-row statements; see section 5.
10. **Dead helper (fixed in #685).** `runScreener` was removed.
11. **Cron accepts GET.** The cron route runs a full write job on `GET` as well as `POST` (`route.ts:53-59`). The bearer check still applies. Method choice is a design point (ADR 0033) and was not checked against that ADR.
12. **Unknown-field handling in the scrape script.** `refresh_screener_universe.py:136` reads `company["name"]` with no default. If the master lacks `name` for one symbol, the whole run stops. Not verified against the master's shape.
13. **Open questions.** (a) Whether fundamentals-api is reachable from the public internet, which decides whether the read routes are exposed. (b) Whether the default `fetch_status` for quote-only rows is always set (the model default is `ok`; `ingest_quotes` writes `quote_only`). (c) Index coverage for the combined board, status and range filters. (d) Yahoo's current rate limit for 100-symbol quote calls, which is not stated in code.

## 13. Testing

Tests exist but were not run for this page, per the brief. Files found:

- `src/lib/screener/`: `bulkQuotes.test.ts`, `csv.test.ts`, `defaults.test.ts`, `draft.test.ts`, `mitra.test.ts`, `params.test.ts`, `sipSchema.test.ts`, `view.test.ts`.
- `src/app/(app)/screener/pageMath.test.ts`.
- `src/app/api/screener/sip/route.test.ts`, `src/components/screener/sipOutage.test.ts` (tab and dashboard card during an outage, #888).
- `src/lib/dashboard/screener.test.ts`.
- Related: `src/lib/ai/platformApi.test.ts` (checks `/api/screener` is in the Mitra catalog and `/api/screener/export` is not), `src/lib/mcp/tools.test.ts`, `src/lib/ai/chatTools.test.ts`.
- fundamentals-api: `test_screener.py`, `test_screener_ingest_rows.py`, `test_screener_contract.py`, `test_refresh_screener_script.py`, and `test_screener_db.py` (real SQL; skipped unless `SCREENER_TEST_DATABASE_URL` points at a throwaway, migrated Postgres, so CI does not run it).
- End-to-end: `e2e/screener.spec.ts` against the stub data service `e2e/fundamentals-stub.mjs`.

Gaps visible from the code: no test covers the Yahoo-failure path that returns success with zero quotes (problem 2).

## 14. Related ADRs and archive

- [0025](../decisions/0025-screener-bulk-ingestion-and-shared-filter-schema.md): bulk ingestion, the shared filter schema, the decision to keep filters fixed-field.
- [0033](../decisions/0033-screener-hybrid-refresh-and-ranked-search.md): the Yahoo quote job plus the stalest-first scrape, and ranked search.
- [0034](../decisions/0034-mitra-screener-assistant.md): Mitra's `run_screener` and `open_screener` tools.
- [0045](../decisions/0045-screener-live-filters-and-mobile-cards.md): live filters, sticky table, mobile cards.
- [0066](../decisions/0066-sme-stocks.md): SME board, the 25% SME share of a stale run, the per-series Yahoo ticker.
- [0088](../decisions/0088-stock-sip-simulator-and-metrics.md): the precomputed Stock SIP table and its disclaimer.
- Archive: `docs/archive/` has no screener-specific build note. The fundamentals data-service archive (`docs/archive/fundamentals-data-service.md`) and the session log archive (`docs/archive/session-log/2026-09.md`) mention the screener. These were not read in full.

## 15. Review log

Reviewed on 2026-12-24 under issue #683 by five read-only agents (code, security, design, senior developer,
performance). Every finding was checked against the code before a decision. **Fix now** = fixed in this PR;
**Issue** = filed for later; **Reject** = not a defect.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Backend outage looks like "no matches": page, `/api/screener`, export (header-only CSV) and Mitra | code, senior dev, doc | High | Fix now | `unavailable` flag; 502 in both routes; error banner; Mitra hint |
| 2 | A stored P/E, P/B or yield is never cleared when the quote has none (loss-maker keeps old P/E; contradicts ADR 0033) | code, senior dev | High | Fix now, refined in #769 | `ingest_quotes` writes NULL for the three fields when the quote carries at least one valuation figure, for a main-board company only; a price-only quote clears nothing (#766, closes it) |
| 3 | Quote cron succeeds with `quoted: 0` when Yahoo is blocked | senior dev, doc | High | Fix now (total outage); ratio gate in #684. Yahoo calls now time out and are batched in #776 | `refreshScreenerQuotes` throws |
| 4 | Results table not keyboard-scrollable, no caption or name | design | High | Fix now | focusable region, hidden caption with sort |
| 5 | Prev button's name differs from its visible text | design | Medium | Fix now | "Previous" |
| 6 | Whitespace-only range bound in a URL becomes 0 | code | Low | Fix now | `params.ts` trims |
| 7 | Mitra coverage note uses the main board's stats for any board | code, doc | Medium | Fix now | `screenForModel` passes the board |
| 8 | SME market cap, P/E, P/B never refresh after the first scrape (coalesce rule, ADR 0066) | senior dev | High | **Fixed** in #769 (for SME only the price is quote-owned, so the scrape overwrites the valuations; ADR 0066 and 0033 amended). The other #684 items stay open | #769, #684 |
| 9 | Company master never refreshed after first load; delisted rows stay listed | senior dev | High | Issue | #684 |
| 10 | Always-failing symbols hog the stalest-first queue; main-board quotes skip the freshness check; "Prices as of" is a MAX | senior dev, code | Medium | Issue | #684 |
| 11 | Ingest rows unvalidated; one bad value aborts the nightly run; row-by-row upserts; TS/Python schema drift; test gaps | senior dev, code, security, perf | Medium | Issue | #685 |
| 12 | Page speed, Cache-Control, export fan-out and limits, abort and facets race, Mitra `limit`/`offset`, sort indicator, offset past the end, open fundamentals-api reads | perf, security, code, doc | Medium / Low | Issue | #686 |
| 13 | Live region, focus, loading and error states, targets, tokens, minus sign, preset names, tab semantics, provenance line | design | High / Medium | Issue | #687 |
| 14 | SQL injection, CSV formula injection, write-endpoint auth, PAT policy, Mitra output handling | security | n/a | Reject: checked and sound, no change | `screener_service.py`, `csv.ts`, `mitra.ts` |
| 15 | Cron route open when `CRON_SECRET` is unset outside production | security | Low | Issue (already tracked) | #666 |

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` and `pytest tests/test_screener.py`;
not run locally: `npm run build` (CI) and the Python tests against a real database (the new `ingest_quotes` test
compiles the statement, it does not execute it).

**Production checks for the maintainer after deploy:** (1) `/screener` still lists companies; (2) with
`FUNDAMENTALS_API_URL` pointed at a dead host in a preview, `/api/screener` answers 502 and the page shows the error;
(3) after the next quote cron run, a loss-making company's P/E is empty; (4) the cron run reports `quoted` above 0.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#766 and #769 (closes #766, #767; part of #684 and #690):** price-only quotes no longer clear SME valuations; SME market cap, P/E and P/B refresh with each scrape; the refresh workflows no longer fall back to a paused host and fail when `FUNDAMENTALS_API_URL` is unset.
- **#776 (part of #680, #710, #716):** the bulk quote job (`src/lib/screener/bulkQuotes.ts`) has a 60-second budget (`BULK_JOB_TIMEOUT_MS`), the screener's data-service reads have a 15-second budget, and the Yahoo calls behind them have a 10-second per-request limit and a batch deadline (`src/lib/net/timeouts.ts`). A timeout takes the same empty-state path as an unreachable service.
- **Still open:** the localhost fallback in the Next code (`FUNDAMENTALS_API_URL ?? 'http://localhost:8420'`, section 12, item 3), the partial-outage ratio gate and the other items in #684, #685 and #686.

**Update, 2026-12-26 (#687, completed):** renamed `"Quality compounders"` → `"High ROE & low debt"` and `"Value picks"` → `"Low P/E & P/B"` to remove advice-sounding wording, added a visible `"Prices as of ..."` line under the heading, replaced `"scraped in rotation, stalest first"` with `"refreshed regularly in batches"`, changed the empty-state heading to `<h2>`, set `role="status"` on the result count, and bumped all 16 sub-`12px` labels across Screener CSS modules (`9.5–11.5px`) to `12px`.

**Update, 2026-12-27 (#686, partial):** added `Cache-Control: public, s-maxage=300, stale-while-revalidate=600` to `GET /api/screener` and `GET /api/screener/facets` (asserted in `screenerRoutes.test.ts`), and parallelized `getScreenerFacets` with `getScreenerStats('all')` (and board-specific `getScreenerStats(board)` with `runScreenerPage`) in `src/app/(app)/screener/page.tsx`. Remaining `#686` items (lazy SIP view, `COUNT(*) OVER()`, export limit/truncation marker, client `AbortController`, Mitra `limit`/`offset`) stay open.

**Update, 2026-12-29 (#685):** ingest validation and batching, refused filters, Zod-checked replies, a shared TypeScript/Python contract fixture, throwaway-Postgres tests, a Playwright path for `/screener`, removal of `runScreener`, and workflow inputs passed through the environment. Both the data service and the app need a deploy; the service accepts the current app and refresh script as they are.

**Update, 2026-12-30 (#888):** a data-service outage on Stock SIP is now a 503 (not cached) and shows as unavailable on the tab and the dashboard card. Not checked in a browser or in production; needs an app deploy.

**Update, 2026-12-30 (#912):** the Stock SIP tab no longer tells hosted users to run the refresh script when nothing matches. Unit and server-render tests only; not checked in a browser.

**Update, 2026-12-31 (#684, partial):** main-board quotes pass the same 7-day freshness check as SME ones, the quote cron fails below 80% main-board coverage and expires the `screener` cache, and the page shows coverage, the oldest fundamentals date, a stale-prices warning and per-row dates. The new stats fields need a data-service deploy; the app works without them. Not checked against production: how much of the main board Yahoo quotes on a normal day. Still open: a scheduled company-list refresh with pruning (it deletes rows, so it needs the maintainer's decision) and retry backoff for failing symbols (needs a migration).

**Update, 2026-12-31 (#686, partial):** the SIP tab's code and rows load only when shown; one query returns a page and its total; a cut export says so in `X-Truncated`; superseded requests are aborted; the dropdowns follow the board; the default sort is shown; a page past the end falls back to the last one; `get_screener_options` takes `board`. Not checked in a browser. Still open, for the maintainer: a stricter export rate tier and a single backend call per export (both change what one request can ask of the data service), and authentication on the data service's read routes (confirm the Upstash limit is set in production).
