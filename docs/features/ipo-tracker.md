# IPO tracker

## 1. Summary and status table

The IPO tracker lists Indian mainboard and SME issues with their calendar (dates, price band, lot size, issue size), subscription, grey-market premium (GMP) and, per issue, a category-wise subscription and allotment-odds view. The page at `/ipos` groups issues into three tabs (Live and upcoming, Closed, Recently listed). `/ipos` reads the list from `services/fundamentals-api`, which serves rows from Postgres (`ipos` table) and refreshes them lazily from two public pages when the rows are more than an hour old. A GitHub Actions job every two hours does the same refresh headlessly and writes the rows back.

Around the list, the same IPO records feed: a per-issue AI brief (shared and guarded, or per-user and unrestricted for admins and local installs), a pre-generation sweep for open and upcoming issues, per-IPO and standing IPO-watch alerts, an IPO entry on the conviction board, the daily market digest (open issues only), and the Mitra chat tools `list_ipos`, `validate_ipo_metrics` (deterministic IPO arithmetic), `find_ipo_pages`, and the `/ipo` skill.

Every figure comes from the stored record. Nothing is fetched on a request except the lazy refresh on `GET /ipos`. GMP is an unofficial grey-market estimate from third-party trackers, and every surface that shows it says so. Missing values are shown as a dash or left out, never as zero.

| Item | Value |
| --- | --- |
| Owner area | Pages and components: `src/app/(app)/ipos`, `src/components/ipos`. Logic: `src/lib/ipo`, `src/lib/dashboard/ipo*.ts`, `src/lib/dashboard/iposApi.ts`. AI: `src/app/api/insights/ipo`, `src/app/api/cron/ipo-briefs`, `src/lib/ai/ipoBrief*.ts`, `src/lib/ai/ipoBriefSweep.ts`. Alerts and conviction: `src/lib/alerts/ipoAlerts.ts`, `src/lib/conviction/ipoEntry.ts`. Service: `services/fundamentals-api/app/api/routes/ipos.py`, `app/services/ipo_service.py`, `app/ingestion/tier3_ipo_scraper/` (`scraper.py`, `gmp.py`, `subscription.py`), `scripts/refresh_ipos.py`. Workflows: `.github/workflows/refresh-ipos.yml`, `ipo-briefs.yml`. |
| ADRs | [0017](../decisions/0017-ipo-tracker-gmp-scope.md) (scope, lazy refresh, ToS position), [0046](../decisions/0046-ipo-tracker-cards.md) (cards and filter bar), [0073](../decisions/0073-ipo-brief-research-and-unrestricted-verdict.md) (brief research, per-user verdict item), [0074](../decisions/0074-ipo-category-subscription-and-odds.md) (category subscription and odds), [0098](../decisions/0098-ipos-on-the-conviction-board.md) (conviction board), [0099](../decisions/0099-find-ipo-pages-without-a-search-key.md) (`find_ipo_pages`), [0109](../decisions/0109-ipo-gmp-from-ipomarket.md) (GMP source) |
| Issue | [#695](https://github.com/AnkushGitRepo/marketmitra/issues/695) |
| Last reviewed | 2026-12-24, read from code. No database, network, test or environment calls were made for this page. Migrations and the live Cloud Scheduler job were not inspected. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| List page with three tabs, type filter, paging (10, 20 or 50) and URL state | Built (`ipoFilters.ts`, `IposPageClient.tsx`). |
| IPO detail (`IpoDetails`) with dates, GMP, subscription, timeline | Built. |
| GMP (grey market) from ipomarket.in, with an InvestorGain fallback path for other fields | Built (ADR 0109). Unofficial. No freshness indicator. |
| Category-wise subscription (QIB, NII, sNII, bNII, retail) | Built (ADR 0074). Read from each open or closed issue's subscription page. |
| Allotment odds and minimum application per category | Built. Labelled estimates. |
| Verified metrics (subscription consistency, valuation maths) for Mitra and MCP | Built (`src/lib/ipo/verifiedMetrics.ts`). One label bug, see section 12. |
| AI brief per IPO: shared guarded, or per-user unrestricted | Built (ADR 0073). Cached 12 hours. |
| Pre-generated shared briefs for open and upcoming issues | Built (`/api/cron/ipo-briefs`). Scheduler config exists; live job not verified. |
| Per-IPO alerts (opens, last day, allotment or listing, GMP threshold) and one standing IPO watch | Built. Fire once per key. |
| IPO entry on the conviction board | Built (ADR 0098). No price target. |
| Daily digest IPO lines | Built, open issues only, at most three lines. |
| Mitra `list_ipos`, `validate_ipo_metrics`, `find_ipo_pages`, `/ipo` skill | Built (ADR 0099 for the page finder). |
| Freshness or stale-GMP warning in the UI | Not built. The GMP date is shown on the detail page only. |
| Upcoming issues in the digest | Not built. The digest reads `getIpos('open')` only. |
| Allotment status lookup from the registrar | Not in the code read for this page. |

## 2. Goals and non-goals

Goals (as implemented):

- One record per issue, keyed on `slug` (unique in `ipos`). A refresh updates the record in place (`ipo_service.py`, `_upsert`).
- A figure the source does not give is not shown as zero. The helpers return a dash or drop the tile (`ipoView.ts`, `ipoBriefFacts.ts`), and the brief prompt says "not available" (`briefPrompts.ts`).
- GMP is always labelled "unofficial" wherever it appears (`scraper.py` and `gmp.py` headers, `buildIpoBriefPrompt`, the MCP tool description).
- Odds are estimates from the subscription multiple, labelled as estimates on the card (`ipoCategoryView.ts`, `oddsText`).
- Every AI surface is guarded by default. Unrestricted verdict items exist only for admins on hosted and for the local user on self-host (ADR 0073, 0054, 0070).

Non-goals (as implemented today):

- No investment advice. Briefs carry no verdict items in guarded mode (`ipoBrief.ts:75-76`, `dropItemKeys`).
- No price feed after listing. The tracker stops at the listing date and its rows are pruned 10 days later.
- No registrar allotment lookup and no bidding or application flow. The page links to the source (`source_url`).
- No per-user IPO data. The `ipos` table is shared; only alerts, conviction entries and per-user brief cache rows are per user.

## 3. User flows

**Browse (`/ipos`).** `page.tsx` is server-rendered per request (`force-dynamic`). It calls `getIpos()` (all statuses; the stored status is re-derived from the dates on every read, `getIposOrNull`, #770, and the upstream `?status=` filter is no longer used), reads the viewer's IPO watch (`getIpoWatch`, signed-in only) and the cached briefs for every slug (`getCachedIpoBriefs`). `IposPageClient` filters on the client. The default tab is the first with issues (`defaultGroup`, `ipoFilters.ts:116`). The URL holds `group`, `type`, `size` and `page` (`parseIpoQuery`, `ipoQueryString`). Legacy `?status=` links still land on the right tab (`LEGACY_STATUS`, `ipoFilters.ts:148`).

**Read an issue.** `IpoCard` shows the status pill (`ipoBadge`), the GMP pill (`gmpView`), the subscription and the minimum application. `IpoDetails` adds the timeline (`timeline`, `ipoView.ts:155`), the category breakdown (`IpoCategoryOdds`, from `ipoCategoryView`), the brief and the "GMP updated" date (`IpoDetails.tsx:78-79`).

**Get an AI brief.** The brief panel posts `{ slug, force? }` to `/api/insights/ipo` (`IpoDetails.tsx:103`). The route requires a session, uses the caller's AI key with a fallback to the deployment key (`allowEnv: true`, `route.ts:27`), refuses an issue without a price or size (422), and returns the cached brief unless `force` is set. `force` is honoured only when the call is billed to the caller's own key, never the deployment's (#695, section 8). A brief for an issue already in the cache is returned at no model cost.

**Set an alert.** From a row, `IpoDetails` or `IposPageClient` posts to `/api/alerts` (`IpoDetails.tsx:42`, `IposPageClient.tsx:70`). A per-IPO alert has one trigger (`opens`, `last_day`, `allotment_listing` or `gmp_threshold`). The standing IPO watch has a set of triggers and an optional GMP percentage, and applies to mainboard only or to all types.

**Add to the conviction board.** An IPO is added by slug. When the data service does not answer, adding answers 502 (not 404); an entry already on the board can still be edited (#1039). Its one alert is chosen from its status (section 5), and the alert is kept as it is once made (`conviction/store.ts:128-143`).

**Mitra.** Chat can call `list_ipos` (filtered by status), `validate_ipo_metrics` (arithmetic only) and `find_ipo_pages` (broker pages for a company name). The `/ipo` slash command loads the `ipo-rhp-analyzer` skill (section 8).

**Digest.** Once each weekday morning the digest lists up to three open issues, and its summary counts them (`mailings/digest.ts:10`, `:76-80`).

## 4. Architecture

Component view. Solid boxes are code paths. External sources are their own nodes.

```mermaid
flowchart LR
  Browser["Browser"]
  Sched["Cloud Scheduler: marketmitra-ipo-briefs (30 3-15/2 UTC)"]
  Gha["GitHub Actions: refresh-ipos.yml (every 2 h, 03-15 UTC)"]
  GhaB["GitHub Actions: ipo-briefs.yml (manual only)"]

  subgraph Next["Next.js app"]
    Page["(app)/ipos page.tsx and IposPageClient"]
    Comps["components/ipos: IpoCard, IpoDetails, IpoCategoryOdds, IpoBriefVisual, IpoFilterBar, IpoTimeline"]
    Pure["lib/dashboard: iposApi, ipoView, ipoFilters, ipoCategoryView, ipoAllotmentOdds, ipoBriefFacts"]
    Verified["lib/ipo/verifiedMetrics"]
    ApiBrief["api/insights/ipo (POST, session)"]
    ApiCron["api/cron/ipo-briefs (GET and POST, CRON_SECRET)"]
    Brief["lib/ai: ipoBrief, briefPrompts, ipoBriefCache, ipoBriefSweep"]
    Alerts["lib/alerts: ipoAlerts, evaluate (cron)"]
    Conv["lib/conviction: ipoEntry, store"]
    Digest["lib/mailings/digest (send-digest cron)"]
    Mitra["Mitra chat and MCP: list_ipos, validate_ipo_metrics, find_ipo_pages, /ipo skill"]
  end

  subgraph FA["services/fundamentals-api (FastAPI)"]
    Routes["routes/ipos.py: GET /ipos, POST /ipos/ingest"]
    Svc["services/ipo_service.py (upsert, prune, lazy refresh)"]
    Scraper["tier3 scraper.py (calendar parse, fetch_ipo_list)"]
    Gmp["tier3 gmp.py (ipomarket parse and merge)"]
    Sub["tier3 subscription.py (bid table parse)"]
    Script["scripts/refresh_ipos.py"]
  end

  Pg[("Postgres: ipos")]
  InvG["investorgain.com: report and subscription pages"]
  Ipom["ipomarket.in/gmp"]
  Brokers["Broker IPO pages (7 hosts, ADR 0099)"]
  AI["AI provider (user key, or deployment key)"]

  Browser --> Page
  Page --> Comps
  Page --> Pure
  Comps --> Pure
  Page -->|"getIpos()"| Routes
  Page -->|"getCachedIpoBriefs"| Brief
  ApiBrief --> Brief
  ApiBrief -->|"getIposOrNull()"| Routes
  ApiCron --> Brief
  ApiCron -->|"getIpos()"| Routes
  Brief --> AI
  Mitra --> Verified
  Mitra -->|"list_ipos"| Routes
  Mitra -->|"find_ipo_pages, fetch_page"| Brokers
  Alerts -->|"getIpos()"| Routes
  Conv -->|"getIpos()"| Routes
  Digest -->|"getIpos('open')"| Routes
  Sched -->|"POST, bearer"| ApiCron
  Gha --> Script
  GhaB -->|"POST, bearer"| ApiCron
  Script --> Scraper
  Script --> Gmp
  Script --> Sub
  Script -->|"POST /ipos/ingest, bearer"| Routes
  Routes --> Svc
  Svc -->|"stale read: fetch_ipo_list"| Scraper
  Svc -->|"stale read: fetch_gmp_entries"| Gmp
  Scraper --> InvG
  Gmp --> Ipom
  Script --> InvG
  Script --> Ipom
  Svc --> Pg
```

Main-request sequence: a page load of `/ipos`, including a stale read that refreshes the rows.

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant P as ipos page.tsx (server)
  participant API as lib/dashboard/iposApi.ts
  participant F as fundamentals-api GET /ipos
  participant DB as Postgres ipos
  participant S as scraper and gmp
  participant SRC as investorgain and ipomarket

  U->>P: GET /ipos (hosted: sign-in required by proxy.ts)
  P->>API: getIpos() (Next cache revalidate 600 s)
  API->>F: GET /ipos (no auth header)
  F->>DB: max(fetched_at)
  alt newest row older than ipo_cache_ttl_minutes (60)
    F->>S: fetch_ipo_list() (plain GET)
    S->>SRC: GET report page
    S->>SRC: GET ipomarket.in/gmp
    S-->>F: rows with GMP, or [] on any failure
    opt rows not empty
      F->>DB: upsert on slug, prune listed older than 10 days
    end
  end
  F->>DB: select (optional status filter)
  DB-->>F: rows, sorted open, upcoming, closed, listed
  F-->>API: JSON list (or 5xx)
  API-->>P: list, or [] on any failure
  P->>P: getCachedIpoBriefs(slugs)
  P-->>U: HTML with IposPageClient (filters run in the browser)
```

State diagram: the lifecycle of one issue. The source status comes from `scraper.py` (`_derive_status`). The UI phase comes from the dates, so the page is right when the source lags (`ipoFilters.ts:41-50`).

```mermaid
stateDiagram-v2
  [*] --> Upcoming: scraper sets upcoming (open date ahead, or no dates)
  Upcoming --> Open: open date reached (source status, or UI phase when dates agree)
  Open --> Closed: close date passed (source, or UI phase)
  Closed --> Allotted: allotment date passed (UI phase only, not stored)
  Allotted --> Listed: listing date reached
  Closed --> Listed: listing date reached (source status "L@" or listing date)
  Listed --> Pruned: listing date plus ipo_listed_retention_days (10) passed
  Pruned --> [*]: row deleted by ingest_ipos
```

State diagram: the data refresh. The rows are served from Postgres and rewritten at most once an hour by a read, or every two hours by the GitHub job.

```mermaid
stateDiagram-v2
  [*] --> Fresh: rows written (fetched_at set to now)
  Fresh --> Fresh: GET within ipo_cache_ttl_minutes (60), served from DB
  Fresh --> Stale: 60 minutes pass with no write
  Stale --> Refreshing: any GET (no lock, so concurrent reads all refresh)
  Refreshing --> Fresh: rows parsed, upsert and prune commit
  Refreshing --> Stale: fetch empty or failed, stored rows served unchanged, next GET retries
  Fresh --> Fresh: refresh-ipos.yml every 2 h POSTs to /ipos/ingest
  Fresh --> Fresh: a failed GMP fetch keeps stored GMP (gmp.py merge, no GMP keys)
```

## 5. Domain rules

**Dates.** Calendar dates are IST civil dates. The scraper takes "today" as `ist_today()` (`scraper.py:34-36`) and infers the year for a bare "10-Sep" within six months of today (`_parse_dmon`, `scraper.py:63-83`).

**Source status (scraper).** `_derive_status` (`scraper.py`): `listed` when the name carries "L@", the listing date has passed, or it is listing day and 10:00 IST has come (#696); `closed` when the close date is before today; `open` when open and close bracket today; otherwise `upcoming`. An issue with no dates is `upcoming`, and the code has a redundant second branch for that case (line 111-113).

**Read-time status.** `GET /ipos` and the app both move a stored status forwards from the dates on every read, never backwards (#696).

**UI phase.** `ipoPhase` (`ipoFilters.ts:41-50`): an open or upcoming issue past its close date is `closed`; an upcoming issue inside its window is `open`; a closed issue whose listing date has passed is `listed`; a closed issue whose allotment date has passed is `allotted`. Groups: `live` (open or upcoming), `closed` (closed or allotted), `listed`. Sort order: open issues first, closing soonest; then upcoming by open date. Closed and listed newest first.

**Pills.** `ipoBadge` (`ipoView.ts:55-75`): "Closes today" on the last day; "Closes tomorrow" or "Closes in N days" within two days (`CLOSING_SOON_DAYS`, `ipoView.ts:12`); "Opens tomorrow" or "Opens in N days" for upcoming.

**Zero means unknown.** `known()` treats zero and negative values as missing (`ipoView.ts:31-34`), because the source uses zero for a price or size not yet announced. The minimum investment is price times lot size, rounded, and null unless both are known (`minInvestment`, `ipoView.ts:127-131`).

**GMP tone.** `gmpView` (`ipoView.ts:85-93`): no figure shows "GMP: awaiting data" (never zero). Negative is `loss`; zero is `flat`; a percentage of at least 20 (`HOT_GMP_PCT`, `ipoView.ts:10`) is `hot`; any other positive is `gain`.

**GMP matching (ipomarket).** A row matches when the company name (lower case, with the words ipo, sme, ltd, limited, invit removed) and the upper price of the band match (`gmp.py`). An open or upcoming row with no price yet matches on the name alone when that name is unique on both sides (#696); a revised price band still does not match. An unmatched row gets no GMP keys, so the stored GMP is kept. A matched row clears the stored day range (`gmp_low`, `gmp_high`) because the source gives none.

**Subscription.** The overall figure is the report's `subscription_times`. The category multiples (`sub_qib`, `sub_nii`, `sub_snii`, `sub_bnii`, `sub_retail`) come from the subscription page's latest bidding day (`subscription.py:82-104`). A dash in that row is stored as unknown, not zero. The subscription page's total (`sub_total`) is parsed for checking and not stored.

**Allotment odds (ADR 0074).** `ipoAllotmentOdds.ts` (header comment, lines 5-13):
- Retail and small NII (sNII): when oversubscribed, shares go by a draw. The chance of one allotment is `min(1, 1 / subscription)`. Kind `chance`.
- Big NII (bNII): allotted in proportion to the bid. The share of the bid allotted is `min(1, 1 / subscription)`. Kind `share`, never ranked against the draws.
- A category not oversubscribed gets everything it bid for (value 1, shown as "Full allotment").
- SME issues get no odds (`hasOddsModel`, #770): only their subscription multiples are shown, and the card and the AI brief prompt say odds are not estimated. Modelling the SME rules is open.
- Retail is unavailable when one lot is above the ₹2 lakh limit (#770). A chance under 0.5% is shown as "<1%", not 0% (#770).
- The application bands use ₹2 lakh (`RETAIL_LIMIT`) and ₹10 lakh (`SNII_LIMIT`). Retail is 1 lot up to the ₹2 lakh limit. sNII starts one lot above it. bNII starts one lot above the ₹10 lakh limit.
- The best draw category is sNII only if its chance is strictly higher than retail's (`bestChance`, line 79).
- A category with an unknown multiple is left out, and the card shows a dash.
- The estimate ignores the actual quota split and the number of lots applied for. The source file says so.

**Verified metrics (`src/lib/ipo/verifiedMetrics.ts`).** Used by the MCP tool and the Mitra `/ipo` skill, so the model does not do the arithmetic itself.
- Subscription (`checkSubscription`, lines 90-133): all three of QIB, NII and retail must be present, else `insufficient_data`. The category timestamps and the total's timestamp must be the same day, else `timestamp_mismatch`. The total must sit between the lowest and highest category multiple, with a tolerance of 0.005, else `corrupted_total` and no total is reported.
- Valuation (`computeValuation`, lines 143-164): market cap is upper price times post-issue shares (crore), or the stated market cap when the shares are missing. EV is market cap plus borrowings minus cash. Price to sales and EV to sales use revenue. P/E is market cap over PAT, only when PAT is positive. Contingent liabilities are shown as a percentage of net worth.
- Every output is rounded to two decimals, and anything uncomputable is null.

**Brief spec.** Four guarded items: `listing`, `offer`, `business`, `risk` (`briefSpecs.ts`, `IPO_SPEC`). Three more are written only in unrestricted mode: `listingcall`, `longterm`, `strategy` (`IPO_VERDICT_KEYS`). A guarded brief drops them even if the model writes them (`ipoBrief.ts:75-76`).

**Brief cache.** The key is the slug, plus the user id for an unrestricted brief (`ipoBriefCacheKey`). TTL 12 hours (`ipoBrief.ts:15`). The input hash (version 4) buckets GMP percentage to 5 points and floors the overall subscription, so a small tick does not create a new brief (`ipoBrief.ts:46-61`).

**Alerts (`ipoAlerts.ts`).**
- Per-IPO: `opens` fires while bidding is on (from the open date until the day before the close date), `last_day` on the close date, `allotment_listing` on either date, or the day after it when that day was missed, the alert's settings were older than that day and it has not fired since. A late message gives the date, never "today" (ADR 0017 amendment, #696). `gmp_threshold` compares the signed GMP percentage, or the signed GMP, with the threshold, so a discount never fires (#770; the list says "premium >= N%"). The watch's own GMP trigger is stricter (#695): it needs an open or upcoming issue and a premium at or above the threshold, and does not fire for closed or listed issues or discounts. It returns null (skip) when the IPO is missing or the figure is unknown, and never fires on missing data.
- Watch: one per user. Keys are `<slug>:<subkey>`, so an event fires once. Saving the watch keeps the keys; only the `:gmp` keys are dropped when its level changes. Keys for IPOs that left the list are dropped. Mainboard-only watches skip SME issues.

**Conviction board (ADR 0098).** The IPO's one alert: upcoming maps to `opens`, open to `last_day`, closed to `allotment_listing`, listed to none (`ipoBoardTrigger`, `ipoEntry.ts:10-21`). An IPO has no price target or P/E level (`schema.ts:46-47`). The slug is stored in lower case.

**Digest.** Up to three open issues (`MAX_IPOS = 3`, `digest.ts:10`), each shown as mainboard or SME. The summary counts open issues.

**Mitra arithmetic and page finder.** `find_ipo_pages` builds candidate addresses from the company name on seven broker hosts, keeps only the pages that open and mention the first word of the name, and is limited per reply (ADR 0099 says two lookups of about seven pages each; the constant `MAX_IPO_LOOKUPS` was not read).

## 6. API reference

Routes that serve the IPO tracker. The fundamentals-api routes are internal (called by the Next app or the CI job, not the public API surface). The public Next routes are checked against `public/openapi.json`.

| Method and path | Auth | Responses (from code) | In openapi.json | Notes |
| --- | --- | --- | --- | --- |
| `GET /ipos` (fundamentals-api, `routes/ipos.py:51`) | none | 200 list of `IpoOut`; 422 for an invalid `status` | not listed (internal) | `status` is one of upcoming, open, closed, listed. May trigger a lazy refresh and a database write (section 12). |
| `POST /ipos/ingest` (fundamentals-api, `routes/ipos.py:64`) | bearer `IPO_INGEST_TOKEN` | 200 `{ingested, total}`; 401 wrong token; 503 token unset | not listed (internal) | Body `{rows: list of dict}`. No row cap or size gate. Rows are not validated (section 12). |
| The `/ipos` page | session in hosted mode (`proxy.ts`, protected list) | 200 HTML | not an API | Calls `getIpos()` directly. There is no `/api/ipos` route in the code or in openapi. |
| `POST /api/insights/ipo` | session | 200 `{success, data, meta: {cached}}`; 400 `no_ai_key`; 401; 404 issue not in list; 422 not enough data or bad body; 429; 502 data service did not answer (#1035) or generation failed | yes, listing 200, 400, 401, 404, 422, 429, 502 | Body `{slug, force?}`. The openapi description first says "Body `{ force? }`", then "`{ slug, force? }` for an IPO"; the request schema requires `slug`, which matches the code. |
| `GET` and `POST /api/cron/ipo-briefs` | bearer `CRON_SECRET` | 200 `{generated, alreadyFresh, failed, deferred, errors}` or `{skipped}`; 401; 503 secret unset | yes (200, 401, 503 seen; the rest not compared) | Pre-generates shared guarded briefs. At most three at once, none started after 200 s (`route.ts:20-22`). |
| MCP `list_ipos` and `validate_ipo_metrics` (`src/lib/mcp/tools.ts:177`, `:204`) | the MCP surface | JSON | not checked for the `/api/mcp` entry | `list_ipos` takes an optional status. `validate_ipo_metrics` takes subscription and valuation inputs. Both are also registered in Mitra chat (`chatTools.ts`). |
| `POST /api/alerts` with `type` `ipo` or `ipo_watch`, `POST /api/conviction` with `kind` `ipo` | session | not read here | not checked | Entry points for IPO alerts and the board. |

Disagreements between the code and `public/openapi.json`:

1. There is no `/api/ipos` route in the code and none in openapi. The page reads the fundamentals-api `GET /ipos` directly through `iposApi.ts`, which is the expected design, but it means the IPO list has no public API.
2. `/api/insights/ipo` responses: openapi now lists the 404, 422 and 502 it was missing (#1035).
3. `/api/insights/ipo` description: the first clause says the body is `{ force? }`, while the request schema requires `slug`. The schema is right; the wording is misleading.
4. Not compared line by line: the `/api/cron/ipo-briefs` 200 body, and the openapi entries for the alert and conviction routes.

## 7. Data model

Source: the `IpoORM` model in `services/fundamentals-api/app/db/models.py:217-259`, table `ipos`. Migrations (names only; contents not read): `2796fbd6805c_add_ipos_table.py`, `f2a6c8d41b95_add_ipo_category_subscription.py`, `d3f8b2a61c47_backfill_sme_ipo_category.py`.

| Column group | Columns | Notes |
| --- | --- | --- |
| Identity | `id` (pk), `slug` (String 160, unique), `name` (256), `source_url` (512) | `slug` is the dedupe key. `source_url` is the report's `/ipo/<slug>/<id>/` link (relative; `/gmp/` on rows stored before #1111). |
| Classification | `category` (16, `mainboard` or `sme`), `status` (16, indexed) | Stored as free text. No check constraint is visible in the model. |
| Offer | `price`, `ipo_size_cr` (Numeric 12,2 and 14,2), `lot_size`, `rating` (0 to 5), `anchor` | Zero is written when the source has zero (see section 5). |
| Subscription | `subscription_times`, `sub_qib`, `sub_nii`, `sub_snii`, `sub_bnii`, `sub_retail` (Numeric 12,2), `sub_as_of` (timestamptz) | Category multiples are null when unknown. |
| GMP | `gmp`, `gmp_pct` (Numeric 8,2), `gmp_low`, `gmp_high`, `gmp_updated_at` (timestamptz) | `gmp_low` and `gmp_high` are always cleared by the ipomarket merge (`gmp.py:122-123`). |
| Dates | `open_date`, `close_date`, `allotment_date`, `listing_date` (date) | IST civil dates. |
| Provenance | `source_tier` (default `tier3_ipo_aggregator`), `fetched_at` (timestamptz, server default now) | `fetched_at` moves on any write, including a refresh that did not get GMP. |

Indexes: `slug` unique; `status` indexed. No index on the dates; the read path sorts in Python (`ipo_service.py:126-134`). The table is small (tens of rows), so this is not measured as a problem.

Other stored data touching the tracker (per user): alert rows (type `ipo`, `ipo_watch`, with the sent keys in the watch row), conviction entries (kind `ipo`, keyed by slug), and brief cache rows (key by slug, plus user id for unrestricted briefs). These tables are owned by their own pages and are not described here.

## 8. External dependencies and channels

**What leaves the system.** Complete list from the code read for this page.

| Channel | What is sent | Who sends it | Personal data |
| --- | --- | --- | --- |
| InvestorGain report (`scraper.py:39`, `REPORT_URL`) | GET, browser-like User-Agent, 20 s timeout | fundamentals-api on a stale read (`fetch_ipo_list`, plain GET); the CI job (`refresh_ipos.py`, headless render) | none |
| InvestorGain subscription pages (`subscription.py:45`) | GET per open or closed issue, at most 15, paced 2 s, 30 s timeout | CI job only | none |
| ipomarket.in (`gmp.py:19`) | GET of the GMP page, 20 s timeout | fundamentals-api on a stale read; CI job | none |
| Broker IPO pages (`src/lib/ai/research/ipoPages.ts`, seven hosts) | GET of candidate addresses built from the company name; each probe reads the first 1,500 characters (`PROBE_CHARS`, `webTools.ts:22`) to test that it opens and names the company | Mitra chat, `find_ipo_pages` | the company name typed by the user |
| AI provider | the brief prompt (below) | `ipoBrief.ts`, through `generateStructuredBrief` | none beyond the brief facts. No user identity or holdings in the prompt. |
| RAG corpus (shared) | a query made from the IPO name (`retrieveInsightGrounding`, `docTypes` filing and news, `limit` 6) | Next app | the IPO name only. Whether the query text leaves the app for embedding was not traced (the embedding path is in `src/lib/rag`). |
| Cloud Scheduler | POST to `/api/cron/ipo-briefs` with the bearer header, every two hours at :30 (`scripts/setup-cloud-scheduler.sh:39`) | GCP | none |
| GitHub Actions | the refresh job's POST to `/ipos/ingest`; the manual `ipo-briefs.yml` POST | GitHub | none |

**What the AI brief sends (`buildIpoBriefPrompt`, `briefPrompts.ts:190-198`).** The IPO name (wrapped as untrusted text, capped at 100 characters). Category, status, issue size, lot size and the minimum investment. The price, GMP and GMP percentage, and the implied listing price (price plus GMP, or "not available"). The overall subscription, the anchor flag and the open, close and listing dates. The category multiples and the odds estimates (`ipoCategoryFacts`). Up to six grounding passages from the shared corpus (filings and news). In unrestricted mode the system prompt is replaced by the unrestricted rules, and the prompt facts are the same. No user name, holdings, alerts or settings are in the prompt.

**Which key.** `/api/insights/ipo` uses the caller's own key first and the deployment key when the user has none (`allowEnv: true`, `route.ts:27`). The cron route uses the deployment key, or the local user's key on self-host (`route.ts:30`). The brief is shared for guarded mode, so one generation serves every viewer for 12 hours.

**Data source terms (as recorded in `docs/data-sources.md`; not re-read for this page).**
- **InvestorGain.** `data-sources.md` lines 149-157 are headed "Chittorgarh" and quote Chittorgarh's disclaimer, but the scraper reads `investorgain.com`, as the same entry says at line 153. InvestorGain's own terms are not recorded in the file. This is a documentation gap. The position in the file is "not a sanctioned integration; accepted known risk" (ADR 0017), kept in one isolated module.
- **ipomarket.in (GMP).** Reviewed 2026-12-17 per `data-sources.md` lines 159-163. The file records that section 3(a) forbids scraping or systematic copying without written permission, and section 9 allows personal, non-commercial use only. `robots.txt` is recorded as allowing `/gmp`. The position recorded is "not a sanctioned integration; an accepted known risk at the maintainer's direction" (ADR 0109). The terms were not re-read for this page.
- **Broker pages.** Not reviewed site by site (`data-sources.md` line 133). The maintainer should confirm before this is relied on at scale.
- **AI provider.** The user's own key, or the deployment key. Terms per provider are outside this page.

**Schedules.** `refresh-ipos.yml`: cron `0 3-15/2 * * *` UTC, timeout 10 minutes, concurrency group with no cancel. `ipo-briefs.yml`: manual dispatch only; the comment says Cloud Scheduler is the real trigger. The service's own refresh is lazy (on a stale read), not scheduled.

## 9. Configuration

Variable names only. Values are not shown. The service settings are read as config fields (lower case in `config.py`, environment form in upper case).

| Name | Where read | Purpose |
| --- | --- | --- |
| `IPO_INGEST_TOKEN` | `services/fundamentals-api/app/config.py` (field `ipo_ingest_token`, line 77); `routes/ipos.py:71`; repo secret for `refresh-ipos.yml` (`:58`); listed in `.env.local.example` | Bearer token for `POST /ipos/ingest`. The route answers 503 when it is unset. |
| `ipo_cache_ttl_minutes` | `config.py:73` (default 60) | Stale threshold for the lazy refresh on `GET /ipos`. |
| `ipo_listed_retention_days` | `config.py:74` (default 10) | Listed issues are pruned this many days after their listing date. |
| `FUNDAMENTALS_API_URL` | `src/lib/dashboard/iposApi.ts:7` (falls back to `http://localhost:8420`); `refresh-ipos.yml` repo variable with a default | Base URL of fundamentals-api. The localhost fallback is a failure mode (section 12). |
| `CRON_SECRET` | `src/app/api/cron/ipo-briefs/route.ts:25` (via `authorizeCron`); repo secret for `ipo-briefs.yml`; header on the Cloud Scheduler job | Bearer for the brief sweep. Answers 503 when unset. |
| `IPO_BRIEFS_URL` | repo variable for `ipo-briefs.yml` (optional) | Overrides the sweep target. |
| `AI_PROVIDER`, `AI_API_KEY` | deployment key, named in the cron route message and the workflow comment | The fallback key for IPO briefs (`allowEnv: true`). |
| `ADMIN_USER_IDS` | `src/lib/auth/admin.ts` (via `privilegedModes.ts`) | Admins who may use unrestricted briefs on hosted. Not read in full for this page. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `src/lib/deployment-mode.ts` through `isHosted()` | Hosted or self-host behaviour (section 10). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | the Next limiter and the service limiter | Rate-limit store. Not IPO-specific; see `mutual-funds.md` section 9. |

## 10. Hosted vs self-host behaviour

- **Hosted.** `proxy.ts` puts `/ipos(.*)` behind sign-in (the protected list). `/api/insights/ipo` returns 401 without a session. The cron route needs `CRON_SECRET`. Unrestricted briefs are available only to users listed in `ADMIN_USER_IDS` (`canUsePrivilegedModes`, `privilegedModes.ts:8-9`). `resolvePromptMode` passes `hosted: false` to `selectPromptMode` (`promptModeStore.ts:12`), which is correct only because the admin check runs first. The deployment key is used for briefs even for ordinary users (section 8). The rate limit for `/api/insights` is the `ai` tier and the route is exempt from the default tier (`proxy.ts:37-42`).
- **Self-host.** `proxy.ts` passes requests through, so `/ipos` needs no sign-in, and `getCurrentUserId()` returns `'local'`. Unrestricted briefs are available to the local user when the preference is on, because `canUsePrivilegedModes` returns true for self-host. The cron sweep uses the local user's saved key when there is no deployment key (`isHosted() ? null : 'local'`, `route.ts:30`). fundamentals-api and its database must run, or the list is empty.
- **No hosted branch in the service.** None of the IPO files read for this page branches on `isHosted()`. The service's behaviour is the same in both modes; the gates are the bearer tokens and the Next proxy.

## 11. Security and privacy

- **Ingest authentication.** `require_bearer` (`app/security.py:19-32`) uses a constant-time comparison and fails closed with 503 when the token is unset. `POST /ipos/ingest` has no request size limit of its own; the funds ingest has a 2 MiB gate (`mutual-funds.md` section 11) and the IPO route does not. Only a token holder can reach it, so the risk is a token holder sending a large or malformed body (section 12).
- **Public reads.** `GET /ipos` on fundamentals-api has no auth. Its rows are public market data. Because a read can trigger outbound requests and a database write (section 12), the route is a cost and load surface even though it returns public data.
- **Input validation.** The `status` query is a fixed regex (`routes/ipos.py:52`). The insight route validates `slug` with Zod (1 to 160 characters) and `force` as a boolean (`route.ts:15`). Ingest rows are not validated (section 12).
- **Prompt injection.** The IPO name is wrapped as untrusted text before it reaches the model (`briefPrompts.ts:194`). The grounding passages are text from the shared corpus and are not scrubbed further in this path.
- **Privilege.** Unrestricted verdicts are per user, cached under the user id, and never shared (`ipoBrief.ts:30-33`). A guarded brief never carries the verdict items (`ipoBrief.ts:75-76`).
- **Privacy.** The public IPO data holds no user data. The only per-user data is the alert, conviction and brief-cache rows. The AI prompt has no user fields (section 8).
- **Secrets.** No secret appears in a page or in the brief prompt. The three tokens (`IPO_INGEST_TOKEN`, `CRON_SECRET`, the AI key) are repo secrets, service variables or Vercel variables.
- **Outbound targets.** The scraper URLs are fixed constants (`REPORT_URL`, `GMP_URL`). The subscription URL is built only from an `/ipo/<slug>/<id>/` or `/gmp/<slug>/<id>/` link on the same host (`subscription.py:25-45`). The broker page finder uses a fixed list of hosts, and its fetch is the guarded `fetch_page` path that only opens addresses from search results or the user (`webTools.ts`).

## 12. Failure modes and degradation

Problems found in the code, with their location. None were reproduced against live data. Items are open unless marked.

1. **Silent localhost fallback.** `src/lib/dashboard/iposApi.ts:7` uses `process.env.FUNDAMENTALS_API_URL ?? 'http://localhost:8420'`. A deployment without the variable reads from localhost and gets an empty list. Same pattern as `mutual-funds.md` item 1.
2. **Outage looks like an empty list (partly fixed in #695).** `getIpos` still returns `[]` for the page, which shows an empty state with no error signal (#699). `getIposOrNull` now tells the two apart and the alert evaluator uses it: during an outage the IPO watch leaves its stored keys alone, so nothing is sent twice after recovery.
3. **Outage read as "not found" (fixed in #1035).** `/api/insights/ipo` reads the list with `getIposOrNull` and answers 502 when the service is down; 404 now means the issue is not in a list that was read.
4. **Outage reports success.** `src/app/api/cron/ipo-briefs/route.ts:36-37` sweeps the list from `getIpos()`. When the list is empty the sweep returns zero counts and a success response. The event log is `info` in that case (`route.ts:49`).
5. **Read path writes and scrapes, with no lock.** `services/fundamentals-api/app/services/ipo_service.py:101-111` (`_refresh_if_stale`) refreshes on any `GET /ipos` once the rows are stale. Concurrent readers all refresh at the same time. When the fetch fails it returns `[]`, so the next read tries again. Each refresh makes two outbound requests (report and GMP page). *Fixed in #695:* one scrape runs at a time and a failed one backs off for 10 minutes; moving scraping off the read path entirely is in #697.
6. **Stale GMP looks current.** The UI shows the GMP pill with no age. `IpoDetails.tsx:78-79` shows only the date of `gmp_updated_at`, and the GMP alert (`ipoAlerts.ts:19-23`, `:49-56`) fires on whatever is stored. `fetched_at` moves on any write, so it says nothing about GMP. When the GMP page does not match an issue, the stored GMP stays (`gmp.py:115-116`), so an issue can show a GMP that is days or weeks old.
7. **One bad row aborts the batch.** `ipo_service.py:64-80` (`_upsert`) has no per-row error handling. The session commits once, after the loop, so an exception on any row means nothing in that batch is committed and the job gets an error. Not exercised; inferred from the code.
8. **Malformed dates become null and overwrite.** `ipo_service.py:35-49` (`_coerce`) returns `None` when a date does not parse. *Fixed in #695:* a value that is missing or fails to parse is now left out of the row, so the stored value stays (a field can no longer be cleared by the scraper; that trade-off is accepted).
9. **Ingest rows are not validated.** `routes/ipos.py:59-61` takes `list[dict]`. Nothing checks `status` or `category` against their allowed values, and the model's columns are non-null for both. A row with a bad status fails the write (item 7). If a bad value were stored, `IpoOut` (`routes/ipos.py:16`) would fail on read. Inferred; not exercised.
10. **An issue with no dates is "upcoming".** `scraper.py:111-113` returns `upcoming` when no date fits. The second branch on lines 111-113 is redundant. An issue with no dates therefore sits in the live tab.
11. **Wrong label for positive profit with no market cap.** `src/lib/ipo/verifiedMetrics.ts:138` reads `if (pat === 0 || pe === null) return 'N/A (zero PAT)'`. A positive PAT with a missing market cap gets the label "N/A (zero PAT)", which is wrong. *Fixed in #695:* it now reads "no market cap".
12. **Zero counts as data for briefs.** `src/lib/ai/briefPrompts.ts:167` (`hasEnoughIpoData`) returned true for a price of zero, which the source uses for "not announced". *Fixed in #695:* zero now counts as missing.
13. **Conflicting comments on rendering.** `scraper.py:11-14` says the report is server-rendered since #599 and the read path uses a plain GET. `refresh-ipos.yml:3-6` says the report is a client-rendered SPA that needs a headless browser, and `refresh_ipos.py` still renders it with Playwright. Which is true today could not be checked (no network).
14. **Scheduler deadline above the function limit.** `scripts/setup-cloud-scheduler.sh:39` sets the brief job's deadline to 320 seconds. The route's `maxDuration` is 300 (`route.ts:17`), and its own budget stops new briefs at 200 seconds (`route.ts:22`). The scheduler waits longer than the function can run. Low impact.
15. **Digest IPO lines fail silently.** `src/app/api/cron/send-digest/route.ts:33` turns a failed `getIpos('open')` into `[]`, so the digest goes out with no IPO lines and no note.
16. **Briefs run 30 minutes after the refresh, with no dependency.** The refresh runs at :00 and the sweep at :30 (both every two hours from 03 UTC). If the refresh is late, the sweep reads stale rows. Not verified live.
17. **Subscription pages are read from CI only.** The category multiples only update through the CI job, so a lazy read never refreshes them (`ipo_service.py` only ingests the fields the read path provides). Stored category figures can be older than the overall figure. This is by design but is not shown on the page beyond the "as of" time (`ipoCategoryView.ts:59`).
18. **Open questions.** (a) Whether `refresh-ipos.yml` runs on its schedule. GitHub runs scheduled workflows only from the default branch, and the workflow's own note says so. (b) Whether the `marketmitra-ipo-briefs` Cloud Scheduler job exists and runs. (c) Whether the report is server-rendered today (item 13). (d) Whether ipomarket and InvestorGain terms still match the recorded reviews. (e) The contents of the three migrations.

## 13. Testing

Tests exist but were not run for this page, per the brief.

- Next.js, `src/lib/dashboard/`: `ipoAllotmentOdds.test.ts`, `ipoBriefFacts.test.ts`, `ipoCategoryView.test.ts`, `ipoFilters.test.ts`, `ipoView.test.ts`.
- Next.js, `src/lib/ipo/`: `verifiedMetrics.test.ts`.
- Next.js, `src/lib/alerts/`: `ipoAlerts.test.ts`. `src/lib/conviction/`: `ipoEntry.test.ts`. `src/lib/ai/`: `ipoBriefCache.test.ts`, `ipoBriefSweep.test.ts`.
- Next.js routes: `src/app/api/insights/ipo/route.test.ts`, `src/app/api/cron/ipo-briefs/route.test.ts`.
- fundamentals-api, `services/fundamentals-api/tests/`: `test_ipos.py` (calendar parse and ingest), `test_ipo_gmp.py` (ipomarket parse and merge), `test_ipo_subscription.py` (bid table parse). Fixtures: `investorgain_ipo_gmp.html`, `investorgain_sme_rows.html`, `investorgain_subscription_sme.html`. The files were listed, not read.

Gaps visible from the file list:
- No test file under `src/components/ipos/` or `src/app/(app)/ipos/`. The card and filter components have no tests.
- No test for `src/lib/dashboard/iposApi.ts` (the error-to-empty behaviour, item 2).
- No test for `src/lib/ai/ipoBrief.ts` (the verdict stripping and the cache key), beyond the route test and the cache test.
- No test found for `refresh_ipos.py` (the CI job) or for the `_upsert` and `_coerce` behaviour (items 7 and 8). `test_ipos.py` may cover them; its content was not read.
- No test for the `ipoAlerts` `gmp_threshold` path against a stale GMP (item 6).

## 14. Related ADRs and archive

- [0017](../decisions/0017-ipo-tracker-gmp-scope.md): scope, the lazy TTL refresh, the out-of-band job, the ToS position for the aggregator, and GMP alerts that skip on missing data.
- [0046](../decisions/0046-ipo-tracker-cards.md): dense cards, prominent GMP, one filter bar.
- [0073](../decisions/0073-ipo-brief-research-and-unrestricted-verdict.md): the brief research, and the unrestricted verdict as a per-user item.
- [0074](../decisions/0074-ipo-category-subscription-and-odds.md): category-wise subscription and the allotment-odds estimate.
- [0098](../decisions/0098-ipos-on-the-conviction-board.md): IPOs on the conviction board, with one alert and no price target.
- [0099](../decisions/0099-find-ipo-pages-without-a-search-key.md): `find_ipo_pages` and the fixed list of broker hosts.
- [0109](../decisions/0109-ipo-gmp-from-ipomarket.md): GMP from ipomarket.in.
- Related: [0054](../decisions/0054-unrestricted-mitra-local-only.md) (unrestricted Mitra, local only), [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md) (admins on hosted), [0010](../decisions/0010-deployment-mode-gate.md) (deployment-mode gate), [0011](../decisions/0011-three-tier-fundamentals-data-sourcing.md) (the scraper ToS position shared with Screener.in), [0018](../decisions/0018-ai-insights-scope.md) (deployment key fallback; the code cites "ADR 0018 §5").
- Skill: `skills/ipo-rhp-analyzer/SKILL.md` (`/ipo`, version 2).
- Archive: `docs/archive/` was not searched for an IPO build note for this page.

## 15. Review log

Reviewed on 2026-12-24 under issue #695 by five read-only agents (code, security, design, senior developer,
performance). Every finding was checked against the code before a decision. **Fix now** = fixed in this PR;
**Issue** = filed for later; **Reject** = not a defect or already handled.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | An outage returns `[]`, so the IPO watch prunes every dedupe key and resends the day's alerts on recovery | code, senior dev | High | Fix now | `getIposOrNull`; evaluator skips the watch when the list is unavailable |
| 2 | One failing delivery resends the others every cycle (keys saved after all deliveries) | code, senior dev | Medium | Fix now | a key is kept only after its own delivery |
| 3 | GMP watch fires for closed and listed issues and for discounts (absolute value) | code, senior dev | High | Fix now (#695). The discount case is signed in #770 | `ipoAlerts.ts` |
| 4 | Any signed-in user can `force` a brief billed to the operator key and replace the shared brief | security, senior dev, performance | High | Fix now | `force` only on the caller's own key; cooldown and single-flight in #698 |
| 5 | A renamed subscription header or unparseable cell writes nulls over stored figures | code, senior dev | Medium | Fix now | `parse_subscription` answers None; `_row_to_values` drops missing values |
| 6 | `GET /ipos` re-scrapes on every request when the source is down (no lock, no backoff) | security, code, senior dev, performance | High | Fix now (lock and 10 min backoff); remove the read-path scrape in #697 | `ipo_service.py` |
| 7 | Zero price or size counts as data for a paid brief; "zero PAT" label on a positive profit; ASCII minus on GMP | code, design | Low | Fix now | `briefPrompts.ts`, `verifiedMetrics.ts`, `ipoView.ts` |
| 8 | Identity by slug only, rows never pruned unless listed, three lifecycle owners, SME and over-2-lakh odds, window alerts, GMP join, API gap | senior dev, code | Medium | **Partly fixed** in #770 (status from dates, SME odds removed, retail over the limit unavailable, GMP discount signed). The rest stays open | #770, #696 |
| 9 | Ingest has no schema or size cap, one bad row fails the batch, no real-SQL tests, refresh pipeline drift, redirects, workflow pins | security, senior dev | Medium / Low | Issue | #697 |
| 10 | AI grounding runs before the cache check and busts the hash; per-IPO brief queries; payload; bundle; serial awaits | performance, security | High / Medium | Issue | #698 |
| 11 | Error and stale states, freshness, timeline and expand semantics, AI tag, tokens, 44px targets, copy | design | High / Medium | Issue | #699; tab keys and touch targets fixed |
| 12 | InvestorGain's terms never reviewed (docs are headed Chittorgarh); spoofed browser User-Agent against AGENTS.md | security, senior dev | Medium | Issue, **maintainer decision** | #697 |
| 13 | Unrestricted mode, prompt-injection handling, XSS, cron auth, SQL, ingest auth | security | n/a | Reject: checked and sound | `promptModeStore.ts`, `untrusted.ts`, `safeHref`, `cronAuth.ts` |
| 14 | Dead "Source" link: `source_url` is stored relative and `safeHref` rejects it | security | Low | Fixed (`sourceHref`) | #696 |

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` (also with `MONGODB_URI` unset) and
`pytest`. Not run locally: `npm run build` (CI). The Python ingest tests are offline; the upsert and prune were not run
against a database.

**Production checks for the maintainer after deploy:** (1) `/ipos` lists issues; (2) after the next `refresh-ipos` run
the workflow is green and category subscription is still present on open issues; (3) with the data service stopped
briefly, the next alert cycle sends nothing for an IPO watch (no repeats afterwards); (4) the brief Refresh button
works with your own AI key and is ignored when only the deployment key is in use.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#770 (part of #696):** status derived from the dates on each read; SME odds removed; retail unavailable over the limit; a chance under 0.5% shown as <1%; the GMP alert compares the signed premium (finding 3 and 8 above).
- **#776 (part of #680, #710, #716):** the IPO read has a 15-second budget (`DATA_SERVICE_TIMEOUT_MS`). A timeout is the same as an unreachable service: the list shows its empty state, and `getIposOrNull` returns null so the IPO watch keeps its state.
- **#768 (part of #699, #754):** the IPO list shows the data-unavailable block on a failed read instead of "no IPOs", and a failed IPO alert save shows its reason. The SME card and the AI brief prompt say odds are not estimated (#770).
- **Still open:** the read-path scrape (#697), and the brief cost and cache items (#698).

**Update, 2026-12-26 (#699, completed):** `#798` replaced the bell emoji with an inline SVG, added `LiveStatus` announcements for alert saves and filter counts, wired `aria-controls` + `aria-label` + labelled `role="region"` on each card's details toggle/panel, replaced `#e8f0fb`/`#25497a` in `.status_upcoming`, and reworded category draw odds neutrally; this PR switches `IpoFilterBar` from incomplete `tablist` to `aria-pressed` buttons, adds `aria-current="step"` and sr-only state text to `IpoTimeline`, adds an accessible unofficial-estimate label to GMP, and removes all remaining raw `#fff` and sub-`12px` rules across IPO CSS modules. Persisted GMP freshness timestamps depend on `#697`.
- **#698 (part), 2026-12-31:** concurrent requests for one IPO brief on the same server instance now share a generation (`ipoBrief.ts`, `singleFlight`; a failed one is retried with the next caller's key), and CI caches the Playwright browser. Already done before: lazy grounding, batched brief reads, parallel page reads, loading state, lazy card details, the insights index. **Still open:** a minimum age per brief (a new rate limit), sharing across instances (needs a stored lock), loading a brief when its card opens (a new route and its rate limit), batched ingest, refresh cadence, pruning closed rows with no listing date (data deletion).


- **#696 (part), 2026-12-31:** status moved forwards on each read, listing day counts from 10:00 IST, one-day catch-up for date alerts, name-only GMP match for unpriced live issues, timeline and "Source" link fixed, `GET /api/ipos` references corrected. **Still open:** identity and pruning (needs a migration and an ADR), SME odds and golden cases (needs the SEBI circular and basis-of-allotment documents), a revised price band in the GMP match.
