# API Surface

Documented public API endpoints, intended for both the human dashboard UI and AI agent consumers. This describes the system **as it currently stands** — updated per feature, never pruned or archived.

Every endpoint here is a Next.js App Router route handler under `app/api/**/route.ts` (see [ADR 0004](./decisions/0004-nextjs-api-routes-as-backend.md)). Auth is via Clerk session ([ADR 0005](./decisions/0005-clerk-auth.md)), or in hosted mode a personal access token (`Authorization: Bearer mm_pat_…`, [ADR 0053](./decisions/0053-personal-access-tokens.md)) on a listed set of read routes ([ADR 0119](./decisions/0119-access-tokens-are-an-allow-list-of-reads.md)), unless marked public.

A signed-in account that is deactivated or pending deletion gets `423` from every write and from `/api/ai` and `/api/insights`; account, export and unsubscribe stay open ([ADR 0120](./decisions/0120-paused-accounts-cannot-write-or-use-ai.md)).

## Conventions

- Response envelope: `{ success: boolean, data: <payload> | null, error: string | null }`
- Paginated responses include `meta: { total, page, limit }`
- All endpoints validate input at the boundary and return 4xx with a clear `error` message on invalid input.
- The hosted site rate limits requests per user, access token or IP address (a self-hosted install does not). A limited reply is `429` with `Retry-After` and `RateLimit-Limit` / `-Remaining` / `-Reset` headers.

## Endpoints

### `GET /api/holdings`
- **Purpose:** List the current user's portfolio holdings (symbol, quantity, average price — no live price; the UI merges live quotes from `services/fundamentals-api` client-side/server-side, this endpoint is the stored-position source of truth only).
- **Auth:** required — Clerk session in hosted mode; a fixed `"local"` user id in self-host mode (ADR 0010's single-local-user placeholder). See `src/lib/currentUserId.ts`.
- **Request:** none.
- **Response:** `data`: `{ id, userId, symbol, quantity, avgPrice, createdAt, updatedAt }[]`.
- **Errors:** `401` if not authenticated.

### `POST /api/holdings`
- **Purpose:** Add a new holding.
- **Auth:** required (see above).
- **Request:** body `{ symbol: string, quantity: number > 0, avgPrice: number > 0 }`, validated with Zod.
- **Response:** `data`: the created holding, `201` on success.
- **Errors:** `401` unauthenticated, `409` when the symbol is already held or the holdings limit is reached, `422` on invalid input (message from the Zod error).

### `PATCH /api/holdings/[id]`
- **Purpose:** Update a holding's quantity/average price.
- **Auth:** required; only the owning user's holding can be updated (matched by `userId` + `_id`).
- **Request:** body `{ quantity: number > 0, avgPrice: number > 0, reason?: string, salePrice?: number > 0 }`. `salePrice` is kept on the journal entry when the quantity goes down.
- **Response:** `data`: the updated holding plus `lotsStale: boolean`. True when the saved purchase lots no longer add up to the holding, so the tax view counts it as one purchase; the lots are never changed or removed by this call.
- **Errors:** `401` unauthenticated, `404` if the holding doesn't exist or belongs to someone else, `422` on invalid input.

### `DELETE /api/holdings/[id]`
- **Purpose:** Remove a holding.
- **Auth:** required; scoped to the owning user, same as `PATCH`.
- **Request:** optional body `{ reason?: string, salePrice?: number > 0 }`, saved on the journal's exit entry; a bad body answers `422` and removes nothing. The holding's purchase lots and purchase date are removed with it.
- **Response:** `data: null` on success.
- **Errors:** `401` unauthenticated, `404` if not found/not owned.

### `GET /api/notes`  _(Phase 10a)_
- **Purpose:** List the current user's research notes (ADR 0020). Notes also feed the user's private retrieval corpus (`docType: 'note'`).
- **Auth:** required (Clerk session / `local` user, or a read-only access token).
- **Request:** optional query `symbol` (≤30) and `source` (`manual` | `research`). Every note comes with its full text, so ask for only what you need.
- **Response:** `data`: `{ id, userId, title, body, symbol: string|null, tickers: string[], source, createdAt, updatedAt }[]`, newest-updated first.
- **Errors:** `401` unauthenticated, `422` a bad `symbol` or `source`.

### `POST /api/notes`  _(Phase 10a)_
- **Purpose:** Create a note; fires a best-effort corpus sync.
- **Request:** `{ title: string(1–140), body: string, symbol?: string(≤30)|null, tickers?: string[](≤8), source?: 'manual'|'research' }`. The body is at most 4,000 characters, or 100,000 for a saved research report.
- **Response:** `data`: the created note, `201`.
- **Errors:** `401`, `409` when the per-user cap (200) is reached, `422` on a bad body.

### `PATCH /api/notes/[id]`  _(Phase 10a)_
- **Purpose:** Update a note (owner-scoped); re-syncs it into the corpus.
- **Request:** `{ title, body, symbol?, tickers? }`. The source cannot change, and leaving out `symbol` or `tickers` clears it.
- **Response:** `data`: the updated note.
- **Errors:** `401`, `404` not found / not owned, `422` bad body or a body over the note's limit.

### `DELETE /api/notes/[id]`  _(Phase 10a)_
- **Purpose:** Delete a note; removes its corpus chunks.
- **Response:** `data`: `{ id }`.
- **Errors:** `401`, `404` not found / not owned.

### `GET /api/search`
- **Purpose:** Live search across every NSE-listed equity plus the tracked indices, for the Markets/header search-as-you-type UI.
- **Auth:** public — no session required.
- **Request:** query param `q` (required, min length 1).
- **Response:** `data`-less shape (returns the array directly, not the `{success,data,error}` envelope — see note below): `[{ type: "company" | "index", symbol, name }]`, capped at 15 results, index matches first.
- **Errors:** empty `q` returns `[]`. `503` `{ error }` when the data service cannot be asked (#907), so an empty array always means nothing matched. A `q` longer than 64 characters is cut to 64. `429` rate limited.
- **Note:** this is a thin proxy to fundamentals-api's own `GET /search` (see ADR 0012's amendment) — a deliberate, narrow exception to the "consume fundamentals-api directly from Server Components" rule below, needed only because live-as-you-type search must run client-side and the browser needs a same-origin endpoint. It intentionally doesn't follow this file's usual response envelope convention since it's a pass-through of the Python service's own response shape.

### `GET /api/screener`
- **Purpose:** Filter the NSE stock universe by financial criteria (market cap, P/E, P/B, ROE, ROCE, dividend yield, debt/equity, 3y sales/profit growth CAGR, sector/industry) for `/screener`. See [ADR 0025](./decisions/0025-screener-bulk-ingestion-and-shared-filter-schema.md).
- **Auth:** public — no session required.
- **Request:** query params `<field>_min`/`<field>_max` for each numeric field above, plus `sector`, `industry` (equality), and `limit` (default 100, max 500). Fixed-field min/max + equality only — no free-form query expressions (deliberately deferred, see the ADR).
- **Response:** `data`-less shape (returns the array directly): `ScreenerMetric[]` — one row per matching company, sorted by market cap descending unless `sort_by` (any filterable field) / `order` (`asc`|`desc`) are given — sorted server-side over the whole matching set, NULLs last. Excludes companies whose last bulk scrape failed.
- **Errors:** `400` if any `_min`/`_max`/`limit` value isn't a valid number, or a minimum is above its maximum; `502` if the data service is down or sends an unexpected reply. The data service itself answers `422` for an unknown `sort_by`, a non-finite bound, a minimum above its maximum, or an over-long `sector`/`industry`/`q`.
- **Note:** a thin proxy to fundamentals-api's `GET /screener`, backed by a table whose price-derived fields (market cap, price, P/E, P/B, dividend yield) refresh daily for the whole universe and whose fundamentals (ROE, ROCE, debt/equity, growth) are scraped incrementally, stalest first ([ADR 0033](./decisions/0033-screener-hybrid-refresh-and-ranked-search.md)) — not the same freshness as this stock's live detail page. Fundamentals filters only match companies scraped so far. Same shared filter schema (`src/lib/dashboard/screenerSchema.ts`) as Mitra's `run_screener` MCP tool below, so the two can never drift apart.

### `GET /api/screener` — `board` (update, #216)
- **`board=mainboard|sme|all`** selects the listing board (ADR 0066). Omitted = `mainboard`, which is what the API returned before SME was added. Every row carries `is_sme`. The same `board` is accepted by `/api/screener/export` (which adds a Board column) and `/api/screener/facets`, and by Mitra's and the MCP `run_screener` tool (compact rows carry `board`). Data service: `GET /screener`, `/screener/facets`, `/screener/stats` (adds `by_board`) and `/companies/master` take `board`; `GET /companies/{symbol}` reports `is_sme`.

### `GET /api/screener` — pagination, text search (update)
- Adds `q` (company/symbol contains-match), `industry`, `limit` (1–500, default 100) and `offset`. The body is still the plain array; the **total** matches (ignoring paging) is in the `X-Total-Count` response header. The Screener page pages with `limit` 25/50/100/200 + `offset`, and keeps the whole screen in the URL so it is shareable.

### `GET /api/screener/facets`
- **Purpose:** sector/industry options for the Screener dropdowns, with company counts: `{ sectors, industries, sector_counts, industry_counts }`. `?sector=` narrows `industries` to that sector. Public, read-only, cached ≤5 min (it grows as the fundamentals backfill progresses). Answers `502` when the data service cannot be read, rather than empty lists (#913).

### `GET /api/funds`  _(Mutual funds, ADR 0067, #220)_
- **Purpose:** the mutual fund screener behind `/funds`: Indian mutual fund schemes with returns and risk ratios computed from AMFI's daily NAV. Direct-plan Growth schemes unless `plan`/`option` say otherwise.
- **Auth:** none (public, read-only; default rate-limit tier). Bare JSON, not the `{success,data,error}` envelope, the same deliberate exception as `/api/screener` and `/api/search`; errors are `{ error, message }`.
- **Query:** `q` (name text), `category` (`Equity` / `Debt` / `Hybrid` / `Solution Oriented` / `Other`), `sub_category`, `fund_house`, `plan` (`direct` default / `regular`), `option` (`growth` default / `idcw` / `other`), `min_ret_1y` / `min_ret_3y` / `min_ret_5y`, `max_expense_ratio`, `min_aum_cr`, `max_std_dev_3y`, `max_fall_3y` (worst 3-year fall at most this many percent), `exclude_thematic` (`true` leaves out sector and thematic funds, any SEBI spelling; default `false`), `min_sharpe_3y`, `sort` (a metric, `expense_ratio`, `aum_cr`, `name`, `nav`; default `ret_3y`), `order`, `limit` (1-200, default 50), `offset`.
- **Response:** `{ total, limit, offset, items: FundSummary[] }`. `FundSummary` = `{ scheme_code, name, base_name, fund_house, category, sub_category, plan, option, nav, nav_date, ret_1m, ret_3m, ret_6m, ret_1y, ret_3y, ret_5y, ret_10y, std_dev_3y, sharpe_3y, sortino_3y, max_drawdown_3y, sip_xirr_3y, sip_xirr_5y, expense_ratio, aum_cr }`. Percentages are plain numbers (14.4 = 14.4%).
- **Meaning of the numbers:** returns under a year are absolute; one year and over are annualised (CAGR). Risk figures use 3 years of daily NAV (annualised by the observed number of NAVs a year) and a 6.5% risk-free rate. A single-day NAV move over 40% is treated as a unit split or consolidation and neutralised first (ADR 0067). **`null` means not enough history, or, for `expense_ratio`/`aum_cr`, not disclosed to us yet. It is never zero, and a filter on that figure leaves the fund out.**
- **Errors:** `400` invalid filter; `503` `data_unavailable` when the data service is down.

### `GET /api/funds/export`  _(Mutual funds, #310)_
- **Purpose:** the "Download CSV" button on `/funds`, as `/api/screener/export` is for the screener. Same filters and sort as `GET /api/funds`; `limit`/`offset` are ignored and every matching fund is exported (capped at 10,000: `X-Export-Truncated: true` when the cap cuts the list, `X-Total-Count` always the full match count).
- **Auth:** none (public, read-only; default rate-limit tier). Returns `text/csv` (UTF-8 with a BOM, CRLF rows) as an attachment named `marketmitra-funds-<date>.csv`; errors are `{ error, message }` like `/api/funds`.
- **Columns:** scheme code, fund, fund house, category, sub-category, plan, option, NAV and date, returns 1M to 10Y, volatility, Sharpe, Sortino, worst 3Y fall, SIP XIRR 3Y and 5Y, expense ratio, AUM. Figures are raw numbers (percent without a % sign); an unavailable figure is blank, never zero. Text cells starting with `= + - @` get a leading apostrophe against spreadsheet formula injection.
- **Errors:** `400` invalid filter; `503` `data_unavailable` if the data service fails on any page, or the ranking moved between pages so a fund came twice (never a partial file). The filename carries the date in India.

### `GET /api/funds/facets`
- Categories with their sub-categories, fund houses and `nav_as_of`: `{ categories, sub_categories: { [category]: string[] }, fund_houses, nav_as_of }`, plus `coverage: { total, with_returns }` (Direct-Growth funds listed, and those with a 1-year return) once the data service sends it.

### `GET /api/funds/{code}`
- One scheme (`code` = AMFI scheme code): `FundSummary` plus `{ scheme_type, isin_growth, isin_reinvest, peer_group, is_active, metrics_as_of, factsheet }`. `factsheet` is `null` until disclosed data is loaded, else `{ expense_ratio, aum_cr, exit_load, fund_manager, benchmark, launch_date, as_of, source }`. `400` for a non-integer or out-of-range code, `404` unknown, `503` data service down. Dormant schemes are returned (`is_active: false`).

### `GET /api/funds/compare`
- `?codes=122639,149329[,...]` — two or three different AMFI scheme codes. Returns `{ funds, best, summary }`: each fund's full detail (as `GET /api/funds/{code}`), in the order asked, and `best`, the scheme code that wins each row (`ret_1y`, `ret_3y`, `ret_5y`, `sip_xirr_3y`, `sip_xirr_5y`, `sharpe_3y`, `sortino_3y`, `std_dev_3y`, `max_drawdown_3y`, `expense_ratio`). Highest wins, except volatility and expense ratio (lowest wins); a tie, or fewer than two funds with a figure, gives `null`. `summary` is up to one plain-language point (`{ key: "tradeoff", tone, text }`): which fund leads the risk and cost measures (Sharpe, Sortino, volatility, worst fall, expense ratio) and which has the highest return, quoting figures from the table and never advising; it does not use anyone's portfolio, since this endpoint is public (a fund's fit against the caller's portfolio is `GET /api/funds/{code}/xray`). `400 invalid_codes` unless two or three valid, different codes are given, `404` naming an unknown code, `503` data service down.

### `GET /api/funds/{code}/xray`  _(auth)_
- The Mitra Fund X-Ray findings for the signed-in user, in the standard envelope: `{ success, data: { schemeCode, items: [{ key: "role" | "overlap" | "cost", tone: "positive" | "neutral" | "warning", text }], theme, sectors, portfolioPct, peerCount } }`. `role`: the kind of fund and its 3-year volatility against the peer median. `overlap`: the share of the portfolio already in the sectors the fund's theme invests in (`portfolioPct`, null when the theme is tied to no sector or nothing is priced); **sector level only**: a fund's own holdings are not loaded, so stock-level overlap is never claimed (the card's footer states the scope). A fund tied to no sector is described by what it is: an international fund by its overseas and rupee exposure, a diversified fund as holding across sectors. `cost`: expense ratio and worst 3-year fall against the peer medians (a median needs at least three peers with a figure). Computed from stored figures: no AI, no AI key. `400` bad code, `401`, `404`, `503`.

### `POST /api/insights/fund-xray`  _(auth, own AI key)_
- Body `{ code, force? }`. Mitra words the three findings above in plain language; it is given only those findings, so it cannot invent a figure or a stock-level overlap, and it uses the guarded prompt in every mode. `{ success, data: { content, model, generatedAt }, meta: { cached } }`, `content` being JSON `{ items: [{ key, tone, text }] }`; cached 12 hours per user and fund. `400 no_ai_key`, `401`, `404`, `422`, `429`, `502`, `503`.

### `GET /api/funds/{code}/nav`
- `?range=1m|6m|1y|3y|5y|6y|10y|max` (default `1y`; `6y` is what the SIP simulator reads). Stored daily NAV as published, oldest first: `[{ date, nav }]`. A unit split appears as a step; returns and ratios are adjusted for it, this series is not.

### `GET /api/funds/{code}/peers`
- Up to 8 active schemes in the same peer group, plan and option, best 3-year return first: `FundSummary[]`. The peer group is the sub-category, except under SEBI's "Thematic Fund" (which mixes foreign-equity feeders, defence, healthcare and more), where it is the theme read from the scheme name; the detail response carries it as `peer_group`.

### `GET /api/screener/export`
- **Purpose:** download the screen as CSV. Same filter/sort params as `/api/screener`; `limit`/`offset` are ignored and **every** matching row is exported (cap 5,000). UTF-8 with BOM, CRLF, units in the headers; text cells beginning `= + - @` are apostrophe-prefixed to defuse spreadsheet formula injection. `400` on an invalid filter.

### `GET /api/screener/sip`
- **Purpose:** query precomputed whole-share historical Stock SIP metrics (`stock_sip_metrics`, [ADR 0088](./decisions/0088-stock-sip-simulator-and-metrics.md)) for `/screener?tab=sip` and the `/dashboard` Historical Stock SIP Returns card.
- **Auth:** public, read-only.
- **Request:** `tenure` (`1Y|3Y|5Y|10Y`, default `5Y`), `sector`, `market_cap_tier` (`Large|Mid|Small`), `min_market_cap` (default `1000` INR Cr; `0` opts out), `min_avg_volume` (default `50000` shares/day; `0` opts out), `max_price`, `search` (or `q`), `board` (`mainboard|sme|all`), `sort_by`, `order` (`asc|desc`), `limit` (`1..500`, default `50`), `offset`.
- **Response:** `{ success: true, data: { rows, total, appliedFilters, note }, error: null }`, plus `X-Total-Count` and `Cache-Control: public, max-age=300, stale-while-revalidate=3600`.
- **Errors:** `400` on an invalid query parameter; `503` `{ success: false, data: null, error }` with `Cache-Control: no-store` when the data service does not answer, so an outage is not read or cached as "no matches" (#888).

### `GET /api/stock/{ticker}`  _(ADR 0024)_
- **Purpose:** Screener.in-style "everything about this ticker" in one call — company profile, a live quote, ratios, shareholding pattern, peer comparison, document links, and financial statements. Replaces having to stitch together `GET /api/search` (name/symbol only) plus several separate fundamentals-api calls.
- **Auth:** public — no session required (same as `GET /api/search`/`GET /api/news`).
- **Request:** path param `ticker` (NSE symbol, case-insensitive). Optional query param `sections` — comma-separated subset of `company,quote,ratios,shareholding,peers,documents,financials`; omit for all.
- **Response:** `data`-less shape (bare JSON, same deliberate exception as `GET /api/search`/`GET /api/news`): `{ symbol, found: true, company?, quote?, ratios?, shareholding?, peers?, documents?, financials? }` — only the requested `sections` are present. `quote` is `{ symbol, price, prev_close, change_pct, week52_high, week52_low, as_of, source_tier }` or `null` if a live price wasn't available; `source_tier` is `"yahoo_finance2"` or `"tier1_nse_bse"` (see ADR 0024 — yfinance is no longer part of this path at all).
- **Errors:** `400` on an unrecognized `sections` value; `404` with `{ symbol, found: false, message }` when the symbol isn't recognized; `502` `{ error: "data_unavailable", message }` when the data service does not answer. If only some sections could not be read, the reply is `200` with their names in `unavailable` and those keys left out (#726).
- **Note:** shares its aggregation logic (`src/lib/dashboard/stockAggregate.ts`) with the MCP `get_company_fundamentals` tool below, so a plain `curl`/browser call and an MCP client get the identical picture.

### `GET /api/alerts`
- **Purpose:** List the current user's alerts (all statuses), newest first. See [ADR 0014](./decisions/0014-alerts-engine-scope.md).
- **Auth:** required — Clerk session in hosted mode, fixed `"local"` user in self-host (`src/lib/currentUserId.ts`).
- **Request:** none.
- **Response:** `data`: `Alert[]` — `{ id, userId, type, symbol, params, note, status, rearm, cooldownMinutes, armed, cooldownUntil, lastEvaluatedAt, triggeredAt, lastObservedValue, peakPrice, source, createdAt, updatedAt, paramsChangedAt? }`. `type` ∈ `price_threshold | percent_move | week52_breach | portfolio_pnl | trailing_stop | cumulative_drawdown`; `params` shape depends on `type`. `peakPrice` is only meaningful for `trailing_stop` (null otherwise). `source` ∈ `user | auto_guardrail | mitra` (ADR 0030) — who created the alert.
- **Errors:** `401` if not authenticated.

### `POST /api/alerts`
- **Purpose:** Create an alert.
- **Auth:** required (see above).
- **Request:** body validated with Zod, discriminated on `type`:
  - `price_threshold` — `{ type, symbol, params: { direction: "above"|"below", threshold: number>0 } }`
  - `percent_move` — `{ type, symbol, params: { direction: "up"|"down"|"either", pct: number (0,100] } }`
  - `week52_breach` — `{ type, symbol, params: { edge: "high"|"low", withinPct?: number [0,50] } }`
  - `valuation_pe` — `{ type, symbol, params: { maxPe: number (0,1000] } }`: fires when the trailing P/E from the company ratios is at or below `maxPe`; a missing or negative P/E is skipped (#421, ADR 0093). Not offered to Mitra's alert tools.
  - `nav_threshold` — `{ type, params: { schemeCode, fundName, direction: "above"|"below", threshold > 0 } }`, no `symbol`: fires on the stored daily NAV (#421, ADR 0095).
  - `portfolio_pnl` — `{ type, symbol?: string|null, params: { metric: "total_value"|"unrealized_pnl"|"unrealized_pnl_pct", direction: "above"|"below", threshold: number } }` (`symbol` present = scoped to that one holding; absent = whole book)
  - `ipo_watch` — `{ type, params: { triggers: { opens: bool, lastDay: bool, allotmentListing: bool }, gmpThresholdPct?: number, ipoType: "all"|"mainboard" } }` (ADR 0017). **One per user** — POSTing this upserts the user's IPO-watch subscription (returns `200`, not `201`).
  - `portfolio_rules` — `{ type, params: { profitMilestonesPct: number[], costDrawdownPct: number[], maxPositionWeightPct: number|null, week52High: bool } }` (ADR 0085). **One per user**, upserted like `ipo_watch` (returns `200`). Empty list / null / false switches a rule off. Announces a rule once per crossing, as one grouped factual notification per cycle.
  - `ipo` — `{ type, params: { ipoSlug: string, trigger: "opens"|"last_day"|"allotment_listing"|"gmp_threshold", gmpThresholdPct?: number, gmpThresholdAbs?: number } }` — a per-IPO alert set from a row on `/ipos`.
  - `trailing_stop` — `{ type, symbol, params: { trailPct: number (0,50] } }` (ADR 0030). Fires when the price falls `trailPct`% below the highest price observed since the alert was created — the floor ratchets up with the stock, unlike `price_threshold`.
  - `cumulative_drawdown` — `{ type, symbol, params: { windowSessions: int [2,20], pct: number (0,100] } }` (ADR 0030). Fires when the price is down `pct`%+ versus its close `windowSessions` trading sessions ago — catches a slow multi-day slide that a single day's `percent_move` can miss.
  - plus optional `note` (≤200 chars), `rearm` (boolean, default false), `cooldownMinutes` (int 5–1440, default 60)
  - `source` is never accepted from the request body — it's always `'user'` for anything posted here; `'auto_guardrail'`/`'mitra'` alerts are created server-side only (`src/lib/alerts/guardrails.ts`, `src/lib/ai/chatTools.ts`).
- **Response:** `data`: the created alert, `201`.
- **Errors:** `401` unauthenticated, `422` on invalid input.

### `PATCH /api/alerts/[id]`
- **Purpose:** Edit an alert's `params`, `note`, `rearm`, `cooldownMinutes`, or `status` (`active`|`paused` only — `triggered` is set only by the engine). Any edit that changes `params` or `status` re-arms the alert (clears the cooldown/fired gate).
- **Auth:** required; scoped to the owning user.
- **Request:** partial body; `params` (when present) is validated against the existing alert's `type`.
- **Response:** `data`: the updated alert.
- **Errors:** `401` unauthenticated, `404` if not found/not owned, `422` on invalid input.

### `DELETE /api/alerts/[id]`
- **Purpose:** Remove an alert.
- **Auth:** required; scoped to the owning user.
- **Response:** `data: null`.
- **Errors:** `401` unauthenticated, `404` if not found/not owned.

### `GET /api/alerts/uncovered`
- **Purpose:** Held symbols with no active alert for a price fall (#1075). Creates nothing.
- **Auth:** session only (access tokens are not accepted).
- **Response:** `data`: `{ symbols, unpriceable, trailOnly, alertsToAdd, trailPct, drawdownPct, windowSessions, roomFor, maxAlerts, uncheckableDrawdown }`. `uncheckableDrawdown` lists symbols, held or not, with an active drawdown alert and no price history (#1076). A holding is covered by an alert on the symbol with status `active` that can fire on a fall (`price_threshold` below, `percent_move` down or either, `week52_breach` low, `portfolio_pnl` below, `trailing_stop`, `cumulative_drawdown`), or by active `portfolio_rules` with a below-cost line (every holding that has a price). A drawdown alert on a symbol with no price history does not count. `trailOnly` symbols get only the trailing stop. `roomFor` is how many of `symbols`, in order, fit under the alert limit.
- **Errors:** `401` not authenticated, `500` holdings or alerts could not be read, or (when portfolio rules are in play) a price source did not answer.

### `POST /api/alerts/uncovered`
- **Purpose:** Add the default re-arming pair (trailing stop and drawdown, percentages from the risk profile) to those of `symbols` still uncovered. Works with the auto-guardrails setting off and does not change it. Writes one in-app notification; sends nothing externally.
- **Auth:** session only.
- **Request:** `{ symbols: string[] }` (1 to 500).
- **Response:** `data`: `{ status, added, trailOnly, partial, failed, overLimit, unpriceable, alertsCreated }`.
- **Errors:** `401`, `409` another request is adding for this user, `422` invalid body, `500`.

### `GET /api/mitra-activity`
- **Purpose:** List every alert action Mitra has taken on its own — the default-guardrail hook on a new holding, or its own chat tools (ADR 0030) — most recent first, each with the `reason` it gave. A user's own edits made directly through the Alerts page are **not** logged here.
- **Auth:** required; scoped to the current user.
- **Response:** `data`: `MitraAction[]` — `{ id, userId, action, alertId, symbol, before, after, reason, source, createdAt }`. `action` ∈ `alert_created | alert_updated | alert_paused | alert_resumed`; `source` ∈ `auto_guardrail | mitra`; `before`/`after` are partial param/status snapshots for the diff shown on `/mitra-activity`.
- **Errors:** `401` unauthenticated.

> **Renamed:** these endpoints were `/api/wishlists…`. `/api/wishlists…` still works as a deprecated alias (same handlers) and is marked `deprecated` in `openapi.json`; stored data and the export field keep the old name. Alias responses carry `Deprecation` (RFC 9745) and a `Link` to `/api/watchlists` with `rel="successor-version"`; there is no `Sunset` date.

### `GET /api/watchlists`
- **Purpose:** List the current user's stock wishlists (Markets page, ADR 0028), oldest-created first.
- **Auth:** required (see above).
- **Response:** `data`: `UserWishlist[]` — `{ id, userId, name, symbols: string[], createdAt, updatedAt }`.
- **Errors:** `401` unauthenticated.

### `POST /api/watchlists`
- **Purpose:** Create a wishlist.
- **Auth:** required.
- **Request:** body `{ name: string(1–60) }`.
- **Response:** `data`: the created wishlist, `201`.
- **Errors:** `401` unauthenticated, `409` per-user cap (20) reached, `422` invalid input.

### `PATCH /api/watchlists/[id]`
- **Purpose:** Rename a wishlist.
- **Auth:** required; scoped to the owning user.
- **Request:** body `{ name: string(1–60) }`.
- **Response:** `data`: the updated wishlist.
- **Errors:** `401` unauthenticated, `404` not found/not owned, `422` invalid input.

### `DELETE /api/watchlists/[id]`
- **Purpose:** Delete a wishlist.
- **Auth:** required; scoped to the owning user.
- **Response:** `data: { id }`.
- **Errors:** `401` unauthenticated, `404` not found/not owned.

### `POST /api/watchlists/[id]/symbols`
- **Purpose:** Add a stock to a wishlist. Deduped (adding an already-present symbol is a no-op success); capped at 50 symbols/wishlist.
- **Auth:** required; scoped to the owning user.
- **Request:** body `{ symbol: string(1–30) }` — upper-cased and trimmed server-side.
- **Response:** `data`: the updated wishlist.
- **Errors:** `401` unauthenticated, `409` wishlist not found or at the symbol cap, `422` invalid input.

### `DELETE /api/watchlists/[id]/symbols/[symbol]`
- **Purpose:** Remove a stock from a wishlist.
- **Auth:** required; scoped to the owning user.
- **Response:** `data`: the updated wishlist.
- **Errors:** `401` unauthenticated, `404` not found/not owned.

### `GET /api/tax`
- **Purpose:** Tax view of the holdings (#414): per holding short or long term (long = held more than 12 months), days until long term and unrealised gain; an estimate of tax on gains already booked and the extra tax if everything were sold today; and loss positions with what a realised loss would save against gains booked this financial year. **An estimate, not tax advice.** Rates and the exemption are constants in `lib/tax/india.ts` with an as-of date.
- **Auth:** required; scoped to the owning user.
- **Query:** `bookedShort`, `bookedLong` (numbers, default 0): gains already booked this financial year; a loss is negative.
- **Response:** `data`: `{ today, financialYear, rules, lots, summary, harvest, note }`. A holding without a purchase date (or a price) has `term: null`; it is never guessed and is excluded from the totals (`summary.unknownLots`).
- **Errors:** `401`, `422`.

### `POST /api/what-if/simulate`
- **Purpose:** Before and after mix for hypothetical legs `{ legs }` on the user's current holdings and cash (#413): `data` is `{ before, after, warnings }`. Nothing is traded or saved. Mitra has the same through `run_what_if`.

### `GET` / `PUT /api/what-if/scenarios`, `DELETE /api/what-if/scenarios/{id}`
- **Purpose:** Saved what-if rebalance scenarios (#421): `{ name, legs }`, at most 10 per user, the same name replacing the earlier one. Only the typed legs are stored; the before and after figures are recomputed from current holdings. Nothing is traded.

### `PUT /api/holdings/{id}/lots`
- **Purpose:** Purchase lots of one holding for the tax view (#414), body `{ lots: [{ quantity, price, purchaseDate }] }`. They must add up to the holding's quantity and average price (within 1%); `[]` goes back to one lot. `GET /api/tax` returns one row per lot, oldest first, with `behindOlder` (a loss that cannot be sold alone) and `excluded: before_2018`.

### `PUT /api/tax`
- **Purpose:** Save the gains already booked in the current financial year (#421), body `{ bookedShort, bookedLong }` (a loss is negative). `GET /api/tax` uses the saved figures unless the query passes its own; each year is stored separately (`bookedGains` collection).

### `PUT /api/holdings/[id]/purchase-date`
- **Purpose:** Set the date a holding was bought, or clear it with `null`. One date per holding, so a position bought in several tranches is treated as one lot.
- **Request:** `{ purchaseDate: "YYYY-MM-DD" | null }`, a real date, not in the future.
- **Errors:** `401`, `404` holding not found, `422`.
### `GET /api/cash`
- **Purpose:** Cash and liquid funds kept outside the stock holdings (#413), oldest first. Shown as a slice in the Portfolio allocation and used by the what-if rebalance sandbox.
- **Auth:** required; scoped to the owning user.
- **Response:** `data`: `[{ id, label, amount }]`.

### `POST /api/cash`
- **Request:** `{ label: string(1–60), amount: number(≥0) }`.
- **Response:** `201`, `data`: the entry. **Errors:** `401`, `409` at 20 entries, `422`.

### `PATCH /api/cash/[id]` and `DELETE /api/cash/[id]`
- **Request (PATCH):** `{ label?, amount? }`, at least one. **Errors:** `401`, `404` not found/not owned, `422`.
### `GET /api/bullion`
- **Purpose:** The user's physical gold, silver and platinum (#454, ADR 0087), valued at the **estimated** Indian price (ADR 0086: international price in rupees plus the import duty; not IBJA or MCX).
- **Auth:** required; scoped to the owning user.
- **Response:** `data`: `{ rows: [{ entry: { id, metal, purity, grams, buyPricePerGram, note }, label, value, cost, gain, gainPct }], totalValue, unpriced, trackedCost, trackedGain, estimate: true, assumptions }`. `value` is `null` (never zero) when no price is available; `gain` only when a buy price was given.

### `POST /api/bullion`
- **Request:** `{ metal: "gold"|"silver"|"platinum", purity?: "24k"|"22k" (gold only, default 24k), grams: number(>0, ≤1,000,000), buyPricePerGram?: number|null, note?: string(≤60) }`.
- **Response:** `201`, `data`: the entry. **Errors:** `401`, `409` at 30 entries, `422`.

### `PATCH /api/bullion/[id]` and `DELETE /api/bullion/[id]`
- **Request (PATCH):** `{ grams?, buyPricePerGram?, purity?, note? }`, at least one (`buyPricePerGram: null` clears it). **Errors:** `401`, `404` not found/not owned, `422`.

### `GET /api/journal`
- **Purpose:** The decision journal (#412): a snapshot saved whenever a holding is added, changed or removed from any path (Portfolio form, CSV import, Mitra confirm card, API). Newest first; `?symbol=` narrows it. The user can edit their own words on an entry and delete any entry or the whole journal.
- **Auth:** required; scoped to the owning user.
- **Response:** `data`: `[{ id, symbol, event: buy|add_more|trim|edit|exit, at, before, after, marketPrice, pe, roce, thesis: { noteId, title, body }|null, reason, guardrails: string[], postMortem }]`. A field the data did not have at that moment is `null`. For `exit`, `marketPrice` is the live quote at removal, not a recorded sale price.
- **Errors:** `401` unauthenticated.

### `PATCH /api/journal/[id]`
- **Purpose:** Edit the user's own words on an entry: `reason` and/or `postMortem`. What the app recorded (price, P/E, ROCE, thesis copy, guardrails) is not editable, so an entry cannot say something the data did not.
- **Request:** `{ reason?: string(≤280)|null, postMortem?: string(≤2000)|null }`, at least one.
- **Errors:** `401`, `404` not found/not owned, `422` invalid input.

### `DELETE /api/journal/[id]`
- **Purpose:** Delete one entry. The holding is not affected.
- **Errors:** `401`, `404`.

### `DELETE /api/journal`
- **Purpose:** Delete the user's whole journal (Settings → Data & Privacy → Danger zone, behind a typed `DELETE`).
- **Response:** `data: { removed: number }`.
### `GET /api/conviction`
- **Purpose:** The conviction board: one entry per symbol (#411).
- **Auth:** required; scoped to the owning user.
- **Response:** `data`: `[{ id, symbol, tag: high|tracking|wait, waitFor, targetPrice, targetDirection: at_or_below|at_or_above, noteId, maxPe }]`. `maxPe` is a P/E level kept as its own `valuation_pe` alert (ADR 0093); `PUT` accepts it too, and `null` clears it. Entries have a `kind` (`stock` or `fund`, ADR 0095): for a fund `symbol` is the scheme code, `targetPrice` is a NAV kept as a `nav_threshold` alert, and `DELETE` takes `?kind=fund`. An IPO is `kind: ipo` (ADR 0098): `symbol` is its lower-case slug from the data service's IPO list (the Next app has no `/api/ipos` route), the name comes from the data service, there is no `targetPrice` or `maxPe`, one `ipo` alert is kept for its next date (opens, last day to apply, or allotment/listing; none once listed), `PUT` answers `404` for a slug that is not listed and not already on the board, and `DELETE` takes `?kind=ipo`. A stock symbol needs a company or a live price (ETFs included), else `404`; `maxPe` on a tracked index answers `422` (#1016).
- **Errors:** `401` unauthenticated.

### `PUT /api/conviction`
- **Purpose:** Create or update the entry for a symbol; only the fields sent change. A `targetPrice` keeps one ordinary price alert in step with it (visible on the Alerts page); `null` removes that alert.
- **Auth:** required; scoped to the owning user.
- **Request:** `{ symbol, tag?, waitFor?(tag=wait only, ≤60), targetPrice?(>0|null), targetDirection?, noteId?|null }`.
- **Response:** `data`: the saved entry.
- **Errors:** `401` unauthenticated, `409` board full (200 entries), `422` invalid input.

### `DELETE /api/conviction/[symbol]`
- **Purpose:** Remove the entry and its target price alert.
- **Auth:** required; scoped to the owning user.
- **Errors:** `401` unauthenticated, `404` no entry for that symbol.

### `GET /api/notifications`
- **Purpose:** The in-app notification centre — the current user's notifications, newest first, plus an unread count. Alerts are the first producer; Phase 7/8 reuse this.
- **Auth:** required.
- **Request:** optional `limit` (1–100, default 50).
- **Response:** `data`: `Notification[]` — `{ id, userId, kind, title, body, href, meta, read, createdAt }`; `meta: { unread: number }`.
- **Errors:** `401` unauthenticated.

### `POST /api/notifications/read`
- **Purpose:** Mark notifications read.
- **Auth:** required.
- **Request:** body `{ id: string }` (one) or `{}` / `{ all: true }` (all of the user's unread).
- **Response:** `data: { updated: number }`.
- **Errors:** `401` unauthenticated, `422` on invalid input.

### `GET|POST /api/cron/evaluate-alerts`
- **Purpose:** Run one alert-evaluation cycle (ADR 0014 §3): load active alerts, batch-fetch live quotes from `services/fundamentals-api` `GET /quote`, run the per-type evaluators, transition each alert, and deliver notifications for newly-triggered ones. Vercel Cron calls this (GET) on `*/10 3-10 * * 1-5` (UTC — covers NSE hours); a self-hosted app runs the same cycle itself in market hours (#1046), so it needs no scheduler of its own.
- **Auth:** **not** a session — a `CRON_SECRET` bearer token. When `CRON_SECRET` is set, requires `Authorization: Bearer <CRON_SECRET>` (Vercel Cron adds this automatically). When unset: allowed in dev, refused (`503`) in production.
- **Request:** optional `?force=1` bypasses the NSE-trading-hours gate (for manual testing); still requires the token.
- **Response:** `data`: `{ ran: boolean, reason?, at, activeAlerts, symbolsQuoted, notified, skippedNoData, errors }`. `ran: false` when outside the trading session and not forced.
- **Errors:** `401` bad/missing token, `503` `CRON_SECRET` unconfigured (not a self-hosted development run), `500` if the cycle throws.
- **Note:** the handler degrades gracefully — a symbol with no live quote is skipped (counted in `skippedNoData`), never fired or auto-resolved on stale data.

### `GET /api/markets/heatmap`

`?universe=nifty50` (default), `top100`, `banks`, `it`, `pharma`, `auto` (all public, cached five minutes; the last five are
the largest companies by market value from the screener, not NSE indices) or `holdings` (signed-in session only, not cached; access tokens
are not accepted). Returns `{ universe, tiles, missing, partial, asOf }`; each tile has the price, sector and the size and
colour figures, null where the sources cannot support one. `intraday=true` adds the 1h and 4h changes (trading time, from
15-minute candles). `partial` means some history did not load.

### `GET /api/markets/overview`

- **Auth:** public. **Purpose:** NIFTY 50 breadth and NSE sectoral index moves for the Markets page.
- **Response:** `{ success, data: { breadth, sectors, asOf } }`. `breadth` is `{ advances, declines, unchanged, total, advancePct, ratio }` or `null` (fewer than 25 of the 50 constituents priced); `sectors` is `[{ label, changePct }]` best first, empty when the source is down. NIFTY 50 only, not the whole exchange. FII/DII is not offered (no free permitted source).

### `GET /api/commodities`

- **Auth:** public. **Purpose:** Indian gold, silver and platinum prices and the NSE gold and silver ETFs (ADR 0086).
- **Response:** `{ success, data: { metals, goldSilverRatio, etfs, assumptions, asOf } }`. `metals` is `[{ id, label, unit, priceInr, changePct, week52HighInr, week52LowInr, estimate: true, note }]` for `gold-24k` (per 10 g), `gold-22k` (per 10 g), `silver-999` (per kg), `platinum-999` (per g). **Estimates, not the IBJA or MCX rate:** the international futures price (Yahoo `GC=F`, `SI=F`, `PL=F`) converted at USD/INR with the Indian import duty (`assumptions.importDutyPct`, 15% from 13 May 2026); no GST, making charges or local premium. On the day checked gold tracked IBJA within 0.1%, silver ran about 2.6% under and platinum about 5.5% under. `assumptions` carries `dutyCheckedOn` (the day a person last confirmed the duty) and `dutyStale` (true after 45 days without a confirmation; a monthly reminder issue asks for it). `changePct` is the futures contract's own day change. 22K is 916/999 of 24K. Any figure is `null` when its source is down; cached about five minutes.

### `POST /api/insights/market`

- **Auth:** session. **Purpose:** two-sentence Mitra read on today's indices, breadth and sector moves, grounded only in those figures. Per-user cache 1h; body `{ force? }`; `400 no_ai_key`, `503` when market data is unavailable; `ai` rate tier.

### `GET /api/github/repo`

- **Auth:** public. **Purpose:** stars, contributor count, SPDX licence and latest release tag for `AnkushGitRepo/marketmitra`. The landing open-source panel uses the same fetch. Cached for about an hour.
- **Response:** `{ success, data: { stars, contributors, licence, latestRelease } }`. Each field is `null` when GitHub did not return it (no release, no licence, or the request failed). No invented numbers.

### `GET /api/version`

- **Auth:** public. **Purpose:** the running product version (SemVer; one version for the app and this API) and the short commit id the build was made from. `npm run deploy:prod` checks it after each deploy.
- **Response:** `{ success, data: { version, commit } }`.

### `POST /api/settings/ai/test`

- **Auth:** session; `ai` rate tier. **Purpose:** tests the signed-in user's *stored* AI key with a tiny request and reports the round trip.
- **Response:** `{ success, data: { provider, model, latencyMs } }`; `400` with the provider's reason (and `data.provider`, `latencyMs`) when the key is rejected; `404 no_ai_key` when nothing is stored. The key is never part of any response. Uses a few tokens of the user's own key.

### `GET /api/settings/mailings` and `PUT /api/settings/mailings`
The optional emails a user can turn on (ADR 0115), each off until they do. GET returns `[{ category, label, description, enabled }]` for the categories that have a sender; PUT takes `{ category, enabled }` and returns the same list. Session only.

### `POST /api/email/unsubscribe?t=<token>`
Public one-click unsubscribe (RFC 8058). The signed token in `t` names the user and the category; it only ever turns one off, and is safe to repeat. 400 for a bad token.

### `POST /api/cron/send-whats-new`
Bearer `CRON_SECRET`. Mails the opted-in users the newest release (under two weeks old), once per version.

### `POST /api/cron/send-digest` and `POST /api/cron/send-mitra-summary`
Bearer `CRON_SECRET`. The daily market digest (weekdays) and the weekly Mitra summary (Mondays), each to opted-in users once per day or week; `?force=1` runs outside those days. A quiet week or missing market data sends nothing.

### `POST /api/system/emails/promo`
Admin only. Sends an announcement to users who opted in, once per `campaign`; 409 unless `EMAIL_CONTACT_LINE` is set; `dryRun: true` counts the audience.

### `GET /api/settings/email-alerts` and `PUT /api/settings/email-alerts`

- **Auth:** session. **Purpose:** whether a triggered alert is also emailed (on by default; `PUT { enabled }`), whether an email can actually be sent right now, and the last outcome.
- **Response:** `{ success, data: { enabled, deliverable, blockedBy, blockedText, maskedTo, last } }`. `blockedBy` is `disabled`, `provider_missing` or `no_address`; `blockedText` is the reason with the fix for this deployment; `maskedTo` is the masked address; `last` is `{ at, status: sent|failed|skipped, detail }` or null.
- `POST /api/settings/notifications/test` also accepts `channel: "email"`: a real test email through the same route (409 with the reason when it cannot be sent).

### `POST /api/settings/ai/models`

- **Auth:** session; `ai` rate tier. **Purpose:** the models an AI provider key can use (#333). Body `{ provider, apiKey? }`; without `apiKey` the saved key for the *same* provider is used (never another provider's). The server asks the provider's own fixed listing URL (Gemini, Anthropic, OpenAI, and each OpenAI-compatible provider's `/models`; OpenRouter's public list, which carries pricing and tool support and needs no key), merges the answer with the curated list in `src/lib/ai/providerCatalog.ts` and drops embedding, speech, image and moderation models.
- **Response:** `{ success, data: { source: "live" | "curated", models: [{ value, label, tier: latest|free|other, free, tools }] } }`. Any failure (network, timeout, rejected key, bad JSON) answers `200` with the curated list and `source: "curated"`. Cached 5 minutes per user and provider (nothing derived from the key is kept, so a changed key for the same provider gets the earlier list until the cache expires). The key is never returned, logged or put in an error. `401` signed out, `422` bad body.

### `GET /api/mitra/context`

- **Auth:** session. **Purpose:** the signed-in user's first name (hosted accounts) and holdings with live prices, to personalise the Mitra chat greeting and starter prompts. Own data only; unpriced holdings have `ltp: null`. Returns `{ success, data: { firstName, holdings[] }, error }`.

### `POST /api/insights/news`

- **Auth:** session. **Purpose:** two-sentence Mitra read on the dominant themes in the latest 20 headlines, grounded only in them. Per-user cache 1h; body `{ force? }`; `400 no_ai_key`, `503` when no headlines are available; `ai` rate tier.

### `GET /api/news`
- **Purpose:** Same-origin thin proxy to `services/fundamentals-api`'s `GET /news` (ADR 0015), so `/news` can "load more" and toggle its holdings filter client-side without exposing `FUNDAMENTALS_API_URL` to the browser. Same narrow, deliberate exception as `/api/search`.
- **Auth:** public — news is public market data. (The holdings filter's symbol list is computed server-side in `/news/page.tsx` and passed to the client, which forwards it here as `?symbols=`.)
- **Request:** `symbols` (optional, comma-separated), `limit` (1–50, default 20), `cursor` (opaque, from a previous response's `next_cursor`).
- **Response:** pass-through of the Python service's shape — `{ items: [{ url, title, summary, source, published_at, sentiment, sentiment_score, sentiment_source ("vader" | "gemini"), symbols[] }], next_cursor: string | null }`. Not the `{success,data,error}` envelope (same rationale as `/api/search`).
- **Errors:** upstream failure yields `{ items: [], next_cursor: null }`, not a 5xx.

### `GET|PUT|DELETE /api/settings/ai`
- **Purpose:** Manage the signed-in user's BYO AI provider key (ADR 0018 §2). Key is stored **AES-256-GCM-encrypted** in the `userSettings` Mongo collection, keyed on `SETTINGS_ENC_KEY`; it is decrypted only server-side per request and never returned to the browser.
- **Auth:** required (Clerk session in hosted mode; the fixed `local` user in self-host).
- **GET:** `data` = `{ provider, model, keyHint }` (last 4 chars of the key only) or `null` if none stored. `meta.encConfigured` reflects whether `SETTINGS_ENC_KEY` is set.
- **PUT:** body `{ provider: one of the eleven ids in `src/lib/ai/providerCatalog.ts` (`gemini`, `anthropic`, `openrouter`, `openai`, `groq`, `mistral`, `deepseek`, `xai`, `together`, `cerebras`, `sarvam`), apiKey: string(10–400), model?: string }`. Runs a live `validateAiKey` round-trip before storing — a rejected key is never saved. `503` when `SETTINGS_ENC_KEY` is unset, `400` on a provider-rejected key, `422` on a bad body.
- **DELETE:** clears the stored key.

### `GET|PUT /api/settings/notifications`
- **Purpose:** Manage the signed-in user's notification delivery channels — Slack, Telegram, WhatsApp, and a custom webhook (ADR 0028). Values are stored **AES-256-GCM-encrypted** in the same `userSettings` collection/key as the BYO AI key above; never returned to the browser.
- **Auth:** required.
- **GET:** `data` = `{ slack: {configured}, telegram: {configured, chatId}, whatsapp: {configured}, webhook: {configured}, updatedAt }`. `meta.encConfigured` reflects whether `SETTINGS_ENC_KEY` is set. A channel also carries `needsReentry: true` when its stored value can no longer be decrypted (ADR 0118).
- **PUT:** body — any of `slackWebhookUrl`, `telegramBotToken`, `telegramChatId`, `whatsappWebhookUrl`, `customWebhookUrl` (all optional strings). A field present with a non-empty value sets/replaces that channel; present as an empty string clears it; omitted fields are left untouched. `503` when `SETTINGS_ENC_KEY` is unset, `422` on a malformed URL or bad body.

### `POST /api/settings/notifications/test`
- **Purpose:** Send one real test notification through a single already-saved channel, so the user can confirm delivery actually works before relying on it for a real alert.
- **Auth:** required.
- **Request:** body `{ channel: "slack"|"telegram"|"whatsapp"|"webhook" }`.
- **Response:** `data`: the `ChannelResult` from that one send attempt — `{ channel, status: "sent"|"error", detail? }`.
- **Errors:** `401` unauthenticated, `409` that channel isn't configured yet, `422` invalid input.

### `GET|PUT /api/settings/guardrails`
- **Purpose:** Turn the default guardrail alerts (ADR 0030) on or off — when enabled (the default), every newly added holding automatically gets a trailing-stop + cumulative-drawdown alert pair via `src/lib/alerts/guardrails.ts`. Does not touch alerts already created when turned off.
- **Auth:** required.
- **GET:** `data` = `{ enabled: boolean }`.
- **PUT:** body `{ enabled: boolean }`. `422` on a malformed body.

### `POST /api/insights/{stock|portfolio|ipo}`
- **Purpose:** Generate (or return a cached) neutral AI synthesis for one surface (ADR 0018). Guardrailed in `src/lib/ai/prompts.ts` — no buy/sell/hold, no price target, every response ends "This is a synthesis of public data, not investment advice."
- **Auth:** required. `stock` + `portfolio` use the caller's **own** key (or the `AI_*` env key **only** in self-host — `getUserAiConfig`); `ipo` also allows the deployment's key (ADR 0018 §5). `400 {error:'no_ai_key'}` when none is available.
- **Request:** `stock` → `{ symbol, force? }`; `portfolio` → `{ force? }`; `ipo` → `{ slug, force? }`. `force: true` bypasses a fresh cache.
- **Cache (`insights` collection, `{scope,key,userId}`):** `stock` per-user, keyed by symbol, 24h; `portfolio` per-user, key `'portfolio'`, 6h; `ipo` **cross-user shared** (`userId: null`), keyed by slug, 12h. A row is reused only while its input hash still matches and it is within the TTL.
- **Response:** `data` = `{ content, model, generatedAt }`; `meta.cached` = whether it came from the cache.
- **Errors:** `400` `no_ai_key` / no holdings / bad symbol-data; `404` unknown IPO slug; `502` on a generation failure (the error text is the provider's, normalised).

### `POST /api/research`  _(Phase 10b, ADR 0020 amendment)_
- **Purpose:** Generate a longer **structured research brief** — markdown sections (what it is / recent developments / the numbers / risks / open questions), retrieval + synthesis (no agentic loop). Same guardrail as the insight surfaces.
- **Auth:** required. Uses the caller's **own** AI key (`getUserAiConfig` — or the `AI_*` env key only in self-host). `400 {error:'no_ai_key'}` when none.
- **Request:** `{ subject: … }`, a discriminated union on `subject.type`:
  - `company` → `{ type, symbol }`
  - `theme` → `{ type, text }` (2–200 chars)
  - `portfolio` → `{ type }` (400 if no holdings)
  - `comparison` → `{ type, symbols: string[2..4] }`
- **Not cached** — each call is one generation (`ai` rate-limit tier). `generateInsightText` at ~3.5k output tokens.
- **Response:** `data` = `{ content (markdown), summary, blocks, model, generatedAt, note }`; `meta` = `{ grounded, facts, structured, missing }`. The Research page uses the streamed routes below, not this one.
- **Errors:** `422` invalid subject, `400` `no_ai_key` / no holdings, `404` a symbol or name that matches no listed company, `502` a generation failure, `503` when the data service or the holdings cannot be read (a theme brief with retrieved passages is still written without the sector figures). Degrades to structured-data-only (still 200) when retrieval is unavailable. The streamed report routes (`/api/research/{report,sector-report,compare-report,portfolio-report}`) and `GET /api/research/themes` answer `503` the same way.

### The streamed research reports  _(#360, #380, #390, #394; ADR 0081)_
- **Routes:** `POST /api/research/report` `{ symbol }` (1–40), `POST /api/research/sector-report` `{ theme }` (2–80), `POST /api/research/portfolio-report` (no body: the caller's holdings), `POST /api/research/compare-report` `{ symbols: string[2..4] }`.
- **Auth:** session required, with the caller's own AI key (`400 no_ai_key`). `ai` rate-limit tier.
- **Response:** `application/x-ndjson`, one event per line: `start` `{ symbol, name, chapters }`, `chapter` `{ chapter }` (sent with its figures as `pending`, then `ready` or `failed`), then `done` `{ model, generatedAt, content, note }` or `error` `{ message }`. The stream has no version field; ignore event types you do not know. A stream that ends with neither `done` nor `error` was cut off.
- **Errors before the stream starts:** `401`, `404` (no such company or theme, or no holdings), `422`, `503` (data service or holdings unreadable); the company report also `502`.

### `GET /api/research/themes`
- **Purpose:** Theme, sector and industry suggestions for the Theme report.
- **Auth:** public.
- **Request:** `q` (optional, cut to 80 characters).
- **Response:** `data`: `{ kind: 'theme'|'sector'|'industry', label, count, topTickers }[]`.
- **Errors:** `503` data service not answering, `502` any other failure.

### `POST /api/ai/chat`
- **Purpose:** The "Mitra" widget's streamed chat (ADR 0018 pt.5). Agentic tool-calling loop (`stopWhen: stepCountIs(5)`): the model has `search_context` (vector search over the retrieval corpus), the 10 read-only market-data tools from the MCP layer, and — **as of ADR 0022** — 4 navigation tools (`navigate_to_dashboard`, `navigate_to_portfolio`, `navigate_to_markets`, `open_stock`). These, plus the two groups above, are the *entire* ToolSet — no settings/security/billing/destructive-action tool exists, by construction. A portfolio-context block and a page-context line (`{ page, ticker, range }`, ADR 0022) are seeded into the system prompt. Guardrail (`CHAT_SYSTEM_AGENTIC`) unchanged — no buy/sell/hold, same "not investment advice" ending. Completed turns are persisted (`chatMessages`, 100/user rolling cap); the caller's recent questions are re-embedded as `chat:<userId>`. Everything degrades to prompt-stuffing when vector search is unavailable.
- **Auth:** required. Per-user key rules identical to `/api/insights/stock` (`getUserAiConfig`). `400 {error:'no_ai_key'}` when none.
- **Request:** `{ messages: UIMessage[], pageContext?: { page: 'dashboard'|'portfolio'|'markets'|'stock', ticker?: string, range?: string } | null }` (AI SDK `UIMessage` shape, from `useChat`), 1–12 turns.
- **Response:** the AI SDK's **UI-message stream** (`streamText().toUIMessageStreamResponse()`, ADR 0022 — was a plain `text/plain` token stream before), not the `{success,data,error}` envelope. Tool-call parts (including the navigation tools) are part of the stream; the client (`AiWidget.tsx`, via `useChat`) reacts to a navigation tool part by calling `router.push`.
- **Errors:** `422` bad body, `400` `no_ai_key`, `502` if the stream can't start.

### Mitra chat workspace  _(ADR 0036, #33)_
All routes: auth required, envelope `{ success, data, error }` except the streaming and file-download responses. A conversation, its messages and its files are only ever visible to their owner.

- **`GET /api/mitra/conversations?q=`** — the caller's conversations, newest first; `q` filters titles (literal match). On a first visit with none, the widget's old single thread is migrated into "Earlier chat".
- **`POST /api/mitra/conversations`** — `{ title? }` (≤80 chars) → `201` conversation; `409` at the 200-conversation cap.
- **`GET /api/mitra/conversations/{id}`** — `{ conversation, messages, feedback }` (stored AI SDK `UIMessage`s oldest first, plus any user feedback records for the conversation). `404` if not found or not yours.
- **`PATCH /api/mitra/conversations/{id}`** — `{ title }` rename.
- **`POST /api/mitra/conversations/{id}/title`** — writes a 3 to 7 word title from the first question and answer with the caller's own AI key (`titleSource` becomes `generated`). Changes nothing, and returns the conversation as it is, if the title was typed by the user or is already generated, there is no answer yet, the chat is longer than 8 messages, or the model call fails. `404` if not found or not yours.
- **`GET` / `POST /api/mitra/conversations/{id}/feedback`** — list or upsert per-message feedback (`{ messageId, rating: 'up' | 'down', tags?: [...], note? }` ≤240 chars) for a conversation owned by the caller. `422` on invalid input, `404` if not found or not yours. (#478)
- **`DELETE /api/mitra/conversations/{id}`** — deletes the conversation, its messages, feedback and its stored files.
- **`POST /api/mitra/conversations/{id}/messages`** — send, edit, or redo a message; the **AI SDK UI-message stream** comes back. Request `{ message: { id, role: 'user', parts: [{type:'text', text} | {type:'file', url:'/api/mitra/files/<id>'}] }, mode?: 'send' | 'edit' | 'redo', targetMessageId?: string, modelSelection?: string, activeSlashCommand?: string }` (text ≤8000 chars, ≤6 files, each file must be your own upload for this conversation). `mode: 'edit'` replaces the last user message and its reply; `mode: 'redo'` regenerates the latest assistant reply with an anti-repetition prompt context + higher sampling temperature while recording negative/contrastive feedback signals. Since #773 the old turn is removed only after the new reply is saved: if the reply fails or is stopped, the old turn stays, and a failed save ends the stream with an error (the chat shows Retry). History is loaded server-side. Same `getUserAiConfig` key rules as the widget (`400 no_ai_key`); `422 attachment_unsupported` when the model cannot read an attachment (e.g. audio on a Claude key); `409` when the conversation is full or `edit`/`redo` targets a non-latest turn; `429` (ai tier).
- **Platform data for the model:** the messages route gives Mitra a read-only `call_platform_api` tool over every documented GET endpoint except settings, cron, advisor, `/api/mitra/*`, logs and exports (ADR 0036). Writes are never reachable through it.
- **`POST /api/mitra/files`** — `multipart/form-data` `file` + `conversationId` → `201 { id, url, filename, mediaType, kind, size }`. Images (PNG/JPEG/GIF/WebP), PDF, audio (MP3/WAV/OGG/FLAC/M4A/WebM), `.txt/.csv/.md`; type decided from the bytes; ≤4 MB per file, 50 MB per user. `413`/`415`/`422`/`404` on rejection.
- **`GET /api/mitra/files/{id}`** — the file (owner only), `Range` supported (`206`/`416`), `nosniff` + sandbox CSP.
- **`DELETE /api/mitra/files/{id}`** — remove an attachment that was never sent (`404` once part of a message).

### Settings: preferences, export, bulk chat delete  _(ADR 0038, #37)_
All require auth. `/api/settings/*` is never reachable by Mitra's `call_platform_api` tool.

- **`GET /api/settings/preferences`** — `{ chat: { platformAccess, sendOnEnter, showToolActivity, dictationLanguage, memory, adaptiveLearning, webSearch, richReplies }, display: { hideValuesByDefault }, shortcuts: { enabled } }`, always complete (defaults fill anything unset; `adaptiveLearning` defaults to `false`).
- **`PATCH /api/settings/preferences`** — send any subset; unknown groups/fields or wrong types → `422`. The `onboarding` group (`riskProfile`, `completed`, `dismissed`) is part of it.
- **`POST /api/onboarding`** _(ADR 0075, #306)_ — body `{ riskProfile?: 'conservative'|'balanced'|'aggressive', status?: 'completed'|'dismissed' }` (at least one; extra keys → `422`). Saves it and answers `{ riskProfile, completed, dismissed, holdings, hasAiKey, analystsQueued }`; `analystsQueued` is 0 without a saved AI key or with automatic analysts off.
- **`GET /api/settings/export`** _(ADR 0123)_ — everything you own as one compact, streamed JSON attachment (`version: 1`). Errors: `401`, `429` (5 per user per hour), `500`. A failure after streaming starts breaks the download. Stored API keys, token hashes and notification secrets are never included, and no field name matches `key|secret|token|hash|webhook`.
  - Portfolio: `holdings`, `purchaseDates`, `purchaseLots`, `bookedGains`, `cash`, `bullion`, `scenarios`, `conviction`, `tradeJournal`.
  - Watching: `alerts`, `wishlists`, `notifications`, `analysts`, `analystJournal`, `analystMemory`, `analystActivity`, `analystDispatches`, `analystUsage`, `agentRuns`, `chartOverlays`.
  - Notes and Mitra: `notes`, `insights`, `conversations` (with messages), `files` (base64), `memories`, `experience`, `skills`, `feedback`, `turnLedger`, `mitraActions`, `chatMessages`.
  - Advisor: `advisorPolicies`, `advisorMemos`, `advisorJournal`, `advisorBehaviour`, `advisorAcknowledgements`.
  - Account: `preferences`, `settings`, `programmaticAccess` (token names and dates only), `welcomeEmail`, `mailings`, `usage`.
- **`DELETE /api/mitra/conversations`** — deletes all of your Mitra conversations with their messages, files, feedback and turn ledger rows → `{ removed }`.

### `POST /api/portfolio-import/extract`  _(ADR 0022)_
- **Purpose:** Extract candidate holdings from an uploaded broker screenshot/XLSX/CSV/DOCX/PDF, match each against the company database, and diff against the caller's existing holdings. **Writes nothing** — this is the preview step.
- **Auth:** required. CSV/XLSX need no AI key (deterministic parsing); image/PDF/DOCX use the per-user key (`getUserAiConfig`, `400 no_ai_key` when none). `ai` rate-limit tier.
- **Request:** `multipart/form-data`, field `file` (≤10 MB). The content must match the file kind; a PDF may have up to 50 pages and an XLSX or DOCX may unpack to 30 MB.
- **Response:** `{ success, data, warnings, error }`; `warnings: string[]` says what was not read (a document over 20,000 characters). `data`: `ProposedChange[]` — each `{ tempId, extracted: {rawName, rawSymbol, quantity, avgPrice}, matchStatus: 'matched'|'ambiguous'|'unmatched'|'unavailable', matchedSymbol, matchedName, candidates: SearchResultOut[], action: 'create'|'update', existingHoldingId, before, after }`.
- **Errors:** `401`, `400 no_ai_key`, `422 {success:false, data:null, error:'unreadable'|'no_holdings_found', message}`, `429` rate limited. A company search that cannot be reached does not fail the request: the affected rows are `unavailable` (#907).

### `POST /api/portfolio-import/confirm`  _(ADR 0022)_
- **Purpose:** Commit the caller's explicitly approved subset of a `/extract` response. The only route that writes a Mitra-proposed portfolio change; no AI involvement.
- **Auth:** required. `ai` rate-limit tier.
- **Request:** `{ changes: [{ matchedSymbol, action: 'create'|'update', existingHoldingId, after: {quantity, avgPrice} }] }`, 1–100 items.
- **Response:** `data`: `{ succeeded: number, failedSymbols: string[] }`.
- **Errors:** `401`, `422` invalid body, `429` rate limited.

### `DELETE /api/ai/chat`  _(Phase 10a)_
- **Purpose:** Clear the caller's stored chat history and drop their `chat:<userId>` entry from the retrieval corpus.
- **Auth:** required.
- **Response:** `data`: `{ removed: <count> }`.
- **Errors:** `401` unauthenticated.

### `GET|POST /api/cron/stock-analysts`  _(Analyst Desk, ADR 0058 / 0062 — machine-to-machine)_
- **Purpose:** Gives every holding an analyst, builds pending dossiers (at most 4) and runs due end-of-day checks (at most 12). AI is called only for a new dossier or a material event, under the daily cap; a material event (news, filing, results, or a medium or high price move) also runs up to three web searches through the provider chain when Web search is on, and updates the analyst's memory (ADR 0113). A quiet check writes one activity record and calls nothing. An event already in the journal is not reported or paid for again (#748). On the hosted site, `.github/workflows/stock-analysts.yml` calls this every 20 minutes. A non-hosted process runs the same sweep for the user `local` when the app is up, including a catch-up after it was off. `LOCAL_AI_SCHEDULE=off` disables that runner.
- **Auth:** `CRON_SECRET` bearer, required in every environment (503 when unset). A non-hosted call only touches the user `local`.
- **Response:** `data` = `{ initiated, deferred, needsKey, errors, checked, journaled, quiet, skippedOff, requeued, stillDue, failures[] }`. `errors` is a count and `failures` lists them; `stillDue` is what the run left (#750).

- **Signed-in analyst endpoints** (session only, a personal access token is refused; bodies and codes are in `openapi.json`):
  - `GET /api/analysts` (roster, usage, activity) and `POST /api/analysts` (add a watcher).
  - `GET`, `PATCH`, `DELETE`, `POST /api/analysts/[symbol]` (dossier; pause, criteria and memory edits; remove; build now).
  - `POST /api/analysts/chat` (streamed chat), `GET|POST /api/analysts/dispatch` (morning brief and test email), `POST /api/analysts/retry` (re-queue stalled dossiers).
- **Notes** (#748): `POST /api/analysts` is rate limited on the AI tier (`429`); a memory edit through `PATCH /api/analysts/[symbol]` that cannot be saved because the memory keeps changing answers `500`. `POST /api/analysts` answers `404` for an unknown symbol and `502` when the data service does not answer (#1035); `POST /api/insights/ipo` does the same for its IPO list.

### `GET|POST /api/cron/analyst-dispatch`  _(Analyst Desk, ADR 0058 / 0062 — machine-to-machine)_
- **Purpose:** Rolls the last 24 hours of analyst journals into one morning brief per user, saved in the app and emailed when the user has email on. No AI call. One brief per user per India day; an email that failed is retried once by a later run that day (#748). Hosted: `.github/workflows/analyst-dispatch.yml` at 08:30 IST. Non-hosted: the same run for the user `local` when the app is up.
- **Auth:** `CRON_SECRET` bearer, required in every environment.
- **Response:** `data` = `{ users, sent, nothing, already, skippedOff, errors }`.

### `GET|POST /api/cron/index-corpus`  _(Phase 10a — on `phase-10-rag`, not yet in prod)_
- **Purpose:** Rebuild the shared retrieval corpus (ADR 0020): pull recent news + configured annual-report filings, chunk + locally embed, upsert into the `chunks` collection under `userId: null`, prune news past a retention window. Runs from `.github/workflows/index-corpus.yml` (every 2 h) and self-hosters' own schedulers.
- **Auth:** `CRON_SECRET` bearer (`authorizeCronOrSelfHost`). Without a secret it answers `503`, except on a self-hosted development run, which needs none.
- **Request:** `?indexesOnly=1` ensures the collection + Atlas Vector Search index and returns (self-host one-time setup); `?newsLimit=<n>` overrides how many recent news items are reconsidered.
- **Response:** `data`: `{ vectorIndex: 'created'|'exists'|'unavailable', news: { seen, changed, pruned }, filings: { seen, indexed, skipped }, errors: string[], ms }`.
- **Errors:** `401` bad token, `503` `CRON_SECRET` unconfigured (not a self-hosted development run), `500` if the run throws.
- **Note:** `vectorIndex: 'unavailable'` (non-Atlas MongoDB) is reported as a non-fatal error — writes still succeed; retrieval simply falls back until an Atlas cluster is used.

### `GET|POST /api/cron/status-check`  _(system status probe — machine-to-machine)_
- **Purpose:** Run real live probes against MarketMitra's dependencies (`getSystemStatus()`), updating today's UTC snapshot in `systemUptimeDays` and recording one `cron:status-check` event in `systemEvents`. Driven every 30 minutes by `.github/workflows/status-check.yml` (`48` real checks/day; no synthetic data).
- **Auth:** `CRON_SECRET` bearer required in every environment (`503` if unset, `401` on invalid bearer).
- **Response:** `data`: `{ checkedAt, overall, components[] }`; status `503` with the same body when `overall` is `down`.

### `GET /api/status`  _(system status/logs feature)_
- **Purpose:** Live health snapshot for MongoDB Atlas, the fundamentals API, the MCP tool registry, the Upstash rate limiter, and Clerk auth configuration — checked in real time on each request and returned (it records nothing: only the scheduled probe writes the 30-day sanitized daily snapshots in `systemUptimeDays`) alongside the sanitized latest event-log entry and 30-day `systemEvents` run history for each of the 3 crons (`status-check`, `evaluate-alerts`, `index-corpus`). Backs both the public `/status` page and the admin `/system` page.
- **Auth:** public. `detail` on a failing component and `history` incident notes use fixed generic phrases ("Not responding", HTTP status, or generic run failure), never underlying error text (#312); real errors go to the server log.
- **Response:** `data`: `{ checkedAt, overall: 'operational'|'degraded'|'down', components: [{ id, label, status, detail?, latencyMs? }], crons: [{ id, label, lastRun: PublicCronRun|null }], history: { days, endDate, components: UptimeService[], crons: UptimeService[], recent24h: { slots: 48, endSlotMs, components: UptimeService[], crons: UptimeService[] } }, version }`, where `PublicCronRun` projects `{ id, ts, level, source, durationMs? }` and omits raw `message`/`meta` (`#312`), and each daily bucket aggregates up to `48` half-hourly UTC probe slots. `overall` is the worst of MongoDB / fundamentals-api / MCP (the rate limiter and Clerk report `not_configured` in self-host without affecting `overall`).

### `GET /api/system/logs`
- **Purpose:** Paginated read of the `systemEvents` collection (30-day TTL) — written by the scheduled jobs (`status-check`, `evaluate-alerts`, `index-corpus` and others), usually one `info`/`warn`/`error` entry per run with a duration and a small `meta` summary, and by operator actions such as cost control changes.
- **Auth:** required.
- **Request:** `?level=info|warn|error`, `?source=<string>` (e.g. `cron:evaluate-alerts`), `?limit=<1-200>` (default 50), `?before=<ISO timestamp>` (pagination cursor — strictly-before).
- **Response:** `data`: `SystemEvent[]` — `{ id, ts, level, source, message, durationMs?, meta? }`, newest first.
- **Errors:** `401` unauthenticated.

### `GET|POST /api/settings/account`
- **Purpose:** Deactivate, schedule deletion of, or delete the signed-in user's account (ADR 0097, #535). `GET` returns `{ status: 'active'|'deactivated'|'pending_deletion', hosted, daysUntilDeletion, deleteAfter }`.
- **Auth:** the signed-in session only. The account acted on is always the session user; a body that names a user is a `400`. A personal access token is rejected (`403`, the path is under `/api/settings`).
- **Recent sign-in:** on hosted, `delete_now` and `schedule_deletion` answer `403` with `{ clerk_error }` unless the session was verified in the last 10 minutes; the browser verifies and retries ([ADR 0121](./decisions/0121-deleting-an-account-needs-a-recent-sign-in.md)).
- **Request (POST):** `{ "action": "deactivate" }`, `{ "action": "reactivate" }`, `{ "action": "schedule_deletion", "confirm": "DELETE" }` or `{ "action": "delete_now", "confirm": "DELETE" }`. Both deletions need the typed phrase.
- **Behaviour:** `deactivate` pauses the account and keeps all data (background work and tokens stop; the app shows a Reactivate page). `schedule_deletion` pauses it and erases it permanently after 30 days unless `reactivate` cancels. `delete_now` erases the user's documents in every per-user collection, then the sign-in account, and returns `{ status: 'deleted', erased }`. Self-hosted: only `delete_now`.
- **Errors:** `400` invalid body, wrong or missing confirmation, or an action not offered when self-hosted; `401` not signed in; `409` the change does not apply; `500` the deletion could not be completed (a retry is queued automatically).

### `POST /api/cron/account-purge`
- **Purpose:** Erase accounts whose 30-day deletion grace period has passed. Called daily by `.github/workflows/account-purge.yml`; emails the owner of each completed erasure and sends one reminder to accounts due within 7 days (ADR 0128); returns counts `{ due, purged, failed, reminded }`.
- **Auth:** bearer `CRON_SECRET` (`503` if unset, `401` on a bad bearer). GET and POST both accepted.

### `POST /api/cron/refresh-price-history`
- **Purpose:** Refresh stored price history for the stocks people hold, so a first view after a long gap shows recent history (#1073). Called daily by `.github/workflows/refresh-price-history.yml`.
- **Auth:** bearer `CRON_SECRET` (`503` if unset, except a self-host development run; `401` on a bad bearer). GET and POST both accepted.
- **Behaviour:** one data-service request per distinct held symbol, paused accounts left out (self-host: the local user only). Starts are 2 s apart (at most 30 a minute), none after 220 s, so up to 110 symbols a run; the next run carries on where this one stopped. Stops early on a `429`. Only the symbol is sent.
- **Response:** `{ held, refreshed, notUpdated, unknown, failed, remaining, rateLimited }`; `502` when attempts failed and none succeeded.

### `POST /api/system/client-errors`
- **Purpose:** An error screen reports what it caught, for the System log (#1026).
- **Auth:** any signed-in browser session (self-host: the local user). Personal access tokens are refused. Rate limited to 5 an hour per user where Upstash is set up, and at most 10 distinct browser errors are kept per hour.
- **Request:** strict JSON up to 4 KB: `{ name, message, path, boundary: 'app'|'root', digest? }`.
- **Behaviour:** the message is scrubbed and the path reduced to its route pattern before storing; repeats are counted in one entry per hour.
- **Response:** `202 { success: true, data: null }`. **Errors:** `400` invalid body, `401` not signed in, `429` rate limited.

### `POST /api/system/revalidate`
- **Purpose:** Clear the app's cache of data-service responses on demand (ADR 0096, #523), so a data fix shows without waiting for the 5-minute to 24-hour `revalidate` window. Expires tags with `revalidateTag(tag, { expire: 0 })`; the next request fetches fresh data.
- **Auth:** a signed-in **admin** (hosted: `ADMIN_USER_IDS`; self-host: the local user) **or** `Authorization: Bearer <CRON_SECRET>` (the `clear-data-cache` workflow: `gh workflow run clear-data-cache -f symbol=TCS`). Personal access tokens are rejected (`403`).
- **Request:** JSON, exactly one of `{ "symbol": "TCS" }` (preferred: every section of that company, nothing else) or `{ "tag": "<fundamentals|indices|ipos|news|funds|screener|sip>" }` (`fundamentals` = every data-service response; use sparingly). Anything else is `400`.
- **Response:** `{ success: true, data: { cleared: ["fundamentals:TCS"], note } }`. Each clear is logged as `system:revalidate` in the event log.
- **Errors:** `400` bad body, `401` not signed in or bad bearer, `403` not an admin or a PAT, `503` bearer call while `CRON_SECRET` is unset.
- **Limits:** clears the app cache only; it does not make the data service re-scrape, and it cannot read, write or delete data. Recipe: HANDOFF "Checking a data fix without waiting for the cache".

**Note:** the dashboard's stock/ratios/financials/shareholding/price/indices/quote/news data comes from `services/fundamentals-api` (a separate service, documented in its own `README.md` — see ADR 0011), consumed directly by Next.js Server Components rather than proxied through a `/api/*` route, since it's an already-documented service being consumed, not a new one MarketMitra is shipping. `/api/search` above is the one deliberate exception.

## MCP server — `/api/mcp` (Phase 9, ADR 0019)

The **supported interface for automated / agent access to public data.** A
stateless Streamable HTTP MCP server mounted in the Next app
(`src/app/api/mcp/route.ts` via `mcp-handler`), wrapping the same
`src/lib/dashboard/*` clients the dashboard uses. Tool logic lives in
`src/lib/mcp/tools.ts`; `src/lib/mcp/server.ts` registers it.

- **Endpoint:** `POST /api/mcp` (`GET` answers 405: the server is stateless and opens no stream) — client config `{ "url": "https://<host>/api/mcp" }`. Streamable HTTP (2025-era clients get the SDK's stateless fallback). No SSE, no sessions.
- **Auth:** none in v1 — all tools are read-only public data. Rate-limited (Phase 9 Part 2). Per-user tools (portfolio / alerts / settings) are explicitly deferred pending an MCP auth design.
- **Errors:** a tool that cannot reach its data answers with `isError: true`, never an empty result; `get_quote` and `get_company_fundamentals` name what they could not read in `unavailable`. A rate-limited request answers HTTP `429` with a JSON-RPC error (`code: -32000`, the request's `id`) and the usual `Retry-After` / `RateLimit-*` headers. A batch answers `400` (`-32600`).
- **Guardrail:** every tool result that touches market data carries a "public reference data, not investment advice" note; news carries "headline tone, not a signal"; IPO GMP carries "unofficial grey-market estimate".
- **Discovery:** `/llms.txt` (static, `public/llms.txt`) points agents here.

### Tools (v1)

| Tool | Input | Returns |
| --- | --- | --- |
| `search_symbols` | `{ query: string }` | `{ query, count, results: [{type,symbol,name}] }` — ≤15 matches across ~2,570 NSE equities + indices |
| `get_quote` | `{ symbols: string[1..25] }` | `{ count, quotes: QuoteOut[], missing: string[], note }` — unknown symbols reported in `missing`, never faked |
| `get_company_fundamentals` | `{ symbol: string, sections?: ("company"\|"quote"\|"ratios"\|"shareholding"\|"peers"\|"documents"\|"financials")[] }` | `{ symbol, found, company?, quote?, ratios?, shareholding?, peers?, documents?, financials?: {profit_and_loss,balance_sheet,cash_flow}, unavailable? }` — `found:false` with a hint when the symbol is unknown. As of ADR 0024 this also includes a live `quote`, and the same aggregation backs the plain REST `GET /api/stock/{ticker}` above |
| `get_price_history` | `{ symbol: string, period?: "1mo"\|"6mo"\|"1y"\|"5y" }` (default `1y`) | `{ symbol, period, count, points: PricePointOut[] }` — newest first |
| `get_news` | `{ symbols?: string[≤10], limit?: 1..50, cursor?: string }` (default limit 20) | `{ count, items: NewsItem[], next_cursor, note }` — omit `symbols` for the broad stream; `sentiment` = headline tone only |
| `list_ipos` | `{ status?: "upcoming"\|"open"\|"closed"\|"listed" }` | `{ count, ipos: Ipo[], note }` — GMP fields are an unofficial third-party estimate; `sub_qib` / `sub_nii` / `sub_snii` / `sub_bnii` / `sub_retail` are the latest category-wise subscription multiples (null when unknown) with `sub_as_of` |
| `get_market_indices` | `{}` | `{ count, indices: IndexQuoteOut[], note }` — NIFTY 50, SENSEX, NIFTY BANK, INDIA VIX |
| `run_screener` | `ScreenerFilters` (see [ADR 0025](./decisions/0025-screener-bulk-ingestion-and-shared-filter-schema.md), [0033](./decisions/0033-screener-hybrid-refresh-and-ranked-search.md)) — `<field>_min`/`<field>_max` for market cap/P-E/P-B/ROE/ROCE/dividend yield/debt-equity/sales & profit growth CAGR, plus `sector`/`industry`/`q`/`sort_by`/`order`/`limit` (at most 20 rows)/`offset` (rows to skip) | `{ count, results: CompactRow[≤20], truncated, appliedFilters, coverage?, hint?, note }` — `count` is the true total match count; compact rows use `market_cap_cr`, `roe_pct`, …; `coverage` appears when the screen uses scraped fundamentals A company with negative net worth has `debt_to_equity: null` and a `debt_to_equity_note`. |
| `get_screener_options` | `{ sector?: string }` | `{ sectors: {name, companies}[] }`, or with `sector` `{ industries: {name, companies}[] }` — the exact names `run_screener` accepts; a misspelled name silently matches nothing |
| `validate_ipo_metrics` | `{ subscription?: { qib, nii, retail, total, categories_as_of, total_as_of }, valuation?: { upper_price, post_issue_shares_cr, stated_market_cap_cr, revenue_cr, pat_cr, borrowings_cr, cash_cr, net_worth_cr, contingent_liabilities_cr } }` (numbers nullable) | `{ subscription: { status, min, max, reportable_total, flags } \| null, valuation: { post_issue_market_cap_cr, enterprise_value_cr, price_to_sales, ev_to_sales, pe, pe_label, contingent_liability_to_net_worth_pct } \| null, note }` — pure arithmetic for the `/ipo` skill: a Total outside the QIB/NII/Retail range or read on another day comes back as `reportable_total: null`; uncomputable cells are null, never guessed (#540) |

Field shapes (`QuoteOut`, `PricePointOut`, `NewsItem`, `Ipo`, `IndexQuoteOut`, …) are defined in `src/lib/dashboard/{fundamentalsApi,newsApi,iposApi}.ts` and documented in `services/fundamentals-api/README.md`. Any field can be null/empty when the free source chain came up short; every record carries `source_tier`.

<!--
Template for a new entry:

### `GET /api/<resource>`
- **Purpose:** <what it does>
- **Auth:** required (Clerk session) | public
- **Request:** <query params / body shape>
- **Response:** <shape of `data`>
- **Rate limits:** <if any>
- **Errors:** <notable error cases>
-->


## Personal access tokens (ADR 0053)

Hosted mode only; self-host is already open. Create, list and revoke tokens in Settings > Account, or with the browser-session-only
endpoints below. A token is shown once at creation and only its SHA-256 hash is stored.

- `GET /api/settings/tokens` — list your tokens (`id, name, scope, prefix, createdAt, expiresAt, lastUsedAt, status`); never the secret. Session only.
- `POST /api/settings/tokens` — body `{ name, scope?: "read", expiry?: "never"|"30d"|"90d"|"365d" }` (default 90d; `write` is refused with 422). Returns `201` with the plaintext `token` once; `409` at 10 active tokens. Session only.
- `DELETE /api/settings/tokens/{id}` — revoke, effective immediately. Session only.

Using a token: `Authorization: Bearer <token>`. Tokens are read-only and default deny ([ADR 0119](./decisions/0119-access-tokens-are-an-allow-list-of-reads.md)):
`GET`/`HEAD` on the owner's holdings, watchlists, alerts, notes, notifications, tax, cash, bullion, journal, conviction and
what-if scenarios, and on the public stock, screener, fund, news, market and status routes. Everything else is `403`: every
write, AI, insights, research, Mitra, analysts, Advisor, Settings, cron, system, MCP and any non-`/api` path. Rate limited per token.


## Stock brief (ADR 0054, ADR 0056)

- `GET /api/stock/{ticker}/candles?interval=1m|5m|15m|30m|1h|1d|1w|1mo[&last=N]` — candles for one timeframe (ADR 0069), oldest first; `last` (1 to 50) returns only the newest bars for live polling. Intraday `time` is epoch seconds shifted to IST as a string, daily, weekly and monthly `time` is the date. Response `data: { symbol, interval, bars[], pollMs, marketOpen }`. Public, read-only, Yahoo (delayed, unofficial).
- `GET /api/stock/{ticker}/sip-history` — 10-year daily split/bonus-adjusted closing prices (excluding dividend deflation) for `{ticker}` (with NSE SME `-SM`/`-ST` fallback) alongside Nifty 50 (`^NSEI`) closes for whole-share Stock SIP simulation (#461, ADR 0088). Public, read-only, TTL-cached; returns `{ symbol, resolvedSymbol, points: [{ date, close }], benchmark: [{ date, close }] }`.
- `GET /api/stock/{ticker}/live` — one live quote for the page header: `data: { symbol, price, prevClose, changePct, asOf, pollMs, marketOpen }`. The `candles`, `sip-history` and `live` routes answer 404 `unknown_symbol` for anything that is not a listed company or tracked index.
- `GET /api/insights/chart-overlay?symbol&interval` — the signed-in user's saved AI Auto-Charts for that stock and timeframe, newest first (`data: { runs[] }`, ADR 0071). A saved trade setup is returned only while the caller is in unrestricted mode now. `POST /api/insights/chart-overlay` — body `{ symbol, interval? }` (`interval` 1m, 5m, 15m, 1h or 1d, default 1d). Generates a new AI Auto-Chart with the caller's own AI key (`no_ai_key` 400 if none), saves it beside the earlier ones (latest 10 kept) and returns it as `data: { run, saved? }`; `run` is `{ id, symbol, interval, mode, overlay: { levels[{kind,price,label}], trendlines[{a,b}], indicators[], setup?, setupNote? }, model, lastClose, createdAt }`. `setup` (direction, entry, stop, target, riskReward, stopPct, targetPct, entryType `now|pullback|retest`, lastClose) is planned by the server, not taken from the model, and exists only in unrestricted mode (a local install or a hosted admin, ADR 0068, 0070). `DELETE /api/insights/chart-overlay/{id}` — removes one of your saved runs (404 for anyone else's).
- `POST /api/insights/stock-brief` — body `{ symbol, force? }`. Up to five points (`quality`, `growth`, `valuation`, `ownership`, `risk`), each `{ key, signal: strength|neutral|concern, text }`, written from computed figures (ROCE/ROE, debt/equity, free cash flow, CAGRs, peer-median P/E, promoter/FII/DII change, headline tone, distance from the 52-week high and 200-day average) with the caller's own AI key (`no_ai_key` 400 if none). Cached 12 h per user, symbol and mode. Response `data: { brief: { points[], valuation?, entry? }, mode, generatedAt }`; `valuation` / `entry` appear only in unrestricted mode, which exists only on local / self-host instances and for hosted admins (`ADMIN_USER_IDS`, ADR 0070), and is off by default. The figures themselves are shown on the stock page without calling this endpoint.
- `POST /api/insights/stock` — body `{ symbol, force? }`. A longer, neutral prose read of one company's public fundamentals, written with the caller's own AI key (`no_ai_key` 400 if none). Cached 24 h per user, symbol and prompt mode (switching the mode never serves a stale answer); `force: true` regenerates. Response `data: { content, model, generatedAt }` (`content` is markdown text), `meta: { cached }`. Errors: `401` not signed in, `422` invalid body, `400` `no_ai_key`, `502` the symbol's data could not be loaded or the model failed, `429` rate limited (`ai` tier). **REST only, with no UI by design:** the stock page dropped its "Longer AI read" in #152 and uses `stock-brief` above (ADR 0056); this route is not an MCP tool and Mitra chat cannot call it (chat issues only GETs, ADR 0036). It is kept as a documented endpoint for other API consumers; do not remove it as unused, because that would be a breaking API change.

## Structured widget briefs (ADR 0057)

`POST /api/insights/portfolio` (dashboard), `/api/insights/market`, `/api/insights/news` and `/api/insights/ipo` now return `data.content` as JSON, `{ "items": [{ "key", "tone", "text" }] }`, instead of a paragraph. Keys: dashboard `return` / `exposure` / `risk`; market `breadth` / `leaders` / `catalyst`; news `earnings` / `macro` / `sector`; IPO `listing` / `offer` / `business` / `risk` (plus `listingcall` / `longterm`, only in an unrestricted brief, [0073](./decisions/0073-ipo-brief-research-and-unrestricted-verdict.md)). `tone` is `positive`, `neutral` or `warning`. The figures are computed on the server and given to the model; a `[TICKER]` tag appears only for a ticker present in the data. Older cached prose briefs are ignored and regenerated on request.

### Mitra memory (#402, ADR 0083)

- **`GET /api/mitra/memories`** - what Mitra remembers about the caller, newest first.
- **`POST /api/mitra/memories`** `{ text, kind? }` - add a memory the user writes (4 to 300 characters; identity, bank and login details are refused with 422; 409 when 100 are stored).
- **`DELETE /api/mitra/memories`** - forget everything.
- **`PATCH /api/mitra/memories/{id}`** `{ text, kind? }` and **`DELETE /api/mitra/memories/{id}`** - edit or forget one.

### Mitra adaptive experience (#480, ADR 0090)

Blocked from Mitra's `call_platform_api` under `/api/mitra/*`. Auth required (`401` anonymously).

- **`GET /api/mitra/experience`** — `{ items, reflectionsToday, dailyCap }` (`dailyCap = 5`) listing up to `25` learned workflow/tool/formatting habits for the caller plus today's UTC reflection call count.
- **`POST /api/mitra/experience`** `{ scope?: "workflow"|"tool"|"format", trigger, rule }` — add or merge a manual rule (`422` when safety-screened/invalid, `409` at 25 rules; `201` new / `200` merged duplicate).
- **`DELETE /api/mitra/experience`** — reset (`{ removed }`) all learned habits for the caller.
- **`PATCH /api/mitra/experience/{id}`** `{ scope?, trigger?, rule?, status?: "active"|"paused" }` and **`DELETE /api/mitra/experience/{id}`** — pause, resume, edit, or delete one habit (`404` if missing/not owned, `422` if invalid/unsafe).

## Multi-key AI provider vault (#493)

Browser-session only (blocked for personal access tokens under `/api/settings/*`). Keys are encrypted at rest with `SETTINGS_ENC_KEY` (AES-256-GCM) and never returned in responses or exports. A key saved under an encryption key the server no longer has reads with status `undecryptable` and should be replaced (ADR 0118).

- `GET /api/settings/ai/keys` — list all saved credentials (`id, provider, label, maskedKey, model, priority, isEnabled, status, cooldownUntil, lastError, requestCountToday, lastUsedAt`), ordered by priority, transparently migrating any legacy single key from `userSettings`.
- `POST /api/settings/ai/keys` — `{ provider, label?, apiKey, model? }`; validates with a live call before storing (`201` with masked key view, `400` if rejected, `503` without `SETTINGS_ENC_KEY`).
- `PATCH /api/settings/ai/keys` — `{ orderedIds: string[] }`; reorders key priorities `1..N`.
- `PATCH /api/settings/ai/keys/{id}` — updates `label`, `model`, `isEnabled`, `priority`, `clearCooldown`, or replaces `apiKey` (validated live before saving).
- `DELETE /api/settings/ai/keys/{id}` — removes a single credential from the vault.
- `POST /api/settings/ai/keys/{id}/test` — runs a minimal live check for one stored credential, updates its health flags, and returns `{ provider, model, latencyMs, view }`.
- `POST /api/insights/news-tone` — `{ items: [{ id, title, summary? }] }` (1 to 30) in; `{ tones: [{ id, sentiment, confidence }], requested }` out, scored with `gemini-decision-2` and the signed-in user's own Gemini key; unsure headlines are left out; `422 no_gemini_key` without a key (#561, ADR 0104).
- `POST /api/mitra/speech` — `{ text }` (1 to 800 characters; the client sends a reply in pieces) in, audio bytes out (`audio/mpeg` or `audio/wav`, `X-Speech-Provider` header) using the signed-in user's saved Gemini, Sarvam or OpenAI key and their Listen voice and reply-language preferences; `422 no_voice` when no saved key can speak (#560, ADR 0103).
- `GET /api/mitra/models` — returns `{ hasKeys, groups }` across the signed-in user's enabled, non-invalid BYO API keys for the Mitra Chat `Auto` + manual model selector pill (#494).

### Mitra skills (`SKILL.md` engine, #495)

- `GET /api/mitra/skills` — returns all 10 built-in financial skills merged with the user's custom skills, overrides, enabled states, and version histories.
- `POST /api/mitra/skills` — creates or imports a custom `SKILL.md` skill (`{ markdown }` or structured fields), enforcing schema and SEBI/security safety checks (`201`, `422` on safety/format rejection).
- `PATCH /api/mitra/skills/{name}` — updates skill instructions/metadata (archiving the prior version in `versions[]`) or toggles `enabled`.
- `DELETE /api/mitra/skills/{name}` — deletes a custom skill or resets a customized built-in skill back to default.
- `POST /api/mitra/skills/{name}/rollback` — rolls back a skill to a previous version snapshot (`{ version? }`).

## Public changelog (#488, ADR 0061)

- **`GET /api/changelog`** *(public, no auth)* — parses root `CHANGELOG.md` (Keep a Changelog 1.1.0) into `{ currentVersion, totalReleases, totalEntries, unreleasedCount, releases }` inside the standard `{ success, data, error }` envelope. Optional query params: `version` (e.g. `0.6.0`, `v0.6.0`, or `unreleased`; `404` if missing), `category` (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, or `Security`, case-insensitive; `400` if invalid), and `q` (case-insensitive substring match over descriptions, categories, versions, dates, and issue/PR refs). Backs the public `/changelog` page.

## Costs and limits (#577)

- `GET` / `PATCH /api/system/costs`: admin session only.
- `GET /api/system/users`: admin session only, hosted only. Joined, active, AI-key, feature-use and preference figures plus a people table, as counts and dates derived from Clerk and our own collections (never content or key text). `?format=csv` downloads the whole people table; `?refresh=1` skips the five-minute cache.
- `GET /api/settings/usage`: your own model calls and tokens over 30 days.
- `GET /api/cost-controls/operator-ai`: public `{ allowed }`, asked by the data service.

