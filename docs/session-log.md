# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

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

## 2027-01-02 — Non-decision backlog, production runbooks, Advisor fixes, and closing #180

**What changed:**
- **PRs merged (9/9 CI checks green each):** `#1174` (`#1171` account integration tombstone fix), `#1175` (`#685` hard-coded URL + `--proto '=https'` in `refresh-screener-quotes.yml`), `#1176` (`#1147` confirmed 15% gold/silver duty), `#1177` (`#698` 1h forced IPO brief cooldown + 90-day undated closed IPO prune), `#1178` (`#1168` hashed-id DPDP `erasureReceipts`), `#1179` (`#726` MCP `get_price_history` 500-row cap + explicit platform API allow-list), `#1180` (`#671` `requireRecentSignIn()` for `never`-expiring PATs), `#1181` (`#733` fail-closed `claimEmail()` + 90-day `adminAudit`), `#1182` (`#684` add-only `refresh_company_master()`), `#1183` (`#661` refuse `CRON_SECRET` fallback for `EMAIL_UNSUBSCRIBE_SECRET` when hosted), `#1184` (`#753` `confirmed: false` default on Mitra alert tools), `#1185` (`#1114` Advisor fit check matches excluded industries against `sector` and `industry`), `#1186` (`#931` lender ROE >= 10%, narrow D/E exemption, matching `killMonitor.ts` `lenderStatus()` check), and `#1187` (`#758` soft unknown pledge gate, real calendar-date check on `lastRebalancedOn`, tightened dip regex, deferred `commitDipCooldown()`).
- **Production ops & deploys:** Deployed Cloud Run `marketmitra-fundamentals-00039-fvn` (rollback `00038-c8v`) and Vercel `173fe31` (`v0.7.0`) with fresh 32-byte `EMAIL_UNSUBSCRIBE_SECRET`. Verified `#996`, `#952`, `#1074` clean in Cloud Run logs and closed. Executed `#976` (`cleanup_interim_balance_sheets.py --apply`, deleted 20 rows, backup saved, cache cleared, re-checked `delete: 0`). Maintainer executed `#677` (`dedupe-holdings.mjs --apply`, 47 holdings, 0 duplicates, unique index in place). Closed `#180` (keeping paused `marketmitra-fundamentals-api` project; maintainer will flip Upstash `Config` vars to `Sensitive` in Vercel UI). Removed temporary local `ANTIGRAVITY_HANDOFF.md`.
- **State:** `main` at `9bb5bb7`, **0 open issues** in `AnkushGitRepo/marketmitra`.
**Verified:** CI (build, python, e2e, CodeQL, GitGuardian, Dependency review) green on every PR; local MongoDB `account.integration.test.ts` (7/7), full Python `pytest` (1,027 passed, 63 skipped), smoke tests on `00039-fvn` and `173fe31`.
**Not verified:** Vercel deploy of `9bb5bb7` (`#753`, `#1114`, `#931`, `#758` are merged on `main`, awaiting maintainer go-ahead to deploy); no Python changes since `00039-fvn`.

## 2027-01-02 — Markets page layout (#1189)

**What changed:** From an external design critique the maintainer passed on, took the layout points only: two columns (watchlists; Mitra pulse, conviction board, sector performance), breadth beside the index cards from 1440px, watchlists longer than ten rows collapse, narrower conviction rows, and the brief card's chat link is now an "Open in Mitra" button (shared with dashboard, News, IPO). Heatmap filed as `#1190` (`needs-decision`). Left out: agent-only DOM data/Markdown mirror, new animation and shortcuts.
**Verified:** lint, typecheck, unit tests, and a local build with made-up data checked at 1600, 1280 and 390px.
**Not verified:** production; a real AI brief (no key in the preview, so the new button was not seen on screen).

## 2027-01-02 — Markets heatmap (#1190, #1197)

**What changed:** Heatmap on `/markets` for holdings or Nifty 50 with `GET /api/markets/heatmap`, then 1h/4h colours from
15-minute candles. Other indices need constituent files (follow-up, `needs-decision`).
**Verified:** lint, typecheck, unit tests, CI; the first version was previewed locally with made-up history.
**Not verified:** production, real history, a screen reader, load time for a large portfolio.

## 2027-01-02 — Heatmap groups and tile names (#1199, #1201)

**What changed:** NSE index lists dropped (#1199, their terms bar automated collection). Added Largest 100 and the largest
banks, IT software, pharma and automobile companies from the screener, and a symbol on every tile.
**Verified:** lint, typecheck, unit tests, CI; local preview of Largest 100 with real members, sectors and quotes
(no clipped names; the smallest text is about 3px).
**Not verified:** production, real price history, names at phone width, a screen reader.
