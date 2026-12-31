# Mutual funds

## 1. Summary and status

Mutual funds give a public screener and detail pages for Indian open-ended schemes (Direct and Regular plans, Growth and IDCW options) from AMFI's NAV file. The list at `/funds` filters and sorts the whole active universe on the server. `/funds/[code]` shows one scheme with NAV history, returns, risk ratios, cost, peers and an optional Fund X-Ray. `/funds/compare` sets two or three schemes side by side. A SIP simulator and a growth race are client-side views on the same NAV history. Funds can also be put on the conviction board, where a fund entry creates a NAV-threshold alert.

Every number comes from Postgres. Nothing is fetched live on a read. A background job (GitHub Actions, daily) pulls AMFI's scheme master and latest NAVs, the expense ratios from a community tracker, and, on demand, full NAV history from mfapi.in. The service then computes returns and risk ratios from the stored NAVs. Null means "not enough history" or "not disclosed", never zero.

The Next.js app reads only from `services/fundamentals-api` over HTTP. Fund tables are `mf_schemes`, `mf_nav`, `mf_metrics` and `mf_factsheet`.

| Item | Value |
| --- | --- |
| Owner area | Funds: `src/app/(app)/funds`, `src/app/api/funds`, `src/app/api/insights/fund-xray`, `src/lib/funds`, `src/components/funds`, `services/fundamentals-api/app/api/routes/funds.py`, `services/fundamentals-api/app/services/mf_*.py`, `services/fundamentals-api/app/ingestion/mf_*.py`, `services/fundamentals-api/scripts/refresh_funds.py`, `.github/workflows/refresh-funds.yml` |
| ADRs | [0067](../decisions/0067-mutual-funds-data-sourcing.md) (data sourcing and architecture), [0095](../decisions/0095-funds-on-the-conviction-board.md) (funds on the conviction board), [0108](../decisions/0108-fund-portfolio-holdings-sources.md) (portfolio holdings sources; holdings are not ingested) |
| Issue | [#689](https://github.com/AnkushGitRepo/marketmitra/issues/689) |
| Last reviewed | 2026-12-24, read from code. No database, network, test or environment calls were made for this page. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Screener list, filters, lenses, sort, paging | Built. Server-side filter and sort over the whole active universe. |
| Fund detail page (NAV chart, metrics strip, peers) | Built. Server-rendered. |
| Fund X-Ray (sector overlap, role, cost and downside) | Built. Findings are computed; the Mitra write-up is optional and uses the user's own AI key. |
| Compare (2 or 3 funds, winners per row, growth race, portfolio fit) | Built. |
| SIP simulator | Built. Client-side on the NAV history. |
| CSV export (up to 10,000 rows) | Built. |
| Conviction board fund entry | Built (ADR 0095). Creates a `nav_threshold` alert. |
| Funds in the what-if sandbox or the portfolio | Not built. The what-if route and the portfolio code have no fund path (grep for `fund` and `scheme` found none in the what-if route). The cash page "Cash & Liquid Funds" is about cash holdings, not mutual funds. |
| Portfolio holdings of each fund (stock-level X-Ray) | Not built. ADR 0108 is the research record; the pilot is not ingested (`docs/data-sources.md` "Mutual fund portfolio holdings"). The X-Ray says so on the card ("Sector level only"). |
| Mitra tools for funds | Not built. No fund route is called from `src/lib/ai`. The X-Ray write-up is the only AI use. |
| Daily refresh (AMFI, TER) | Built. `.github/workflows/refresh-funds.yml`, 19:00 UTC. |
| NAV history backfill | Built, resumable. Manual (`backfill`, `seed`). |

## 2. Goals and non-goals

Goals (as implemented):

- Read paths never call an outside source. Every figure on a page is a row written earlier by the refresh job (`mf_query.py` header: "Pure Postgres reads — nothing is fetched live").
- One metric definition for the whole universe, so no fund is judged differently from another (`mf_metrics.py` header: "every fund is judged the same way", fixed 6.5% risk-free rate).
- A missing figure is not shown as zero. A null in the API becomes a dash, or is left out of the metrics strip (section 5).
- A peer comparison is fair: thematic and sectoral funds are compared within their theme, not across unrelated themes (`mf_peer_group.py`).
- Writes come only from the token-guarded ingest routes, and each write is validated before it reaches the database.

Non-goals (as implemented today):

- No investment advice. The X-Ray findings are described as "descriptive, never advice: no buy/avoid verdicts" (`xray.ts:3`).
- No stock-level look-through. Fund holdings are not loaded (`XRAY_SCOPE_NOTE`, `xray.ts:22`).
- No transactions, no SIP execution, no per-user fund data. The API has no per-user rows.
- No intraday NAVs. NAV is once a day (AMFI's file).
- Not a live price feed. The newest NAV can be a day old or more.

## 3. User flows

**Browse the list (`/funds`).** `FundsPageClient.tsx` starts from the default view: Direct plan, Growth option, thematic funds excluded, sorted by Sharpe 3Y (`defaultView.ts:10`, `defaultView.ts:12`). A filter change waits 300 ms (`FundsPageClient.tsx:45`), then calls `/api/funds?...` (`:101`). A `requestId` drops stale responses (`:63-64`, `:102`, `:105`). Lenses (`lenses.ts`) are named presets over the same filters (four lenses: `core`, `quality`, `steady`, `tax`). Each lens is a shareable URL, lit again when the link is opened (lenses are compared as what the data service is asked, #691), and "Clear all" returns to the default view (`defaultView.ts:14-15`).

**Open a fund (`/funds/[code]`).** `page.tsx` loads in parallel: the fund, its 1-year NAV, its peers, and, for a signed-in user, the holdings (4-second timeout, `xrayServer.ts`), whether an AI key exists, and any cached write-up. The metrics strip and the peers list follow. A fund with `is_active = false` gets a note that it has not reported a recent NAV. If the fund cannot be read, the page says its data did not load and offers Try again (re-checking twice by itself); "not found" is shown only when the data service says there is no such scheme (#1059).

**Use the X-Ray (signed in).** `buildXray` runs on the server and returns three findings: role (volatility and category), overlap (sector weight against the holdings), and cost and downside (expense ratio and worst fall against the peer median). The card is shown beside the chart. "Write this up" posts `{ code, force }` to `/api/insights/fund-xray` (`FundXRay.tsx:37`). The server rebuilds the findings itself (the client cannot send findings). The write-up is only shown while its stored hash matches the current findings (`xrayCache.ts`, `currentWriteUp`).

**Compare (`/funds/compare?codes=A,B[,C]`).** Two or three distinct codes. The page loads each fund and shows the growth race (`GrowthRace.tsx`, NAV `range=max` per fund) and a table. If any fund cannot be read, the page says the data did not load; "no mutual fund with scheme code" is shown only when the data service says so. The fund detail API, the compare API and the X-Ray follow the same rule with a 503 (#1059). A fund can be added with a search box that calls the public `/api/funds` with `q` (`CompareAdd.tsx:69`). The dock (`CompareDock`) keeps the selection across pages (`funds/layout.tsx`).

**Simulate a SIP.** On the detail page, `SipSimulator.tsx` fetches the full NAV history (`range=max`, `:37`) and runs `simulateSip` locally. Amounts: 5,000, 10,000, 25,000, or a custom whole amount from ₹500 to ₹10,00,000 (`sip.ts:7-12`). Tenures: 1, 3 or 5 years.

**Export.** The "export" link goes to `/api/funds/export?<current filters>` (`FundsPageClient.tsx:207`). Up to 10,000 rows.

**Add to the conviction board.** `ConvictionButton kind="fund"` on the detail page. A fund entry is keyed by its scheme code. Its target creates a `nav_threshold` alert with `schemeCode`, `fundName`, `direction` and `threshold` (`src/lib/conviction/store.ts:116-126`, ADR 0095). If the data service does not answer, adding a new fund answers 502 rather than "not found"; a fund already on the board can still be edited (#1054).

## 4. Architecture

Component view. Solid boxes are code paths. External sources are their own nodes.

```mermaid
flowchart LR
  Browser["Browser"]
  Gha["GitHub Actions: refresh-funds.yml (daily 19:00 UTC)"]

  subgraph Next["Next.js app"]
    ListPage["(app)/funds FundsPageClient"]
    DetailPage["(app)/funds/[code] page.tsx (server)"]
    ComparePage["(app)/funds/compare page.tsx (server)"]
    Comps["components/funds: SipSimulator, GrowthRace, FundXRay, CompareAdd"]
    ApiFunds["api/funds: list, export, facets, [code], nav, peers, compare, [code]/xray"]
    ApiXray["api/insights/fund-xray (POST, BYO AI key)"]
    Lib["lib/funds: api.ts (getJson), params, xray, xrayServer, sip, metrics, lenses"]
    Dash["lib/dashboard/fundamentalsApi.ts getJson"]
    Holdings["lib/dashboard/enrichedHoldings (signed-in user)"]
  end

  subgraph FA["services/fundamentals-api (FastAPI)"]
    Routes["routes/funds.py: read routes, token-guarded ingest routes"]
    Query["services/mf_query.py (list, detail, nav, peers, facets)"]
    Metrics["services/mf_metrics.py (returns, risk, SIP XIRR)"]
    Peer["services/mf_peer_group.py (theme groups)"]
    Ingest["services/mf_ingest.py (upserts, metrics, TER match)"]
    Amfi["ingestion/mf_amfi.py"]
    Mfapi["ingestion/mf_mfapi.py"]
    Ter["ingestion/mf_ter.py"]
    Seed["ingestion/mf_seed.py (drain loop)"]
    Script["scripts/refresh_funds.py"]
  end

  Pg[("Postgres: mf_schemes, mf_nav, mf_metrics, mf_factsheet")]
  AmfiSrc["AMFI NAVAll.txt"]
  MfapiSrc["mfapi.in (per scheme)"]
  TerSrc["GitHub: TER tracker CSV and commits API"]
  AI["AI provider (user's own key)"]

  Browser --> ListPage
  Browser --> DetailPage
  Browser --> ComparePage
  DetailPage --> Comps
  ListPage -->|"GET /api/funds, export"| ApiFunds
  Comps -->|"nav, peers, search"| ApiFunds
  Comps -->|"POST fund-xray"| ApiXray
  ApiFunds --> Lib
  ApiXray --> Lib
  DetailPage --> Lib
  ComparePage --> Lib
  Lib --> Dash
  Lib --> Holdings
  Dash -->|"HTTP GET /funds..., no auth header"| Routes
  Routes --> Query
  Query --> Peer
  Query --> Pg
  Gha -->|"POST /funds/ingest/*, bearer"| Routes
  Gha --> Script
  Script --> Amfi
  Script --> Mfapi
  Script --> Ter
  Script --> Seed
  Amfi --> AmfiSrc
  Mfapi --> MfapiSrc
  Ter --> TerSrc
  Routes --> Ingest
  Ingest --> Metrics
  Ingest --> Peer
  Ingest --> Pg
  ApiXray -->|"findings text, user's key"| AI
```

Main-request sequence: a filter change in the list.

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant C as FundsPageClient
  participant R as api/funds route
  participant P as lib/funds params
  participant A as lib/funds api.ts
  participant F as fundamentals-api /funds
  participant DB as Postgres

  U->>C: change a filter
  C->>C: 300 ms debounce, requestId
  C->>R: GET /api/funds?filters
  R->>P: parseFundParams (400 on bad input)
  R->>A: listFunds (revalidate 300 s)
  A->>F: GET /funds?query (no auth header)
  F->>DB: count, then page (active schemes, joins metrics and factsheet, nulls last)
  DB-->>F: rows and total
  F-->>A: { total, limit, offset, items }
  A-->>R: page, or null (503 data_unavailable)
  R-->>C: JSON page
  C->>C: drop stale responses, update URL
```

State diagram: lifecycle of one scheme across refreshes. The states are derived from `mf_ingest.py` and `models.py`.

```mermaid
stateDiagram-v2
  [*] --> Listed: scheme in AMFI NAVAll (ingest_schemes)
  Listed --> Active: latest NAV within 10 days of the newest NAV in the file
  Active --> Dormant: latest NAV older than 10 days, or no NAV (deactivated in the same run)
  Dormant --> Active: a later AMFI file shows a recent NAV
  Active --> HistoryPending: history_checked_at is NULL (backfill queue)
  HistoryPending --> HistoryFetched: mfapi history posted (history_checked_at set)
  HistoryPending --> HistoryPending: mfapi fetch failed, retried next run
  HistoryFetched --> MetricsStored: recompute_metrics writes mf_metrics
  MetricsStored --> MetricsStored: each daily run recomputes metrics
  MetricsStored --> Dormant: scheme leaves the file
  Dormant --> [*]: never removed; detail page still works by direct link
```

## 5. Domain rules

**Plans and options.** One scheme code per plan and option. The list defaults to Direct and Growth (`funds.py:111-112`). Plan values are `direct` or `regular`. Option values are `growth`, `idcw` or `other`. The derived fields are set in `mf_amfi.py` (`_plan`, `_option`, `normalise_category`).

**Active schemes.** `is_active` is true when the latest NAV is present, not "N.A.", and within `ACTIVE_WINDOW_DAYS` = 10 of the newest NAV date in the file (`mf_ingest.py:27`, `:65-70`). Schemes whose date is older, or missing, are set inactive in the same run, unless that sweep would retire more than 20% of 100 or more active schemes, in which case it is skipped and reported as `sweep_refused` (#689). A NAV or date missing from an incoming row ("N.A.") keeps the stored value instead of overwriting it, and a NAV date later than tomorrow is refused at the route. Before that, the parsers drop a figure the service would refuse (a later date, a NAV that is not finite or above 10^10), together with its date, so one bad line does not get a whole batch refused (#691). Lists and facets read only active schemes. The detail route also serves inactive schemes by direct link (`mf_query.py` `get_fund`).

**Returns.** `period_return` (`mf_metrics.py:62-76`). The start is the same day-of-month, `n` months earlier, clamped to the month's end. The NAV is the last one on or before that day.
- Under 12 months: absolute return, `(end / start - 1) × 100`.
- 12 months and over: annualised, `((end / start)^(12 / months) - 1) × 100`.
- Null when the series starts after the window start (the fund is younger than the window).

Windows: 1M, 3M, 6M, 1Y, 3Y, 5Y and 10Y (`RETURN_PERIODS_MONTHS`, `:21-24`).

**Unit changes.** A one-day move beyond ±40% (`UNIT_CHANGE_THRESHOLD`), or a NAV ratio within 3% of 2/3 (a 3:2 split, `_is_unit_change`), is treated as a split or consolidation, not a return. The series is rebuilt from the cleaned daily returns and scaled to the real last NAV (`adjust_for_unit_changes`, `:40-54`). All metrics use the adjusted series.

**Risk (3-year window).** Daily returns over the last three years (`RISK_WINDOW_YEARS = 3`, `:28`). At least 200 daily returns are required (`MIN_RISK_POINTS`, `:29`), or all three risk figures are null.
- Periods per year: `count / span_years`. The annualisation comes from the data, not a fixed 252.
- Volatility (`std_dev_3y`, percent): sample standard deviation × √periods.
- Sharpe: `(ann_return − 6.5%) / volatility`. The annual return is `(1 + mean daily)^periods − 1`. Null if volatility is below 0.0001 (`MIN_VOLATILITY`).
- Sortino: same numerator, divided by the downside deviation `√(mean(min(0, r − rf_daily)²) × periods)`. Null when either is flat.
- Worst fall (`max_drawdown_3y`, percent, negative): the minimum of `nav / running_peak − 1` over the window.
- Calmar (client only, `metrics.ts:32-35`): 3Y CAGR ÷ |worst fall|, null unless there is a fall. It appears in the extra line only when there is a Calmar value and no Sortino figure (`metrics.ts:73`).

**SIP XIRR (server).** `sip_xirr` (`mf_metrics.py:123-155`). Monthly ₹10,000 dated back from the latest NAV, each priced at the NAV on or before that date. The final value is units × latest NAV. The rate is found by bisection between −99% and +1000%, 100 iterations. Stored for 3 and 5 years.

**SIP simulator (client).** `simulateSip` in `sip.ts:126` follows the same convention. It is computed in the browser on the full NAV history. It is not the stored figure.

**Sanity bound.** Any metric at or above 100,000 in absolute value, or not finite, is stored as null (`_sane`, `mf_metrics.py:118-120`). The column is `Numeric(10,4)`.

**Peer groups.** `peer_group` (`mf_peer_group.py:51-60`). A non-thematic sub-category is its own group. SEBI's sectoral and thematic sub-categories (any spelling starting with "thematic" or "sectoral") are split by theme, read from the fund name in a fixed order of regular expressions (`_THEMES`, `:21-43`). A name that matches none falls into "Other thematic".

**Peers.** `get_peers` (`mf_query.py:223-245`). The same family of sub-categories, the same plan and option. Each sub-category is read up to 200 funds, best 3-year return first, and then narrowed to the same peer group. The list is sorted by 3-year return (nulls last) and capped at 8 by default. A fund with no sub-category has no peers.

**Medians for the X-Ray.** The peers list is the top eight of the group by 3-year return (`get_peers`), so the figure is the median of the best-performing peers, and the finding text says so (#689; a group median is #690). At least three peers with a figure are needed, otherwise the median is null (`MIN_PEERS_FOR_MEDIAN`, `xray.ts:14`, `:92-96`). "Dearer" or "more volatile" means more than 1.2× the median (`WORSE_THAN_MEDIAN_RATIO`, `:16`). "Clearly cheaper" means below 0.9× (`CLEARLY_CHEAPER_RATIO`, `:18`). A sector is flagged heavy at 30% of priced holdings (`SECTOR_WATCH_PCT`, `:12`, `:173`).

**Sector matching.** A holding's stored sector may be a Yahoo sector, an NSE sector or an NSE broad industry ("Banks", "IT - Software"), so each theme sector also matches the names listed for it in `lib/funds/sectorNames.ts` (#954). The finding names only the theme's sectors.

**Expense ratio.** Taken from the factsheet. It comes from the community TER tracker (`mf_ingest.ingest_ter`). Matching is by normalised base name. A name shared by two fund houses is ambiguous and nothing is filled. An ETF with no direct figure uses the regular column (`mf_ter.py`, `match_ter`). Stale TER values from this source are cleared when a scheme no longer matches. A file that matches no scheme, or fills 30% fewer schemes than currently hold a ratio from this source (once at least 100 do), is refused and nothing is written (`MAX_TER_DROP_SHARE`, #691).

**Compare winners.** `bestByRow` (`compare.ts:131`, used at `compare/route.ts:29`). A tie or a missing figure never wins (stated in the route comment).

**Null and missing display.**
- API: every metric is `null` for "not enough history" or "not disclosed" (`types.ts` header).
- Formatting: `formatPercent` and the other formatters return the dash `—` for null (`format.ts:3`, `:13`).
- Metrics strip: `metrics.ts` header says a figure we do not have "is left out, never shown as a dash". The strip omits tiles, so the two rules coexist (a formatter dash inside a tile that is present, and no tile for a missing headline figure). This is a stated rule, not a guard in code.
- X-Ray: a missing figure is named in the text, for example "Expense ratio and worst fall are not stored for this fund yet." (`xray.ts:189`).

**Export.** `fundsToCsv` (`csv.ts`). Blank for null. Raw numbers, no % sign. Text is passed through `csvCell`, which is the screener's formula-injection guard (`csv.ts` imports `csvCell` from `lib/screener/csv`).

**Compare limits.** Two to three distinct codes (`MAX_COMPARE = 3`, `compare.ts:5`). `parseCompareCodes` keeps the first three valid, distinct codes. The route answers 400 for fewer than two or more than three; the page, which a shared link reaches, compares the first three and says so (#691). The route answers 404 when a code is unknown (`compare/route.ts:24`).

**Filter bounds.** Enforced by `parseFundParams` (`params.ts`) and by FastAPI (`funds.py:113-121`): returns from −100 to 1,000; expense ratio from 0 to 10; volatility up to 500; worst fall up to 100; Sharpe from −20 to 20. The sort is a whitelist of 17 keys (`FUND_SORT_KEYS`, `params.ts:6-10`, `SORT_COLUMNS`, `mf_query.py:28-35`).

## 6. API reference

Public Next.js routes, and the fundamentals-api routes they call. The openapi column says whether `public/openapi.json` lists the route. All public fund routes are read-only and need no login. The X-Ray routes need a signed-in user.

| Method and path | Auth | Responses | In openapi.json | Notes |
| --- | --- | --- | --- | --- |
| `GET /api/funds` | none (public) | 200 JSON `{total, limit, offset, items}`; 400 `{error, message}`; 503 `{error: data_unavailable}` | yes | Default limit 50, max 200 (`params.ts:16`, `:143`). Filters and sort are validated (section 5). Rate limited in hosted mode. |
| `GET /api/funds/export` | none | 200 `text/csv`, attachment, up to 10,000 rows; 400; 503 | yes | `limit` and `offset` ignored. `Cache-Control: no-store`. Sends `X-Total-Count` and, when cut, `X-Export-Truncated: true` (`export/route.ts:8`, `:44`). 503 when any page fails, so no partial file. |
| `GET /api/funds/facets` | none | 200 `{categories, sub_categories, fund_houses, nav_as_of}` | yes | Never 503: an unreachable service gives empty lists (`api.ts`, `getFundFacets`). Cached 3600 s. |
| `GET /api/funds/{code}` | none | 200 detail; 400; 404; 503 | yes | Null metrics are unavailable, not zero. 404 only when the service answers and the code is unknown (`[code]/route.ts`). Cached 900 s. |
| `GET /api/funds/{code}/nav` | none | 200 `[{date, nav}]` oldest first; 400 `invalid_range`; 503 | yes | `range` is one of `1m 6m 1y 3y 5y 10y max`, default `1y`. An empty array means no history is stored. |
| `GET /api/funds/{code}/peers` | none | 200 array of up to 8 summaries; 400; 503 | yes | No `limit` parameter on the public route. Empty when the fund has no sub-category. |
| `GET /api/funds/compare?codes=` | none | 200 `{funds, best, summary}`; 400 `invalid_codes`; 404 `not_found`; 503 | yes | Two or three codes (section 5). The summary never uses anyone's portfolio (route comment). |
| `GET /api/funds/{code}/xray` | session (401 without one) | 200 `{success, data}`; 400; 401; 404; 503 | yes | Holdings-based findings. No AI call. |
| `POST /api/insights/fund-xray` | session | 200 `{success, data, meta: {cached}}`; 400 `no_ai_key`; 404; 422; 429; 502; 503 | yes | Body `{code, force?}`. Spends the user's AI key. 12-hour cache per user and fund. Rate limit tier `ai`. |
| `GET` fundamentals-api `/funds`, `/funds/facets`, `/funds/{scheme_code}`, `/funds/{scheme_code}/nav`, `/funds/{scheme_code}/peers` | none | JSON | internal | Called only by the Next app. The service's own list is not in openapi, which is expected for an internal route. |
| `GET` `/funds/ingest/backfill-queue`, `GET` `/funds/ingest/metrics-queue`, `POST` `/funds/ingest/{schemes,nav,metrics,ter,factsheet}` | bearer `MF_INGEST_TOKEN` (503 when unset, 401 when wrong) | JSON | internal | Write and queue endpoints. Gated before the body is read (section 11). |

**Disagreements between code and `public/openapi.json`:**

1. **`limit` on `/api/funds`.** openapi says 1 to 200, default 50. The code accepts any value at least 1 and silently clamps larger values to 200 (`params.ts:143`). It never answers 400 for a value over 200. Either the schema or the code should change; the code is the one that matches the Next route's own comment.
2. **Response media types.** None of the fund routes declares a `content` block for its 200 response in openapi. So `text/csv` for the export and `application/json` for the rest are not documented. The export's `X-Total-Count` and `X-Export-Truncated` headers are not listed either (the 200 entry has no `headers`).
3. **Not checked.** The openapi description text for the 10,000-row export cap, and the `/api/funds/compare` 200 body (`funds`, `best`, `summary`), were not compared line by line for this page.

Everything else matched: the path list (all eight GET routes and the POST route are present), the 400, 401, 404, 429, 502 and 503 responses on the routes that send them, the 503 on `/api/funds` and the facets route never returning 503 (as the code does), the sort enum (identical 17 keys to `FUND_SORT_KEYS`), the `range` enum, the `plan` and `option` enums, and the filter maxima.

## 7. Data model

Source: `services/fundamentals-api/app/db/models.py`. The index list is from the models only. The migrations were not read.

**`mf_schemes`** (`models.py:425`). Primary key `scheme_code` (integer, from AMFI). Columns: `name` (300), `base_name` (300, indexed), `fund_house` (160, indexed), `scheme_type` (16), `category` (32, indexed), `sub_category` (96, indexed, nullable), `plan` (8), `option` (8), `isin_growth` (12, indexed), `isin_reinvest` (12), `latest_nav` (Numeric 18,6), `latest_nav_date` (Date), `is_active` (default true), `history_checked_at` (timestamptz; NULL means the backfill has not run for this scheme), `updated_at`.

**`mf_nav`** (`models.py:453`). Primary key `(scheme_code, nav_date)`. One NAV per scheme per day. Foreign key to `mf_schemes` with `ON DELETE CASCADE`.

**`mf_metrics`** (`models.py:465`). Primary key `scheme_code`, with `as_of` (the last NAV date used). Columns: `ret_1m`, `ret_3m`, `ret_6m`, `ret_1y` (indexed), `ret_3y` (indexed), `ret_5y` (indexed), `ret_10y`, `std_dev_3y`, `sharpe_3y`, `sortino_3y`, `max_drawdown_3y`, `sip_xirr_3y`, `sip_xirr_5y`. All Numeric(10,4), nullable. `computed_at`.

**`mf_factsheet`** (`models.py:493`). Primary key `scheme_code`. `expense_ratio` (Numeric 6,3, percent), `aum_cr` (Numeric 16,2), `exit_load`, `fund_manager`, `benchmark`, `launch_date`, `as_of`, `source` (64; the TER label is "AMFI TER via community tracker"), `updated_at`. Each row carries its source and date, as the model docstring says.

Index notes (from the model):
- The default page sort is `sharpe_3y` (`defaultView.ts:10`), and `sharpe_3y` has no index flag in the model. The sort options `expense_ratio`, `aum_cr`, `name` and `nav` sort on columns with no index flag in the model either. Not measured.
- The API's whole-universe count and page query use the joins on `scheme_code` (primary keys).

## 8. External dependencies and channels

**What leaves the system.** Complete list from the code.

| Channel | What is sent | Who sends it | Personal data |
| --- | --- | --- | --- |
| AMFI `NAVAll.txt` (`mf_amfi.py:26`) | One GET to `https://portal.amfiindia.com/spages/NAVAll.txt`. A descriptive User-Agent (`mf_amfi.py:27`). No cookie, no browser headers. Timeout 60 s, at most 20 MB, redirects not followed (`capped_fetch.py`). | GitHub Actions job (`refresh_funds.py`). | none |
| mfapi.in (`mf_mfapi.py:16`) | One GET per scheme with no user data: `https://api.mfapi.in/mf/{scheme_code}`, timeout 30 s, at most 5 MB, redirects not followed. Paced at 0.4 s per scheme (`refresh_funds.py:53`). | GitHub Actions job, `backfill` and `seed` only. | none |
| TER tracker (`mf_ter.py:28-30`) | GET of `data.csv` (at most 5 MB, redirects not followed) from the community GitHub repo, and GET of the commits API for its date. Only an Accept header on the commits call (`mf_ter.py:159`); no token. | GitHub Actions job, daily. | none |
| AI provider (user's own key) | When the user presses "Write this up": the fund's name (from AMFI), the findings text, and the user's holdings in summary. The findings are built in `xray.ts` and wrapped as untrusted text in `fundXrayPrompt.ts:11-15`. The findings state the share of priced holdings in the fund's sectors and name up to four of the user's holdings (`overlapItem`, `xray.ts:145-183`; `MAX_HOLDINGS_NAMED = 4`, `xray.ts:19`). | `api/insights/fund-xray` route, using the user's stored key. | **Yes**: the user's holding symbols and sector weights go to their AI provider. This is not "no user data". It only happens on the user's request, and the page says so ("Write this up"). |
| Browser | Requests to the app's own `/api/funds/*` and `/api/insights/fund-xray`. No third-party script was found in the fund components. | client | the user's own query text (search) and, on X-Ray, a scheme code |

**Internal channels.** Next to fundamentals-api over HTTP (`FUNDAMENTALS_API_URL`). `getJson` in `src/lib/dashboard/fundamentalsApi.ts:127-135` sends no auth header. It returns `null` on any non-2xx answer or a network error. The read routes are therefore unauthenticated at the service (open question in section 12).

**Data source terms.** From `docs/data-sources.md`.
- **AMFI NAVAll** (`docs/data-sources.md`, "AMFI NAVAll"): "AMFI publishes this file for public use; we send a descriptive User-Agent and do not spoof a browser." AMFI's terms of use are a separate page. Its general terms (cited in the holdings section of the same file) limit reuse to personal, non-commercial use and forbid storing a significant portion of the site. The NAVAll file is not the site, and the project is free and open source, but whether the terms cover storing this file was not read for this page. Marked as not verified.
- **mfapi.in**: a third-party community service with no SLA; "all history is copied into `mf_nav`, so downtime only delays a backfill" (`data-sources.md`, "mfapi.in"). No published rate limit; the job paces itself.
- **TER tracker**: MIT licence, reuse allowed with the licence notice, which is credited in `data-sources.md` and ADR 0067. Not an official AMFI feed and has no SLA. The stored `as_of` is the tracker's latest commit, so staleness is visible. When the commits lookup fails the date is sent as null (#769): an unchanged ratio keeps the date it had, and a new figure is stored with none, so the page never claims a freshness nobody checked.
- **Holdings**: not ingested. AMC terms were read for the pilot (ADR 0108, `data-sources.md` "Fund portfolio pilot"); Nippon India and Aditya Birla Sun Life are excluded there.

**Schedule and job control.** `refresh-funds.yml`: daily cron at 19:00 UTC (`:20-21`), a manual dispatch with a stage list (`:22-29`), a 45-minute timeout (`:41`), and a concurrency group that does not cancel a running job (`:31-33`). Stage inputs are checked with a regex before use (`:67-70`).

## 9. Configuration

Variable names only. Values are not shown.

| Name | Where read | Purpose |
| --- | --- | --- |
| `FUNDAMENTALS_API_URL` | `src/lib/dashboard/fundamentalsApi.ts:12`; `scripts/refresh_funds.py:59`; workflow repo variable (`refresh-funds.yml:58`) | Base URL of fundamentals-api. The Next app falls back to `http://localhost:8420` when it is unset (section 12). The workflow has no default host: it fails with an error when the variable is unset, so the ingest token is never sent to a guessed host (#769). The script refuses a URL that is not https unless the host is `localhost`, `127.0.0.1` or `::1` (#691). The script prints the target before any write (`refresh_funds.py:211`). |
| `MF_INGEST_TOKEN` | `services/fundamentals-api/app/config.py:84` (`mf_ingest_token`); `scripts/refresh_funds.py:60`; workflow secret (`refresh-funds.yml:59`) | Bearer token for `/funds/ingest/*`. The service fails closed with 503 when it is unset (`security.py:19-32`). |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `src/proxy.ts` through `isHosted` (`src/lib/deployment-mode.ts`) | Hosted or self-host behaviour (section 10). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `src/lib/rateLimit.ts` (the Next limiter); `services/fundamentals-api/app/config.py:101-104` (the service's own limiter, with the same two name pairs as aliases) | Rate-limit store. Not fund-specific. The Next names were listed by the screener page and were not re-read for this page. |
| Clerk keys (names not read) | `src/proxy.ts` (`clerkMiddleware`) | Sign-in in hosted mode. |
| User AI key (stored per user, encrypted) | `getUserAiConfig` (`src/lib/ai/userAiConfig.ts`) | Used only for the X-Ray write-up. Not an environment variable. |

No other fund-specific variables were found in the files in scope.

## 10. Hosted vs self-host behaviour

- **Hosted.** `proxy.ts` puts `/funds(.*)` behind sign-in (`proxy.ts:14`), so the pages require a session. The `/api/funds/*` routes are public at the HTTP level, but `proxy.ts` applies the default rate-limit tier to every `/api/*` route except the exempt groups (`:37-42`). The default tier is 120 per minute for a signed-in user and 30 per minute per IP for an anonymous caller (`rateLimit.ts:41`). The X-Ray routes need a session. The write-up uses the `ai` tier (15 per minute for a signed-in user, 6 for an anonymous caller, `rateLimit.ts:42`), and `/api/insights*` is exempt from the default tier (`proxy.ts:38-42`).
- **Self-host.** `proxy.ts` passes every request through, so there is no sign-in and no rate limit (the proxy comment says so). `getCurrentUserId()` returns `'local'` on a local install (ADR 0010, per AGENTS.md). The X-Ray works for that single user. fundamentals-api and its database must run for any data to appear. The ingest token must be set (locally any string) because the gate fails closed.
- **Refresh.** The daily workflow needs the `FUNDAMENTALS_API_URL` repository variable and stops with an error when it is unset (`refresh-funds.yml:58-64`, #769). A local seed needs `FUNDAMENTALS_API_URL` set to the local service, and `refresh_funds.py` prints the target so the operator can see where a run is going (`:211`).
- **Fundamentals-api rate limit.** `rate_limit_middleware` in `app/main.py` applies a per-IP limit to every route, including `/funds`, and is a no-op when the Upstash variables are unset (`main.py` comment). Its numbers were not read.

## 11. Security and privacy

- **Public reads.** The `/api/funds` routes need no login and expose only public market data. The rate limits in section 10 apply in hosted mode.
- **Input validation at the edge.** `parseFundParams` (`params.ts`) and FastAPI query bounds (`funds.py:105-125`) validate every filter. The NAV `range` is a regex pattern (`funds.py:151`). Scheme codes are checked against the int32 range (`parseSchemeCode`, `types.ts`; `funds.py:22`, `:24`).
- **SQL.** SQLAlchemy only. The `q` search escapes `%`, `_` and `\` before a parameterised `ILIKE` (`mf_query.py:84-86`). The sort is a whitelist (`SORT_COLUMNS`), so a user value never reaches SQL as a column name (`mf_query.py:139`).
- **Ingest authentication.** `require_bearer` (`security.py:19-32`) uses a constant-time comparison (`hmac.compare_digest`) and fails closed with 503 when the token is unset.
- **Ingest gate.** `funds_ingest_gate_middleware` (`main.py`) runs `ingest_gate` (`funds.py`) before the body is parsed. It checks the bearer, then the size against a 2 MiB limit: the `Content-Length` header first, then the bytes as they arrive, so a chunked upload is capped too (#691).
- **Read shapes.** `lib/funds/apiSchema.ts` checks the fields a page cannot do without; an answer of another shape counts as no answer, so pages offer a retry and routes answer 503 (#691).
- **Refresh job dependencies.** `refresh-funds.yml` installs from `services/fundamentals-api/requirements-refresh.txt` with `--require-hashes` (#691).
- **Write limits.** Per-request caps: 2,000 scheme rows, 20,000 NAV points per scheme, 200 scheme codes per metrics call, 5,000 TER rows (`funds.py:28-29`, `:214`, `:218`, `:267`).
- **Prompt injection.** Fund names and findings are fenced with `wrapUntrusted` before they reach the model (`fundXrayPrompt.ts:11-15`).
- **CSV.** Text cells pass through `csvCell`, which prefixes formula-leading values with an apostrophe (screener `csv.ts:35-40`). The fund names come from AMFI.
- **Privacy.** The public fund pages hold no user data. The X-Ray and its write-up are per user (cache keyed by user and fund, `getOrGenerate`). The X-Ray's AI request carries the holdings summary described in section 8. The fund page reads holdings only for a signed-in user (`page.tsx`).
- **Secrets.** No secret appears in a page. `MF_INGEST_TOKEN` is a repo secret in the workflow and a service variable in the service.

## 12. Failure modes and degradation

Problems found in the code, with their location. Items marked *fixed in #689* were fixed by the review (below). The rest are open and tracked in section 15. None were reproduced against live data.

1. **Silent localhost fallback in the Next app.** `src/lib/dashboard/fundamentalsApi.ts:12` uses `process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420'`. A deployment without the variable reads from localhost, gets an error, and `getJson` returns `null` (`:127-135`). The pages then show "This fund's data did not load" (`[code]/page.tsx`), and the list returns 503. The same pattern is listed for the screener in `screener.md` section 12.
2. **Limit clamp not in the contract.** `params.ts:143` clamps a `limit` above 200 to 200 without an error. openapi says 1 to 200 (section 6, item 1).
3. **Export page race.** `export/route.ts` fetches pages 6 at a time from a live list (`PAGES_AT_ONCE`, `:10`). The list has no snapshot. If the refresh job changes ranks between two page reads (for example, a NAV change reorders a 3-year sort), a fund can appear twice or be missed. Not reproduced; the file has no marker for it.
4. **Export cap.** Exports stop at 10,000 rows. The header `X-Export-Truncated: true` is set (`export/route.ts:44`), but the CSV body has no marker. The page's CSV link does not show the header to the user.
5. **Peer fan-out.** `get_peers` reads up to 200 funds for each sub-category of a thematic family (`mf_query.py:232-238`). A large family makes several full reads for one peer request. Not measured. The public `peers` route is not cached beyond its 900-second revalidate.
6. **Gate size check and chunked bodies (fixed, #691).** The gate counts the bytes and answers 413 past 2 MiB. It hands the buffered body to the handler through Starlette's `request._body` cache; `test_funds.py` covers a chunked request end to end.
7. **A refused write (fixed, #691).** `refresh_funds.py` records a refused `POST` and carries on; three in a row end that stage. Every stage is wrapped, so a failed download or stage does not stop the later ones, and the run exits 1 so the Action goes red. A scheme whose NAV post was refused stays queued.
8. **Workflow and script stage mismatch.** The workflow default stages exclude `backfill`, and `factsheet` is accepted as a stage name (`refresh-funds.yml:26`, `:68`), but the workflow passes no `--factsheet-file`, so a `factsheet` run exits with "factsheet stage needs --factsheet-file" (`refresh_funds.py:227-228`). This is a dispatch mistake, not a daily-run failure.
9. **Peer group regex.** `mf_peer_group.py:37` matches the standalone word `comma` for "Energy and resources". It looks like an abbreviation or a typo for `commodit…` (which the same pattern already covers). Not verified against real fund names, so the intent is unclear.
10. **Compare silently dropped codes (fixed, #691).** The route answers 400 for more than three; the page says only the first three are compared.
11. **TER date fell back to today (fixed, #690).** `fetch_ter_as_of` now answers `None` when the commits API fails. An unchanged ratio keeps its stored date and a new figure is stored with none.
12. **Default sort is not indexed.** See section 7. The most common list request sorts on `sharpe_3y`, which the model does not index. Not measured.
13. **Open questions.** (a) Whether fundamentals-api is reachable from the public internet, which decides whether the unauthenticated read routes are exposed. (b) Whether AMFI's terms of use cover storing NAVAll (section 8). (c) Whether the per-NAV `ON CONFLICT` upserts (`mf_ingest.py:118-122`) are fast enough for full backfills (not measured). (d) Next's caching of `GET` route handlers without a request read (`/api/funds/facets`) was not verified against the installed Next version.

## 13. Testing

Tests exist but were not run for this page, per the brief. Files found by listing:

- Next.js, `src/lib/funds/`: `chart.test.ts`, `columns.test.ts`, `compare.test.ts`, `compareFit.test.ts`, `compareSummary.test.ts`, `countUp.test.ts`, `csv.test.ts`, `defaultView.test.ts`, `draft.test.ts`, `format.test.ts`, `growthRace.test.ts`, `lenses.test.ts`, `metrics.test.ts`, `params.test.ts`, `sip.test.ts`, `sipChart.test.ts`, `types.test.ts`, `xray.test.ts`, `xrayCache.test.ts`, `xrayServer.test.ts`.
- Next.js routes: `src/app/api/funds/route.test.ts` (list, facets, NAV, peers), `src/app/api/funds/[code]/route.test.ts`, `src/app/api/funds/compare/route.test.ts`, `src/app/api/funds/export/route.test.ts`, `src/app/api/funds/[code]/xray/route.test.ts`, `src/app/api/insights/fund-xray/route.test.ts`.
- fundamentals-api, `services/fundamentals-api/tests/`: `test_funds.py`, `test_mf_amfi.py`, `test_mf_db.py`, `test_mf_metrics.py`, `test_mf_peer_group.py`, `test_mf_seed.py`, `test_mf_ter.py`, `test_mf_ingest_guards.py`, `test_mf_source_rows.py`, `test_mf_fetch.py`, `test_refresh_funds_script.py`. The real-SQL `test_mf_db.py` needs `MF_TEST_DATABASE_URL` and runs in CI against a Postgres service (#691).

Gaps visible from the file list:
- No test file in `src/components/funds/`. Component behaviour (the list race, the compare add flow, the X-Ray write-up states) has no test here.
- `mf_ingest.py` is covered by `test_mf_ingest_guards.py` (recording session) and `test_mf_db.py` (real SQL).
- No test for `mf_query.py` peer fan-out at scale (item 5 in section 12).
- `e2e/funds.spec.ts` walks the list and a lens, the detail page's SIP simulator and the comparison against the stub data service (#691).

## 14. Related ADRs and archive

- [0067](../decisions/0067-mutual-funds-data-sourcing.md): data sourcing (AMFI, mfapi.in, the TER tracker), the architecture (Postgres reads, out-of-band refresh), and the metric definitions.
- [0095](../decisions/0095-funds-on-the-conviction-board.md): funds as conviction-board entries, keyed by scheme code, with a NAV-threshold alert.
- [0108](../decisions/0108-fund-portfolio-holdings-sources.md): fund portfolio holdings, research only; AMC terms are read before any AMC is used, and the pilot is not ingested.
- [0010](../decisions/0010-deployment-mode-gate.md): the deployment-mode gate (`isHosted()`); fund backends gate on their own config (the ingest token), not on `isHosted()`.
- [0019](../decisions/0019-phase-9-api-surface-mcp-rate-limiting.md): the fair-use rate limits applied to the API surface.
- Archive: `docs/archive/` was not searched for a fund build note for this page.

## 15. Review log

Reviewed on 2026-12-24 under issue #689 by five read-only agents (code, security, design, senior developer,
performance). Every finding was checked against the code before a decision. **Fix now** = fixed in this PR;
**Issue** = filed for later; **Reject** = not a defect.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | One future-dated NAV line moves "newest" ahead and the sweep deactivates the whole catalogue | security, code, senior dev | High | Fix now | future dates refused at the route; sweep refused above 20% (`sweep_refused`) |
| 2 | An "N.A." NAV overwrites the stored NAV, date and active flag, dropping the fund from the list, board and alerts | senior dev | High | Fix now | upsert coalesces the NAV and date; the flag follows the incoming row only when it has a NAV |
| 3 | A TER file that matches no scheme clears every stored expense ratio | code, senior dev | Medium | Fix now (no match refused); a drop-ratio floor in #691 | `ingest_ter` |
| 4 | Metric failures are only logged and the daily job stays green; one bad series fails a 100-scheme request | code, senior dev | Medium | Fix now | `failed` and `skipped` counts, script exits non-zero, compute inside the per-scheme try |
| 5 | NAV above the column range 500s a whole batch | senior dev | Medium | Fix now | `latest_nav` bounded to `MAX_NAV` |
| 6 | Negatives use a hyphen, not the real minus (kit 4.2) | design | High | Fix now | `formatPercent` and the SIP gain; CSV unchanged |
| 7 | NAV chart change reads a split as a crash while the tiles are adjusted | code, senior dev | Medium | Fix now | `adjustedChange` |
| 8 | Split adjuster is quadratic and re-runs on every control change | code, performance | Low | Fix now | plain loop |
| 9 | X-Ray calls the median of the top eight peers a "peer median" | code, senior dev | High | Fix now (wording); group median in #690 | `xray.ts` |
| 10 | Regular plan toggle shows a table of dashes with no explanation | code, senior dev | Medium | Fix now (notice); real fix in #690 | `FundsPageClient.tsx` |
| 11 | NAV gaps never repaired; empty mfapi reply stamps a scheme done; sweep per batch; Sharpe guard; split heuristic; freshness not shown; AMFI terms contradiction (maintainer decision) | senior dev, code | High / Medium | **Partly fixed** in #769: a 3:2 unit change is no longer read as a fall (the rule is mirrored in the web app's SIP maths, ADR 0067 amended), and the TER date is no longer stamped as today. The rest stays in #690 | #769, [#690](https://github.com/AnkushGitRepo/marketmitra/issues/690) |
| 12 | Refresh script aborts on one bad row; real-SQL tests never run in CI; TER pinning; fetch caps; rate-limit header trust; untyped upstream; param edge cases | senior dev, security, code | Medium / Low | Issue | #691 |
| 13 | Page blocks on holdings; full NAV history fetched three times; export COUNT per page; rows rendered twice; daily NAV rows for 14k schemes; per-scheme round trips | performance, security | High / Medium | Issue | #692 |
| 14 | Chart keyboard reading, X-Ray AI labelling, dock safe-area and focus, scroll regions, announcements, 44px targets, tokens | design | High / Medium | Issue | #693; touch targets fixed |
| 15 | SQL, CSV formula injection, ingest auth, workflow inputs, AI prompt fencing, PAT policy | security | n/a | Reject: checked and sound, no change | `mf_query.py`, `csv.ts`, `funds.py`, `fundXrayPrompt.ts` |
| 16 | Suspicious `comma` word in the Energy peer regex | doc writer | Low | Reject for now: intent unverified, harmless extra match | `mf_peer_group.py:37` |

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` and `pytest` (including the new
`tests/test_mf_ingest_guards.py`, which uses a recording session and compiles the upserts; nothing was run against a
database). Not run locally: `npm run build` (CI).

**Production checks for the maintainer after deploy:** (1) `/funds` still lists funds; (2) after the next scheduled
`refresh-funds` run the workflow is green and the response of the schemes stage has `sweep_refused: false`; (3) a fund
whose latest AMFI line is "N.A." keeps its previous NAV on its page; (4) a negative return shows a real minus sign.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#769 (part of #690):** the 3:2 split rule and the null TER date described above. The stored metrics correct themselves on the next metrics run (commit message; not checked against a database).
- **#769 (closes #767):** the refresh workflow no longer falls back to the paused Vercel host.
- **Still open:** the localhost fallback in the Next app (section 12, item 1), NAV gap repair and the rest of #690, the backfill write error (#691, since fixed, see below) and the performance items in #692.

**Update, 2026-12-26 (#693, completed):** `FundXRay` now uses the violet `AI · Mitra` badge (`--color-violet-bg`/`--color-violet-text`), announces generation updates via `LiveStatus`, and includes `"Check before you rely on it."`; `FundsTable` and `CompareTable` wrap horizontal scroll regions with `role="region"`, `aria-label` and `tabIndex={0}`; and all 23 sub-`12px` font sizes across 13 Funds CSS modules (`9–11.5px`) are bumped to `12px`.

**Update, 2026-12-27 (#692, partial):** added a shared `FUND_CACHE_HEADERS` (`Cache-Control: public, s-maxage=300, stale-while-revalidate=600`) constant in `src/lib/funds/http.ts` and applied it to all six public, daily-updated mutual-fund read routes (`/api/funds`, `/facets`, `/[code]`, `/[code]/peers`, `/[code]/nav`, `/compare`). Suspense streaming for X-Ray, bounded NAV range fetching, export paging/rate-bucket, `FundsTable` single-layout memoization and Python ingest/index items stay open on `#692`.

**Update, 2026-12-29 (#691, partial):** ingest resilience (bad figures dropped before posting, refused batches no longer end the run, https-only token), size caps and no redirects on the three downloads, the TER drop guard, the chunked-body cap, the real-SQL tests in CI and SHA-pinned actions in `refresh-funds.yml`. Checked with `pytest`, including the real-SQL suites against a local throwaway Postgres; the download changes were tested with a mock transport only. Still open on #691: Playwright and route tests for the funds pages and API, a hashed requirements file for the workflow, pinning the TER CSV to a commit, the 503/401 difference, the client IP headers on Cloud Run, `getJson` results and the parameter edge cases.

**Check after deploy:** the next scheduled `refresh-funds` run is green (AMFI, the tracker and GitHub served their files without a redirect).

**Update, 2026-12-31 (#691, partial):** route and Playwright tests for the fund pages and API, a hashed requirements file for the refresh job, shape checks on fund reads, plain-digit `limit`/`offset`, lenses kept across a reload and no silently dropped compare code. Still open: the back button does not undo filters (the filters replace the history entry, as on the Screener; which changes should make one is a product choice), an ingest route answers 503 when unconfigured and 401 for a wrong token (kept: it tells the operator which it is), and a `limit` above 200 is still reduced to 200. The client IP headers were fixed in #1067 and #1068.

**Update, 2026-12-31 (#692, partial):**

- **X-Ray streams.** The detail page's X-Ray (`FundXRaySection`) and the compare page's summary and table no longer wait for the holdings: they stream in with Suspense, the compare blocks showing without the portfolio fit until it arrives.
- **NAV history.** The SIP simulator reads `range=6y` (cut by the Next route from the data service's `10y`) and `FundChartPanel` keeps it, so switching charts does not fetch again. The growth race reads `10y` instead of `max`.
- **Export.** Pages after the first are asked with `with_total=false`; a fund served on two pages (the ranking moved) answers 503; the filename carries the date in India.
- **Coverage line.** The counts come from `coverage` in the facets answer; until the data service is deployed the page still runs the two list queries.
- **Ingest.** The scheme upsert rewrites a row only when a value changes.

Still open: a stricter export rate bucket and keyset paging, the table rendering both layouts, NAV points for every scheme, per-scheme round trips and re-computation in `recompute_metrics`, a parallel backfill, and new indexes (a migration).

