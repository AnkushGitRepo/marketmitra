# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

## 2026-12-31 — Deploy of 145ba2a and the news change

**What changed:** on the maintainer's "deploy": data service `00029-5xc`, then the app (`145ba2a`, v0.7.0).
**Verified:** smoke checks; a deferred news read answers quickly and says a refresh is due, and after an ordinary read it no longer is; no 429 or errors logged just after.
**Not verified:** the signed-in News page and the app's own follow-up refresh; request-limit behaviour under real traffic.

## 2026-12-31 — Outage gaps in research, funds and the screener

**What changed:** part of `#1059` (`#1065`): research brief and portfolio report name what could not be read and make no model call when nothing can; fund lookups no longer read an outage as missing; the screener says "Prices refreshed". A real trade date needs a migration (left open).
**Verified:** tests first; CI.
**Not verified:** not reviewed separately, not viewed in a browser, not deployed.

## 2026-12-31 — Deploy of da97440

**What changed:** on the maintainer's "deploy", deployed the app (`da97440`, v0.7.0). Data service unchanged.
**Verified:** deploy smoke checks. **Not verified:** the new research and screener wording on the signed-in site.

## 2026-12-31 — Rate limit client IP

**What changed:** `#1063` (`#1067`): on Cloud Run only the last `x-forwarded-for` hop identifies the caller. Limits unchanged. Filed `#1066` (IPv6 /64).
**Verified:** tests first; CI; diff read by the lead agent.
**Not verified:** not reviewed separately, not tried against the live service, not deployed.

## 2026-12-31 — Data service deploy, rate limit fix

**What changed:** on the maintainer's "deploy": data service `00030-9rr`. App unchanged (`da97440`).
**Verified:** smoke checks; three live requests with different made-up IP headers counted against one limit (119, 118, 117), so `#1063` holds in production. Upstash limiting is configured.

## 2026-12-31 — IPv6 rate limit and the duplicate price requests

**What changed:** `#1066` (`#1068`): the data service keys IPv6 callers per /64. `#952`: nothing changed, the cause is still unproven (needs Cloud Run and Vercel logs for one occurrence).
**Verified:** tests first; CI. **Not verified:** not deployed (data service).

## 2026-12-31 — Slow first portfolio view

**What changed:** `#1069` (`#1070`): dashboard and portfolio show recent stored price history at once and refresh after; other callers still wait. Cause found in Cloud Run logs while looking at `#952`.
**Verified:** tests first; database tests on a throwaway Postgres; CI. The first version was reviewed.
**Not verified:** the review fixes were not reviewed again; not tried in a browser; not deployed (data service and app).

## 2026-12-31 — Deploy of b5846ab

**What changed:** on the maintainer's "deploy and continue": data service `00031-frw`, then the app (`b5846ab`, v0.7.0). AntiGravity was on `#1071` in its own worktree.
**Verified:** smoke checks; a deferred price read answered in 2 s. **Not verified:** the signed-in dashboard and portfolio.

## 2026-12-31 — Signed-in alert check

**What changed:** nothing in code. Read-only check in the maintainer's browser; filed `#1075` (holdings with no active price alert, needs decision) and `#1074` (an alert on `NSE`, another account).
**Not verified:** whether the missing alerts were never created or were removed.

## 2026-12-31 — Holdings with no alert for a price fall

**What changed:** `#1075` (`#1077`): Alerts and Portfolio show holdings with no alert for a price fall, with one button to add the defaults. AntiGravity's `#1072` (phone layout) merged just before. Filed `#1076`.
**Verified:** tests first; CI on the rebased branch; the first version reviewed and tried locally at desktop and 390px.
**Not verified:** the review fixes were not viewed; the new card was not viewed together with the new phone layout; not deployed.

## 2026-12-31 — Daily price history refresh for held stocks

**What changed:** `#1073`: a cron route, a `refresh-price-history` workflow and the local scheduler (user `local`) refresh stored price history for held stocks once a day, up to 110 symbols a run at 30 requests a minute at most.
**Verified:** tests first; lint, typecheck, unit tests. **Not verified:** not run against a data service; not reviewed; not deployed. The workflow fails until the app is deployed.

## 2026-12-31 — Working through the open issues

**What changed:** Merged `#1078`, `#1080`, `#1081`, `#1083` to `#1089`, `#1092`, `#1094`, `#1097`, `#1098`, `#1100` to `#1109` and this parser fix: alerts, research, news, sign-in logging, limiter logging, AI usage counts, NSE fetch removal (ADR 0126), Agents page, daily price refresh, IPO alerts, portfolio, funds, upload limits (ADR 0127), screener and two cleanup scripts with runbooks. Maintainer decisions are recorded on the issues. Filed `#1079`, `#1082`, `#1090`, `#1091`, `#1093`, `#1095`, `#1096`, `#1099`.
**Verified:** tests and CI on each PR; reviews of the changes touching stored data, sign-in, uploads and the scripts, which found real defects that were fixed before merge.
**Not verified:** nothing is deployed; nothing was viewed in a signed-in browser; neither cleanup script has touched a real database; several small follow-up fixes were not reviewed again.
**Still open:** remaining decisions are labelled `needs-decision`; admin and data-service request limits await an answer (`#995`); account deletion re-sign-in (`#738`), excluded-sector warning (`#987`) and price-refresh follow-ups are not built.

## 2027-01-01 — Second round of open issues

**What changed:** Merged `#1113` (IPO rows read again), `#1115` (account deletion emails, ADR 0128), `#1116` (excluded-sector warning), `#1118` (unreadable filings), `#1119` (coverage command), `#1121` to `#1124` (default alerts once, import notes, screener tabs, hashed workflow installs). This PR adds `scripts/migrate_production.py`, which replaces the `vercel env run` migration command (#1095).
**Verified:** tests and CI; reviews of the stored-data, account and migration changes.
**Not verified:** nothing is deployed; the migration script, the deletion emails and the changed workflows have not run for real; small review fixes were not reviewed again.

## 2027-01-01 — Deploy of 1d5adab and data service 00032-8qk

**What changed:** Merged `#1120` (production migration script; the scanner flag was on made-up test values, merged on the maintainer's say-so). Deployed the data service, then the app. No database migration.
**Verified:** smoke test (production runs `1d5adab`), a manual price history run (21 of 21), no errors found in the new data service revision's logs shortly after deploy.
**Not verified:** IPO job since its fix, a real XLSX import, deletion emails, signed-in pages. Cleanup scripts not run.

## 2027-01-01 — IPO page load retry and a date-bound test

**What changed:** `#1112`: the IPO refresh retries a failed page load and no longer waits for the network to go quiet. `#1125` (`#1127`): a portfolio history test with fixed dates began failing on 1 January and blocked CI. Filed `#1126` (IPO job install hang).
**Verified:** tests first for the retry; three live dry runs parsed 40 IPO rows each (nothing posted); CI. The retry was reviewed.
**Not verified:** no scheduled IPO run since the parser fix or this change; the changed page wait was not reviewed again.

## 2027-01-01 — Import holdings file on Portfolio page (#1117)

**What changed:** `#1117`: extracted `ACCEPTED_IMPORT_TYPES`, `parseExtractResponse`, and `uploadPortfolioImport` into `src/lib/portfolio-import/client.ts` (reused by `AiWidget`), and added an **Import file** button plus in-flow review panel (`PortfolioImportControl.tsx`) to `PortfolioPageClient` for both empty and populated states so phone users can import holdings after onboarding. Also carried the `docs/HANDOFF.md` note marking the manual `refresh-ipos` check as done.
**Verified:** tests first for the upload helper; lint, typecheck, and unit tests.
**Not verified:** not viewed in a phone browser or tested with a real uploaded file on production; not deployed.

## 2027-01-01 — Isolate PDF and DOCX parsing in a child process (#1099)

**What changed:** `#1099`: moved `mammoth` and `unpdf` text extraction out of the server process into `src/lib/portfolio-import/documentTextChild.cjs` via `readDocumentText.ts` (10s deadline, 256 MB heap cap, 1 MB output cap, 20,001-char text cap, 50-page PDF limit, minimal env), matching ADR 0127 (`#1096`). Added `mammoth` and `unpdf` to `serverExternalPackages` and traced `documentTextChild.cjs` in `next.config.ts`.
**Verified:** unit and real child-process tests (`extractUnstructured.test.ts`, `documentLimits.test.ts`); lint, typecheck, and full unit test suite.
**Not verified:** not yet tested with a real PDF/DOCX upload on Vercel; not deployed.

## 2027-01-01 — Brief client timeout and deterministic alert age (#715)

**What changed:** part of `#715`: added `BRIEF_REQUEST_TIMEOUT_MS` (305s, just past the 300s route limit) and `generationFetchError` in `src/lib/http/generationError.ts`, wired `AbortSignal.timeout` and `generationError` into `StructuredBriefCard.tsx`, and passed `now.getTime()` into `relativeTime` in `CriticalAlertsCard.tsx`.
**Verified:** `generationError.test.ts`, lint, typecheck.
**Not verified:** not viewed in a browser; not deployed.

## 2027-01-01 — Classify sharp-drop alerts as critical (#715)

**What changed:** part of `#715`: `buildAlertPayload` now records `meta.direction` on `price_threshold`, `percent_move` and `week52_breach` notifications, and `alertSeverity` checks `meta.direction`, negative `meta.observedValue` (for `BIG MOVE`), and `-X%` titles before falling back to title words. Previously `"TCS moved -8.50% today"` was classified as `warning` instead of `critical`.
**Verified:** tests first (`criticalAlerts.test.ts`), lint, typecheck.
**Not verified:** not viewed in a browser; not deployed.

## 2027-01-01 — Add as_of date to /indices (#715)

**What changed:** part of `#715`: `get_index_quote` in `services/fundamentals-api/app/ingestion/indices.py` now extracts the ISO date (`YYYY-MM-DD`) of the latest non-NaN close as `as_of`, exposed as an optional field on `IndexQuoteOut` in both the Python route and `src/lib/dashboard/fundamentalsApi.ts`.
**Verified:** `pytest tests/test_indices.py` (3/3), `tsc --noEmit`, `eslint`.
**Not verified:** data service not redeployed to Cloud Run.

## 2027-01-01 — Validate notification hrefs and test indexOrder (#715)

**What changed:** part of `#715`: added `safeRelativeHref` in `src/lib/security/safeHref.ts` and used it in `CriticalAlertsCard.tsx` for defence in depth on notification links; added `indexOrder.test.ts` checking `PREFERRED_INDEX_ORDER` against `TRACKED_INDICES` in `services/fundamentals-api/app/ingestion/indices.py`.
**Verified:** `eslint`, `tsc --noEmit`, `indexOrder.test.ts`, `safeRelativeHref.test.ts`.
**Not verified:** not viewed in a browser; not deployed.

## 2027-01-01 — Fix Markets phone zoom-out / horizontal overflow (#1136)

**What changed:** `#1136`: reproduced `scrollWidth: 921` vs `innerWidth: 390` on `/markets` with Playwright. Each `IndexCard` rendered a `position: absolute` `.srOnly` span while `.card` and `.strip` were `position: static`, letting those spans escape the carousel's `overflow-x: auto` and stretch the document to 921px. Added `position: relative` to `IndexCard.module.css` (`.card`) and `IndexStrip.module.css` (`.strip` on phone), plus `min-width: 0` on `/markets` `.pageRoot`. Also updated `docs/HANDOFF.md` with Cloud Run revision `00033-hnv` (rollback `00032-8qk`).
**Verified:** Playwright at `390x844` reports `vw: 390, sw: 390, bw: 390` on both `/markets` and `/dashboard`.
**Not verified:** not yet re-checked on the maintainer's real phone; not deployed yet.

## 2027-01-01 — Add shared-secret app rate-limit tier (#995)

**What changed:** `#995` (maintainer decision: separate higher limit via shared secret header): added `APP_RATE_LIMIT_SECRET` and `APP_RATE_LIMIT_PER_MINUTE` (default `600`) to `services/fundamentals-api/app/config.py`, `is_trusted_app_request` (using `hmac.compare_digest` on `X-MarketMitra-App-Key`) and `mmf:rl:app:` bucket in `app/rate_limit.py`, and wired `dataServiceHeaders` in `src/lib/net/dataServiceHeaders.ts` into `embed.ts`, `pdfTextClient.ts`, `fundamentalsApi.ts`, and `screener.ts`.
**Verified:** `pytest tests/test_rate_limit.py`, `dataServiceHeaders.test.ts`, `embed.test.ts`, `eslint`, `tsc --noEmit`.
**Not verified:** `APP_RATE_LIMIT_SECRET` not yet set on Cloud Run or Vercel; not deployed yet.

## 2027-01-01 — Keep annual reports links-only by default (#1008)

**What changed:** `#1008` (maintainer decision: keep annual reports as links only for now, no text extraction): `cron:index-corpus` now passes `maxFilings: 0` to `indexCorpus` unless `ENABLE_FILING_TEXT_EXTRACTION=1`, stopping repeated BSE 403/422 download attempts while leaving all annual report links and existing `indexFilings` code/tests intact.
**Verified:** `route.test.ts` (`cron/index-corpus`), `indexer.test.ts`, `eslint`, `tsc --noEmit`.
**Not verified:** not deployed yet (production runs `9e78343`).

## 2027-01-01 — Status page note for Dec 9–26 probe timeouts (#884) and close #945

**What changed:** closed `#945` as intended (60-minute backoff after Google News 429). For `#884`, `checkFundamentalsApi` in `src/lib/system/health.ts` already retries once after a timeout and reports `degraded`; added a self-expiring note under the 30-day component history on `/status` explaining the 9–26 Dec 2026 false outages until they age out (`endDate <= '2027-01-26'`).
**Verified:** `eslint`, `tsc --noEmit`.
**Not verified:** not viewed in a browser; not deployed yet.

## 2027-01-01 — Remove bsedata and document yfinance (#1079)

**What changed:** `#1079` (maintainer decision): removed `bsedata>=0.6` from `services/fundamentals-api` (`pyproject.toml`, `requirements.txt`), gutted the unreachable `get_bse_quote` body in `tier1_nse_bse.py` (keeps returning `{}` for compatibility), updated `tests/test_quote.py`, and documented both the removal and `yfinance`'s library behaviour in `docs/data-sources.md`.
**Verified:** `pytest -q tests/test_quote.py`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Validate POST /ipos/ingest rows and batch size (#697)

**What changed:** part of `#697`: replaced `rows: list[dict]` on `POST /ipos/ingest` with `IpoIngestRow` (`slug`/`name` bounds, `Literal` `category`/`status`, `http(s)://` `source_url`, non-negative price/size/lot/sub multiples, rating `0..5`) and capped batches at `MAX_INGEST_ROWS = 200`. Also updated `docs/HANDOFF.md` with Cloud Run revision `00034-hzs` (rollback `00033-hnv`).
**Verified:** `pytest -q tests/test_ipos_ingest.py` (3/3).
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Avoid stamping empty mfapi replies for older funds (#690)

**What changed:** part of `#690`: added `_should_stamp_history` in `services/fundamentals-api/app/services/mf_ingest.py` so `ingest_nav` does not stamp `history_checked_at` on an empty reply when the fund's stored `launch_date` is older than 365 days.
**Verified:** `pytest -q tests/test_mf_backfill_stamp.py` (3/3).
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Return 400 on malformed /news cursor (#702)

**What changed:** part of `#702`: added `parse_cursor` in `services/fundamentals-api/app/services/news_service.py` raising `ValueError("Invalid cursor")` for non-empty malformed tokens, and caught it in `app/api/routes/news.py` to return HTTP `400` instead of silently returning page 1. Also updated `docs/HANDOFF.md` with Cloud Run revision `00035-t97` (rollback `00034-hzs`).
**Verified:** `pytest -q tests/test_news_cursor.py` (7/7), updated `tests/test_news.py`, full suite `1015 passed, 63 skipped`, CI green on PR `#1145`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Decode HTML entities in news ingestion (#702)

**What changed:** part of `#702`: applied `html.unescape` in `services/fundamentals-api/app/ingestion/news.py` (`entry_to_item` title, `_clean_summary`, `_google_source`) before storing items and running VADER tone scoring. Both broad/Google feeds and regulator notices share `entry_to_item`.
**Verified:** `pytest -q tests/test_news.py` (24/24), `ruff check`, CI green on PR `#1146`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Update vault key health in legacy ai/test route (#721)

**What changed:** part of `#721`: updated `POST /api/settings/ai/test` (`src/app/api/settings/ai/test/route.ts`) to read `getPrimaryActiveKey(userId)` first and call `markKeyHealthy` on success or `markKeyInvalid` when the provider rejects the key, matching `/api/settings/ai/keys/[id]/test`. Falls back to `getUserAiConfig(userId)` for legacy/self-host env keys.
**Verified:** `vitest run src/app/api/settings/ai/test/route.test.ts` (9/9), `eslint`, `tsc --noEmit`, CI green on PR `#1148`.
**Not verified:** not deployed yet.

## 2027-01-01 — Mark regulator notices with sentiment_source "none" (#702)

**What changed:** part of `#702`: set `"sentiment_source": "none"` on regulator items in `services/fundamentals-api/app/ingestion/regulators.py` so they are no longer stored with the `"vader"` server default; widened `NewsItem.sentiment_source` in `src/lib/dashboard/newsApi.ts` to `'vader' | 'gemini' | 'none'`.
**Verified:** `pytest -q tests/test_regulators.py` (28/28), `ruff check`, `eslint`, `tsc --noEmit`, CI green on PR `#1149`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Hard-code target URL in ipo-briefs workflow (#697)

**What changed:** part of `#697`: removed the `vars.IPO_BRIEFS_URL` override from `.github/workflows/ipo-briefs.yml` and added `--proto '=https'` to `curl` so `CRON_SECRET` is only ever sent over HTTPS to `https://marketmitra-v2.vercel.app/api/cron/ipo-briefs`.
**Verified:** YAML diff inspected; CI green on PR `#1150` (including CodeQL `actions`).
**Not verified:** manual `workflow_dispatch` run not triggered.

## 2027-01-01 — Prioritize open IPOs for subscription fetches and add edge tests (#697)

**What changed:** part of `#697`: sorted `add_category_subscription` candidates in `services/fundamentals-api/scripts/refresh_ipos.py` so `"open"` IPOs are fetched before `"closed"` ones (keeping report order within each group and the 15-page cap). Added cap/ordering/error tests in `tests/test_refresh_ipos_script.py` and `_derive_status` edge tests in `tests/test_ipos.py`.
**Verified:** `pytest -q tests/test_refresh_ipos_script.py tests/test_ipos.py` (49/49), `ruff check`, CI green on PR `#1151`.
**Not verified:** live `refresh_ipos.py` run not executed.

## 2027-01-01 — Cap IPO scraper responses and disable redirects (#697)

**What changed:** part of `#697`: switched `fetch_ipo_list` (`scraper.py`) and `fetch_gmp_entries` (`gmp.py`) to `app.ingestion.capped_fetch.get_capped` with `follow_redirects=False` and `MAX_PAGE_BYTES = 5 * 1024 * 1024`, and added redirect/oversize tests in `tests/test_ipo_gmp.py` (also switched `TestFetch.test_failure_returns_no_entries` to `httpx.MockTransport` after CI caught it hitting the live page).
**Verified:** `pytest -q tests/test_ipo_gmp.py` (22/22), `ruff check`, CI green on PR `#1152`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Guard nav_threshold alerts against inactive and stale NAVs (#690)

**What changed:** part of `#690`: added `MAX_NAV_AGE_DAYS = 10` and `usableNavForAlert` in `src/lib/alerts/evaluate.ts` so `nav_threshold` alerts skip schemes marked `is_active: false` and any NAV with a missing, invalid, or >10-day-old `nav_date`.
**Verified:** `vitest run src/lib/alerts/evaluate.test.ts` (48/48), `eslint`, `tsc --noEmit`, CI green on PR `#1153`.
**Not verified:** not deployed yet.

## 2027-01-01 — Complete #690 backend: peer-stats, single sweep, symmetric splits (#690)

**What changed:** PR 1 of 2 to finish `#690`:
- Added `sweep: bool = True` to `mf_ingest.ingest_schemes` / `POST /funds/ingest/schemes` and added `POST /funds/ingest/schemes/finalize`; updated `scripts/refresh_funds.py` `stage_schemes` to pass `sweep: False` per batch and call `finalize` once after all batches succeed.
- Added `mf_query.get_peer_stats` and `GET /funds/{scheme_code}/peer-stats` returning medians over the full active peer group (no top-8 or 200-row truncation).
- Added symmetric 2:3 reverse-split detection (`SPLIT_RATIO_2_FOR_3 = 1.5`) and compensating single-day spike smoothing in `mf_metrics.py`.
- Simplified `_should_stamp_history` in `mf_ingest.py` (`SIM103`).
**Verified:** `pytest -q tests/test_mf_metrics.py tests/test_mf_peer_stats_and_finalize.py tests/test_funds.py` (86/86), `ruff check`, CI green on PR `#1154`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Complete #690 frontend: X-Ray medians, compare guards, freshness (#690)

**What changed:** PR 2 of 2 to finish `#690`:
- Added `FundPeerStats`, `fundPeerStats`, and `getFundPeerStats` in `src/lib/funds/`; wired `loadXray` and `buildXray` to use full-group peer medians when available (falling back to top-8 wording otherwise).
- Added `hasMixedCategories` and `compareCaution` in `src/lib/funds/compare.ts`; suppressed row winners across mixed categories and excluded inactive schemes from winning rows; rendered caution note in `CompareTable.tsx`.
- Added `metrics_as_of`, TER/factsheet as-of + source, stale-NAV (>10 days) banner, and Direct-Growth-only note for Regular/IDCW plans with no return history on `src/app/(app)/funds/[code]/page.tsx`.
- Follow-up PR `#1156` wired `getFundPeerStats` into `FundXRaySection.tsx` and checked `sub_category` in `hasMixedCategories` after live Chrome verification caught both gaps.
**Verified:** live Chrome verification on `231321d` (with Cloud Run `00036-mgz`): `/funds/120503` shows `"peers' median"`, `/funds/compare?codes=120503,118989` shows the mixed-category caution note with no `"Best"` badges, mobile `/markets` has zero horizontal overflow, `/status` shows 5/5 operational and Dec 9–26 note.

## 2027-01-01 — Complete #697 backend: per-row savepoints and parse-health guard (#697)

**What changed:** PR 1 of 2 to finish `#697`:
- Updated `POST /ipos/ingest` (`app/api/routes/ipos.py`) to validate each row via `IpoIngestRow.model_validate` so valid rows ingest while bad rows return in `rejected` (still returns `422` when every row is invalid).
- Wrapped each row upsert in `ipo_service._upsert` inside `async with session.begin_nested():` (savepoint per row) and returned `{"ingested", "rejected", "total"}`.
- Added `parse_health_failures` / `_fetch_existing_ipos` in `scripts/refresh_ipos.py` aborting if `price`, `open_date`, or `close_date` is populated in ≥50% of stored rows (≥5 rows) but null in all new rows.
**Verified:** `pytest -q tests/test_ipos_ingest.py tests/test_ipos.py tests/test_refresh_ipos_script.py` (54/54), `ruff check`, CI green on PR `#1157`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Complete #697 web outage handling with getIposOrNull (#697)

**What changed:** PR 2 of 2 to finish `#697`:
- Switched `POST /api/cron/ipo-briefs` to `getIposOrNull()` and return HTTP `503` (with a `warn` log) when the IPO data service is unavailable.
- Switched `cron/send-digest` to `getIposOrNull('open')` and widened `DigestSource.ipos` to `readonly Ipo[] | null`, adding `"Open IPOs could not be checked right now."` to `mitraSummary` on outage.
**Verified:** `vitest run src/app/api/cron/ipo-briefs/route.test.ts src/lib/mailings/` (58/58), `eslint`, `tsc --noEmit`, CI green on PR `#1158`.
**Not verified:** not deployed yet.

## 2027-01-01 — Add per-user report lock and dedicated rate-limit tier (#744)

**What changed:** part of `#744` (verified `liveWebDeps(userId)`, `abortSignal`, and `guardFetch` were already wired in all four `liveDeps.ts` and `generateWithSearch.ts`):
- Added `tryAcquireReportSlot`, `reportBusyResponse`, and `withReportRelease` in `src/lib/research/reportLock.ts` (one in-flight report per user per instance, returning HTTP `429` when busy, released in `finally`).
- Added the `report` rate-limit tier (`3 / 10 m` authed, `1 / 10 m` anon) in `src/lib/rateLimit.ts`.
- Wired both into `/api/research/report`, `compare-report`, `portfolio-report`, and `sector-report`.
**Verified:** `vitest run src/lib/research/reportLock.test.ts src/app/api/research/ src/lib/rateLimit.test.ts` (75/75), `eslint`, `tsc --noEmit`, CI green on PR `#1159`. Deployed Cloud Run `00037-bfj` and web `8d42969` with smoke checks green.

## 2027-01-01 — Rate-limit note writes and update HANDOFF (#744)

**What changed:** wrapped `POST /api/notes` and `PATCH`/`DELETE /api/notes/[id]` in `withRateLimit(..., 'ai')` so note mutations cannot spam corpus re-embedding (`syncUserNote`). Updated `docs/HANDOFF.md` to Cloud Run revision `00037-bfj` (rollback `00036-mgz`).
**Verified:** `vitest run src/app/api/notes/ src/lib/notes/` (51/51), `eslint`, `tsc --noEmit`, CI green on PR `#1160`.
**Not verified:** not deployed yet.

## 2027-01-01 — Add Screener single-flight page cache and capped fetch (#708)

**What changed:** part of `#708` (verified `_upsert_price_points` batched full-bar upsert and `/api/stock/[ticker]` `502` outage mapping were already on `main`):
- Added a 60-second, 64-entry single-flight page cache to `_fetch_company_page` in `services/fundamentals-api/app/ingestion/tier3_screener_scrapling/scraper.py` (never caches `None`, skipped when `before_standalone` is supplied for bulk pacing).
- Switched `_fetch_with_retry` to `app.ingestion.capped_fetch.get_capped` (`follow_redirects=False`, `MAX_PAGE_BYTES = 5 MiB`).
- Added `tests/test_screener_page_cache.py` and an `autouse` cache-clearing fixture in `tests/conftest.py`.
**Verified:** full Python suite `1041 passed, 63 skipped`, `ruff check`, CI green on PR `#1161`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Improve news symbol tagging and Google News query (#702)

**What changed:** part of `#702`: in `services/fundamentals-api/app/ingestion/news.py`, extracted `_strip_corporate_suffixes` and used it in `google_news_rss_url` (improves recall by dropping `Limited`/`Ltd`), relaxed `matcher_name` minimum length from 10 to 8 chars (allowing `HDFC Bank` / `Axis Bank` while still rejecting single-word/short names), and updated `tag_symbols` so longest non-overlapping matches win (so `State Bank of India` no longer also matches `Bank of India`).
**Verified:** `pytest -q tests/test_news.py` (25/25), `ruff check`, CI green on PR `#1162`.
**Not verified:** data service not redeployed yet.

## 2027-01-01 — Verify feedback message ownership and rate-limit Mitra routes (#753)

**What changed:** part of `#753`:
- `POST /api/mitra/conversations/[id]/feedback` now verifies `messageId` belongs to the conversation (`404` otherwise) before saving feedback or scheduling reflection, reuses the loaded messages, and wraps `POST` in `withRateLimit(..., 'ai')`.
- Wrapped `POST /api/mitra/speech` in `withRateLimit(..., 'ai')`, and `POST`/`DELETE` on `memories`, `skills`, and `experience` in `withRateLimit(..., 'default')`.
- Updated `feedback`, `memories`, and `experience` route tests.
**Verified:** `vitest run src/app/api/mitra/` (46/46), `eslint`, `tsc --noEmit`, CI green on PR `#1163` (`3ad6f0d`).
**Not verified:** not deployed yet.

## 2027-01-01 — End of session handoff

**State:** `main` at `3ad6f0d`. Cloud Run at `marketmitra-fundamentals-00037-bfj` (rollback `00036-mgz`); Vercel web app at `8d42969` (`v0.7.0`).
**Ahead of production:** Cloud Run needs redeploy for `#1161` (`66c6b9a`, Screener single-flight cache + capped fetch) and `#1162` (`eb9cdb0`, news longest-match tagging + suffix-stripped Google News query). Web app needs redeploy for `#1160` (`9e0d617`, note write rate limits) and `#1163` (`3ad6f0d`, feedback `messageId` check + Mitra route rate limits).
**Completed code work:** `#690` (PRs `#1154`, `#1155`, `#1156` — verified live in Chrome), `#697` (PRs `#1150`, `#1151`, `#1152`, `#1157`, `#1158`), `#744` (PRs `#1159`, `#1160`). Partial improvements merged on `#702`, `#708`, `#721`, `#753`.
**Waiting on maintainer:** `#690` (`MIN_VOLATILITY` tuning + AMFI/mfapi terms review), `#697` (`investorgain.com` terms/UA + `refresh-ipos.yml` schedule), `#744` (portfolio search policy + table provenance/output filter), plus remaining items on `#702`, `#708`, `#721`, `#753`. Advisor issues (`#1114`, `#931`, `#758`) remain deferred.

## 2027-01-01 — Close Part-of issues, verify /funds Back, deploy 0e5958c

**What changed:** Closed `#715` (PR `#1167`: `no_holdings` 400 code, `Triggered alerts` heading), `#738` (PR `#1169`: stop `setMailingPref` upsert on opt-out, `{ status, deleteAfter }` index on `accountLifecycle`; follow-up `#1168`), `#691` (PR `#1170`: `/funds` history `pushState` + `popstate`), and `#1172` (PR `#1173`: restore `resolveFilters()` on `/funds` `popstate` and keep URL clean). Labelled `#680`, `#684`, `#686`, `#692`, `#696`, `#698`, `#1059` `needs-decision` with options. Deployed Cloud Run `00038-c8v` (rollback `00037-bfj`) and Vercel web app `0e5958c` (`v0.7.0`).
**Verified:** Full Vitest suite (680/682 files, 6,322 passed), Python pytest (1,027 passed, 63 skipped), local browser check on `/dashboard` and `/funds` (caught and fixed `#1172`), deploy smoke checks. Real MongoDB `account.integration.test.ts` caught stale tombstone assertion (`#1171`).
**Not verified:** Signed-in production pages and `00038-c8v` logs under real traffic.
