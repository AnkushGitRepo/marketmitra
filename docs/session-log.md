# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

## 2026-12-27 — Remaining design passes (#711, #743, #749, #759), deploy of 8e2eb26, and live polish (#816)

**What changed:** Shipped multi-commit PRs (code, CSS tokens/12px, trailing docs commits) for `#711` (Stock page, PR #812), `#743` (Research & Notes, PR #813), `#749` (Analyst desk, PR #814), and `#759` (Mitra Advisor, PR #815), plus the `AGENTS.md` multi-commit rule update (PR #811). Deployed `8e2eb26` (v0.7.0) to production. Filed and fixed `#816` for the last 8 sub-`12px` labels caught live (`ProChart.module.css`, `/notes` & `/agents` eyebrows) and the leftover `"smart money"` wording in `MitraBrief`. Open issues: 52 (51 once `#816` merges).
**Verified:** Smoke checks passed on `8e2eb26`. Signed-in live browser checks (1280×800, 0 console errors, 0 4xx/5xx): `/status` (`0` `< 12px`), `/portfolio` (`0` `< 12px`, `.srOnly` summary), and `/research` (`0` `< 12px`) passed; `/stock/TCS` showed `"Ownership · 2026-09-30"` and disclaimer, `/notes` showed `0` `aria-current="false"`, `/agents` showed `0` `aria-live="polite"`.
**Not verified:** `#816` is in PR (not yet deployed); real phone and screen reader checks remain unverified.

## 2026-12-27 — Phase 2 tests, auth path, copy and token polish (#816 to #735)

**What changed:** Shipped 11 multi-commit PRs (all passing 9/9 CI checks), bringing open issues from 52 down to **42** (24 original issues closed plus 2 newly filed bugs since the start of the cycle at 66): `#816` (PR #817, remaining sub-`12px` rules & `ownership` copy), `#740` (PR #818, Account pages design/a11y), `#669` (PR #819, `proxy.ts` behavioural tests + bidirectional route sync), `#668` (PR #820, PAT `auth()` skip + `getCurrentUserId` React `cache()`), `#718` (PR #821, `portfolioHistory` & `/api/markets/overview` tests + `api.dharun.dev` doc), `#709` (PR #822, `/api/stock/[ticker]/live` tests + pledge copy + `yahoo-finance2` doc), `#672` (PR #823, auth logo label, sample carousel caption & `--text-xs`/tokens), `#727` (PR #824, `Scheduled-job secret` copy, method-chip tokens & `12px`), `#723` (PR #825, usage `logEvent`, guardrails `503` + route tests), `#728` (PR #826, `/api/mcp` route tests + `api-surface.md` tool count 7 → 10), `#735` (PR #827, `pausedJob` & `meter` unit tests).
**Verified:** Each PR passed `eslint`, targeted Vitest suites, `styleGuard.test.ts` where CSS changed, and all 9 CI checks (`build`, `e2e`, `python`, CodeQL, Dependency review, GitGuardian).
**Not verified:** Production still runs `8e2eb26` — none of `#816` through `#735` is deployed yet. Real phone and screen reader checks remain unverified.

## 2026-12-27 — Phase 2 notifications, rate limiter, symbol checks and page speed (#660, #670, #712, #715, #704)

**What changed:** Shipped 5 multi-commit PRs (all passing 9/9 CI checks), bringing open issues from 42 down to **39**: `#660` (PR #829, 90-day `created_ttl` index on `notifications`, `meta.email` projection, `?countOnly=1` endpoint + route tests), `#670` (PR #830, `/status` & `/system` report `degraded` when Upstash is missing on hosted), `#712` (PR #831, `isListedSymbol` checks on watchlist and conviction stock writes + route tests + `yahoo-finance2` cookie/crumb handshake note; restored pre-existing conviction tests before merge), `#715` partial (PR #832, date-sliced `1W` hero range preserving `d`, explicit `now` on `relativeTime`, `IpoOpenCard` `en-IN` GMP formatting & ISO close-date guard + unit tests), `#704` partial (PR #833, parallel `Promise.all` reads on `/news` + `React.memo` on `StoryCard`). Archived the 4 oldest session-log entries verbatim to `docs/archive/session-log/2026-12.md`.
**Verified:** Each PR passed `eslint`, targeted Vitest suites, and all 9 CI checks (`build`, `e2e`, `python`, CodeQL, Dependency review, GitGuardian).
**Not verified:** Production still runs `8e2eb26` — **14 closed issues + 2 partial PRs** (`#816` through `#704`) are merged on `main` (`f0ccda5`) and awaiting deploy. Real phone and screen reader checks remain unverified.

## 2026-12-27 — Phase 2 indexes, SSRF/cron hardening, CDN caching, and deploys (ba8b0cd, 63478b8)

**What changed:** Shipped 6 multi-commit PRs (all passing 9/9 CI checks) and deployed production twice: `#745` partial (PR #835, lazy `user_updated` index on `userNotes` + `React.memo` on `ChapterSection`), `#716` partial (PR #836, lazy `user_created` index on `holdings`, `scope_key_user` on `insights`, 60s `Cache-Control` on `/api/markets/overview`), deployed `ba8b0cd` (v0.7.0), `#671` partial (PR #837, Teredo & special-use IPv6 blocking in `outbound.ts`), `#733` partial (PR #838, `--proto '=https' --tlsv1.2` in cron workflows + generic `"Not configured"` auth health detail), `#686` partial (PR #839, 5m `Cache-Control` on `/api/screener` & `/facets` + parallel page reads), `#692` partial (PR #840, shared `FUND_CACHE_HEADERS` 5m `Cache-Control` on 6 public fund read routes), and deployed `63478b8` (v0.7.0).
**Verified:** Both deploys passed smoke checks. Signed-in browser checks (1280×800, `0` console errors, `0` 4xx/5xx): on `ba8b0cd`, `/stock/TCS`, `/notes`, `/agents`, `/api-docs`, `/status`, `/dashboard`, `/news`, `/settings`, and `/alerts` all passed with `0` visible `< 12px` text (plus `GET /api/notifications?countOnly=1` → `200` signed in / `401` anon, `/api/stock/NOSUCH/live` → `404`); on `63478b8`, `/screener`, `/funds`, and `/status` (`Version 0.7.0 (63478b8)`, `"All systems operational"`) passed, and all 5 cached endpoints returned `HTTP/2 200` with `cache-control: public`.
**Not verified:** `IpoOpenCard` live rendering (no open IPOs during check), hosted unconfigured rate-limiter `degraded` state (Upstash healthy at `39 ms`), next scheduled `status-check`/`evaluate-alerts` workflow runs with `--proto '=https'`, real phone and screen reader checks.

## 2026-12-27 to 2026-12-28 — Phase 2 alert concurrency, lazy IPO grounding, and MongoDB indexes (#842 to #846)

**What changed:** Shipped 5 multi-commit PRs (all passing 9/9 CI checks) on `main` (`6ef65c0`): `#842` (`56a30a7`, `#659`/`#661` partial — memoized `getCompany`/`listHoldings` per alert cycle, bounded concurrency pool of 8 with lost-update fix on `summary.notified`, replaced `console.error` in `withEmailData` with `logEvent`, parallelized `/alerts` reads), `#843` (`efa49f9`, `#698` partial — moved `retrieveInsightGrounding` inside `generate()` on cache misses, dropped passage text from `inputHash` `v: 4 → 5`, parallelized `/ipos` reads), `#844` (`b2999fc`, `#680` partial — lazy non-unique indexes on `bullionEntries`, `convictionEntries`, `whatIfScenarios`, `bookedGains`, `holdingPurchaseDates`, `holdingLots`), `#845` (`755c98c`, `#755` partial — lazy indexes on `mitraMessages`, `mitraMemories`, `chatMessages`), and `#846` (`6ef65c0`, `#760` partial — lazy indexes on `advisor_journal`, `advisor_memos`, `advisor_behaviour`, `advisor_policies`, `advisor_acknowledgements`).
**Verified:** Targeted Vitest suites (`evaluate.test.ts` 32/32 incl. 1,000-alert concurrency test, `ipoBrief*.test.ts` 14/14, portfolio/tax/bullion/conviction 190/190, mitra-chat/chat 291/291, advisor 226/226), `eslint`, and all 9 CI checks on every PR (PR #846 CI ran 5,110/5,110 unit tests after updating `policy.route.test.ts`'s fake collection mock).
**Not verified:** Production still runs `63478b8` (v0.7.0) — none of `#842`–`#846` is deployed yet. Real cron execution, live IPO brief generation, and Atlas index creation have not been checked in production.

## 2026-12-28 — Deploy and live verification of cb74fd2

**What changed:** Deployed `main` at `cb74fd2` (v0.7.0, no version bump per ADR 0059) via `npm run deploy:prod`, shipping `#842`–`#847`. Cloud Run data service unchanged (`marketmitra-fundamentals-00015-25w`).
**Verified:** 6/6 deploy smoke checks; `/api/version` → `0.7.0` / `cb74fd2`; `/api/status` → `All systems operational` (MongoDB `1182 ms`, Fundamentals API `62 ms`, MCP `10 tools`, Upstash `50 ms`, Clerk `Configured`, `cron:status-check` 5/5 green in recent 24h); anon auth gates (`logs`/`alerts`/`mitra` → `401`, `advisor` → `404`). Signed-in browser checks at `1280×800` (0 console errors, 0 4xx/5xx): `/status`, `/alerts`, `/ipos`, `/portfolio`, `/mitra` all rendered cleanly (`/advisor` returned expected 404 UI with `ADVISOR_MODE` off).
**Not verified:** No mutations or AI brief generations triggered; next scheduled `evaluate-alerts` cron run with bounded concurrency and Atlas index list not yet checked; real phone and screen reader checks remain unverified.

## 2026-12-28 — Phase 2 stock memoization, OG cache, alert query pushdown, batched IPO briefs, policy cache(), LineChart memo (#848 to #852)

**What changed:** Shipped 5 multi-commit PRs (all passing 9/9 CI checks) on `main` (`f5e50a2`): `#848` (`2e49128`, `#710` partial — `DeepDive` `React.memo`, stock Open Graph `Cache-Control`, HANDOFF/session-log sync for `cb74fd2`), `#849` (`3a7fbb8`, `#659` partial — pure `activeAlertsFilter` pushdown into MongoDB and `pendingDelivery` projection on `listActiveAlerts`), `#850` (`29301d6`, `#698` partial — batched `getCachedInsights` helper and 1–2 query `getCachedIpoBriefs`), `#851` (`1086a26`, `#760` partial — React `cache()` on Advisor `getPolicy` and `hasAcknowledged`), and `#852` (`f5e50a2`, `#680` partial — `useMemo` for `LineChart` geometry on pointer hover). Archived the 4 oldest session-log entries verbatim to `docs/archive/session-log/2026-12.md` (12 remain).
**Verified:** Targeted Vitest suites (`store.test.ts` + `evaluate.test.ts` 38/38, `ipoBriefCache.test.ts` + `ipoBrief.test.ts` 8/8, advisor 230/230, `chartGeometry.test.ts` 25/25), `eslint`, and all 9 CI checks on every PR.
**Not verified:** Production still runs `cb74fd2` (v0.7.0) — none of `#848`–`#852` is deployed yet. Real phone and screen reader checks remain unverified.

## 2026-12-28 — Deploy and live verification of 31afe79

**What changed:** Deployed `main` at `31afe79` (v0.7.0, no version bump per ADR 0059) via `npm run deploy:prod`, shipping `#848`–`#853`. Cloud Run data service unchanged (`marketmitra-fundamentals-00015-25w`).
**Verified:** 6/6 deploy smoke checks; `/api/version` → `0.7.0` / `31afe79`; anon auth gates (`logs`, `alerts` → `401`). Signed-in browser checks at `1280×800` (0 console errors, 0 4xx/5xx): `/status` (`All systems operational`, `Version 0.7.0 (31afe79)`), `/stock/TCS` (`DeepDive` tabs + `Peers (7)`), `/ipos` (`Live & Upcoming (5)`, `Closed (9)`, `Recently listed (16)`), `/portfolio` (`LineChart` + holdings), `/alerts` (`Triggered (2)` / `All (2)`).
**Not verified:** `HEAD /stock/TCS/opengraph-image` returned `404` (Clerk / dynamic segment); real phone and screen reader checks remain unverified.

## 2026-12-28 — Phase 2 alert budget & payloads, llms.txt, Mitra after(), paper perf, /ipos skeleton (#854 to #858)

**What changed:** Shipped 5 PRs (all passing 9/9 CI checks) on `main` (`784e881`): `#854` (`143ce5d`, `#659`/`#726` partial — 45s default alert cycle time budget with `summary.deferred`, updated `public/llms.txt` to list all 10 MCP tools, `/openapi.json`, and read-only PATs), `#855` (`5235834`, `#659` partial — extracted `buildIpoWatchPayload`, `buildIpoAlertPayload`, `buildNavPayload`, `buildAlertPayload` to `src/lib/alerts/payloads.ts` with tests), `#856` (`c1ccbe8`, `#755` partial — switched Mitra chat post-turn tasks to Next.js `after()`), `#857` (`a391e23`, `#760` partial — pre-parsed `xirr` dates and hoisted benchmark lookup in `paper.ts`), and `#858` (`784e881`, `#698` partial — added accessible `/ipos/loading.tsx` skeleton).
**Verified:** Targeted Vitest suites (`evaluate.test.ts` 33/33, `payloads.test.ts` 4/4, `src/app/api/mitra/` 40/40, `paper.test.ts` 11/11, `styleGuard.test.ts` 3/3), `eslint`, and all 9 CI checks on every PR.
**Not verified:** Production still runs `31afe79` (v0.7.0) — none of `#854`–`#858` is deployed yet. Real phone and screen reader checks remain unverified.

## 2026-12-28 — Phase 2 dynamic imports and closing #659 (#860 to #863)

**What changed:** Shipped 4 `next/dynamic` (`ssr: false`) lazy-loading PRs (all passing 9/9 CI checks) on `main` (`2277870`) and closed **#659** (open issues: **38**, down from 66): `#860` (`b66bfc6`, `#710`/`#692` partial — stock & mutual-fund SIP simulators), `#861` (`95170c1`, `#680` partial — portfolio `HoldingDrawer`), `#862` (`ac1440e`, `#698` partial — `IpoDetails` on first expand), and `#863` (`2277870`, `#659` closed — `AlertForm`, `EmailAlertsCard`, `MailingPrefsCard`, and `NotificationChannelsCard`, mounting drawer contents only when opened).
**Verified:** `eslint` on every changed component and all 9 CI checks on every PR.
**Not verified:** Production still runs `31afe79` (v0.7.0) — none of `#854`–`#858` or `#860`–`#863` is deployed yet. Real phone and screen reader checks remain unverified.

## 2026-12-28 — Deploy and live verification of 0c8ab90

**What changed:** Deployed `main` at `0c8ab90` (v0.7.0, no version bump per ADR 0059) via `npm run deploy:prod`, shipping `#854`–`#864` (including `#659` closed). Cloud Run data service unchanged (`marketmitra-fundamentals-00015-25w`).
**Verified:** 6/6 deploy smoke checks; `/api/version` → `0.7.0` / `0c8ab90`; `/llms.txt` serves all 10 MCP tools + `/openapi.json` + read-only PAT note; anon auth gates (`logs`, `alerts` → `401`). Signed-in browser checks at `1280×800` (0 console errors, 0 4xx/5xx) verified every lazy-loaded chunk on demand: `/status` (`Version 0.7.0 (0c8ab90)`), `/alerts` (`Alert settings` drawer → `EmailAlertsCard`, `MailingPrefsCard`, `NotificationChannelsCard`), `/ipos` (`Details & alerts` → `IpoDetails`), `/portfolio` (`ACC Limited` → `HoldingDrawer`), `/stock/TCS` (`SIP simulator` → `StockSipSimulator`).
**Not verified:** `/funds/[code]` SIP tab, mutations/AI briefs, next scheduled `evaluate-alerts` cron run with 45s budget, real phone and screen reader checks.

## 2026-12-28 — Phase 2 API explorer hardening and #703 news safety (#865 to #870)

**What changed:** Shipped 6 PRs (all passing 9/9 CI checks) on `main` (`d447565`): `#865` (`c4ab277`, `#726` partial — declared `AI insights`, `Mitra`, `Cron` tags in `public/openapi.json` + contract test), `#866` (`86a129a`, `#726` partial — POSIX `shellQuote` escaping in generated `curl` commands), `#867` (`1ef6389`, `#726` partial — `ConfirmDialog` before real `DELETE` or AI-spending `POST` requests in API explorer), `#868` (`4da7bf5`, `#726` partial — OpenAPI `bearerAuth` ↔ `patPolicy.ts` contract test), `#869` (`3ce3f9c`, `#703` partial — collapsed newlines/whitespace in Gemini Decision 2 news tone prompts in both Python `news_decision.py` and TS `tasks.ts`), and `#870` (`d447565`, `#703` partial — clamped `cron/index-corpus` `newsLimit` to `1..500`). Archived the 5 oldest session-log entries verbatim to `docs/archive/session-log/2026-12.md` (12 remain).
**Verified:** Targeted Vitest suites (`openapi.test.ts` 7/7, `restDocs.test.ts` 15/15, `tasks.test.ts` 9/9, `index-corpus/route.test.ts` 2/2), `pytest tests/test_news_decision.py` (30/30), `eslint`, and all 9 CI checks on every PR.
**Not verified:** Production still runs `0c8ab90` (v0.7.0) — none of `#865`–`#870` is deployed yet. Cloud Run needs a redeploy (on maintainer go-ahead) to pick up the Python side of `#869`.

## 2026-12-29 — Phase 2 portfolio, Mitra chat and Analyst desk integrity (#874 to #876)

**What changed:** Three implementers in separate worktrees, each reviewed by a separate read-only reviewer (no critical, high or medium findings), merged one at a time: `#874` (`#679` partial — holding side effects in `after()` from one commands module, purchase date removed on delete, stale lots shown and never deleted), `#875` (`#753` partial — failed memory and model reads reported as such, `remember`/Undo never overwrite or delete user memories, chat delete removes ledger rows), `#876` (`#748` partial — edits no longer overwritten by a running check, no event journaled or paid for twice, deploy rate limit).
**Verified:** lint, typecheck, Vitest (5,190 passed, 22 skipped on the last branch) and CI on each PR.
**Not verified:** Nothing deployed. No browser check of the new notices; `after()` not checked on Vercel; new analyst MongoDB writes tested against mocks only.

## 2026-12-29 — Phase 2 dashboard outages, research hardening and screener ingest (#877, #878, #685)

**What changed:** Same method as the entry above. `#877` (`#715` partial — outages no longer shown as empty data, data-service records validated), `#878` (`#744` partial — abort reaches web calls, note sync in `after()`, exports strip images and HTML, 503 on outages) and the `#685` PR (ingest rows validated, batched upserts, token checked before validation, impossible filters refused).
**Verified:** lint, typecheck, Vitest, pytest for the screener change, and CI.
**Not verified:** Nothing deployed. No live model, live Screener.in or production checks; `tests/test_screener_db.py` needs a throwaway Postgres and is skipped in CI.

## 2026-12-29 — Deploy of 2a1f3e9 and data service 00016-9ct

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00016-9ct`, rollback `00015-25w`) and then the app (`2a1f3e9`, v0.7.0, no version bump). Production already ran `acd3890` beforehand, so only `#874`–`#879` were new to the app.
**Verified:** deploy script smoke checks; `/api/version` → `2a1f3e9`; data service `/health`, `/ipos`, `/screener`, `/screener/stats`, `/companies/TCS`, `/indices` → 200 and both screener ingest routes → 401 without a token; no errors in the new revision's logs at check time; signed-out visitors are sent to sign-in on protected pages.
**Not verified:** signed-in pages, the next scheduled screener refresh against the new ingest validation, live AI calls, a real phone or screen reader.

