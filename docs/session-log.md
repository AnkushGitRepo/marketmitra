# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

## 2026-12-29 — Phase 2 dashboard outages, research hardening and screener ingest (#877, #878, #685)

**What changed:** Same method as the entry above. `#877` (`#715` partial — outages no longer shown as empty data, data-service records validated), `#878` (`#744` partial — abort reaches web calls, note sync in `after()`, exports strip images and HTML, 503 on outages) and the `#685` PR (ingest rows validated, batched upserts, token checked before validation, impossible filters refused).
**Verified:** lint, typecheck, Vitest, pytest for the screener change, and CI.
**Not verified:** Nothing deployed. No live model, live Screener.in or production checks; `tests/test_screener_db.py` needs a throwaway Postgres and is skipped in CI.

## 2026-12-29 — Deploy of 2a1f3e9 and data service 00016-9ct

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00016-9ct`, rollback `00015-25w`) and then the app (`2a1f3e9`, v0.7.0, no version bump). Production already ran `acd3890` beforehand, so only `#874`–`#879` were new to the app.
**Verified:** deploy script smoke checks; `/api/version` → `2a1f3e9`; data service `/health`, `/ipos`, `/screener`, `/screener/stats`, `/companies/TCS`, `/indices` → 200 and both screener ingest routes → 401 without a token; no errors in the new revision's logs at check time; signed-out visitors are sent to sign-in on protected pages.
**Not verified:** signed-in pages, the next scheduled screener refresh against the new ingest validation, live AI calls, a real phone or screen reader.

## 2026-12-29 — Dependency updates and Phase 2 status, API and funds ingest (#872, #873, #880 to #882)

**What changed:** Merged Dependabot `#872` (10 minor/patch) and `#873` (MongoDB driver 8), plus `#880` (`#733` partial), `#881` (`#726` partial) and `#882` (`#691` partial).
**Verified:** MongoDB 8 release notes checked against every index call (standard options only); `yahoo-finance2` 4.1.0 returned a live quote, chart and search locally; CI on each PR; separate reviewer on each code PR.
**Not verified:** Nothing from this batch is deployed. MongoDB 8 not tried against the production cluster; new `/status` and `/system` states not checked in a browser; the fund refresh has not run with the new code.

## 2026-12-29 — Deploy of 2d8a93d and data service 00017-cds

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00017-cds`, rollback `00016-9ct`) and then the app (`2d8a93d`, v0.7.0, no version bump).
**Verified:** deploy smoke checks; data service main endpoints 200 and ingest routes 401 without a token; `/api/status` operational. Signed-in, read-only in Chrome: the holdings, watchlist, alert, notification, Mitra conversation and memory, note, analyst, key, conviction and model APIs answered 200 on MongoDB driver 8; `/dashboard`, `/portfolio`, `/screener`, `/status` and `/mitra` rendered; no console errors on the final page.
**Not verified:** no writes on driver 8 were exercised by hand; fund refresh and screener refresh not yet run against the new code.
**Noticed, not investigated:** the 30-day status history shows the data service down on a run of days from about 9 to 26 December; the Screener's low-debt filter lists companies with negative debt to equity (for example -101x).


## 2026-12-29 — Negative net worth fixes and side findings

**What changed:** Merged `#887` (`#883`), `#891` (`#886`), `#901` (`#885`), `#902` (`#892`) and `#904` (`#897`). Added the side-findings rule to `AGENTS.md` and filed `#884`–`#900` and `#903` from what was noticed along the way. Investigated `#884`: very likely false outages from the old 5 s probe timeout meeting data service cold starts.
**Verified:** tests first for each fix; typecheck, tests and CI on each PR; screener SQL on a throwaway Postgres; a reviewer on `#886` and `#885`.
**Not verified:** nothing from this batch is deployed; no browser check of the SIP card or a generated report. `#902` and `#904` had no separate reviewer.

## 2026-12-29 — Cold starts, status probe retry and Word export

**What changed:** Merged `#908` (`#894`), `#909` (part of `#884`: the scheduled probe retries once) and `#910` (`#898`). Filed `#905`–`#907`.
**Verified:** tests first, a separate reviewer over all three, typecheck, tests and CI.
**Not verified:** nothing deployed; no real cold start against production; no file opened in Word. Watch `status-check` for a day after the deploy.

## 2026-12-29 — Deploy of 4d8e7e8 and data service 00018-8d5

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00018-8d5`, rollback `00017-cds`) and then the app (`4d8e7e8`, v0.7.0, no version bump).
**Verified:** deploy smoke checks; `/api/status` components operational; search answered; the live Screener returns no negative debt/equity or P/B in the first 500 rows of the max-filter and low-to-high queries.
**Not verified:** signed-in pages, SIP card, a generated report or Word file; rows affected by `#897` change only after the next screener refresh; watch `status-check` for a day.

## 2026-12-30 — Outages shown as unavailable, negative net worth explained

**What changed:** Merged `#917` (`#888`, `#889`), `#918` (`#907`), `#919` (`#893`) and `#920` (a `#907` review point). `/api/search` now answers 503 during an outage. Analyst debt limits count negative net worth as breached. Filed `#912`–`#916`.
**Verified:** tests first, a reviewer over the first three, typecheck, tests and CI; status-check runs since the deploy passed.
**Not verified:** nothing from this batch is deployed; no browser check of the new unavailable states. `#920` had no separate reviewer.

## 2026-12-30 — Status history gate, remaining negative net worth gaps, kill rules

**What changed:** Merged `#924` (`#895`), `#925` (`#914`), `#926` (`#900`), `#927` (`#899`) and `#928` (`#912`). Filed `#921`–`#923`.
**Verified:** tests first, a reviewer over the first three, typecheck, tests and CI.
**Not verified:** nothing from this batch is deployed. `#927` and `#928` had no separate reviewer and no browser check. After deploy, today's `systemUptimeDays` documents should carry `writtenBy: 'hosted'`.

## 2026-12-30 — Data service 5xx causes and Advisor lender and year-gap fixes

**What changed:** Merged `#935` (`#896`), `#937` (`#922`) and `#938` (`#923`). Filed `#929`–`#934` and `#936`.
**Verified:** tests first; a reviewer found a blocker in `#896` (a reconnect per news item) and in `#922` (all Financial Services exempted), both fixed before merge; typecheck, tests and CI.
**Not verified:** nothing from this batch is deployed; no timing against Neon; lender industry names come from the taxonomy, not live data. The two blocker fixes were not reviewed again.

## 2026-12-30 — Peer table layout and NSE blocking

**What changed:** Merged `#941` (`#934`). `#933` left unchanged: NSE blocks automated requests; a maintainer decision is noted on the issue. Filed `#939` and `#940`.
**Verified:** tests first, a reviewer that parsed 16 live Screener pages, CI.
**Not verified:** not deployed; stored peer rows refresh only after their TTL.

## 2026-12-30 — Deploy of bcf9ba7 and data service 00019-4bk

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00019-4bk`, rollback `00018-8d5`) and then the app (`bcf9ba7`, v0.7.0, no version bump).
**Verified:** deploy smoke checks; `/api/status` components operational; search, SIP, news, IPO and peer requests answered 200 (NEWGEN 5 peers, EQUITASBNK 7); no errors yet on the new revision.
**Not verified:** signed-in pages, the new unavailable states, Advisor and analyst changes in use. After the next `status-check`, today's `systemUptimeDays` documents should carry `writtenBy: 'hosted'`. Existing analysts and kill rules may alert at their next check.
**Noticed:** refreshing `/news` requests often exceed 15 s, also before this deploy (`#942`).

## 2026-12-30 — Standalone-only companies and slow news refresh

**What changed:** Merged `#948` (`#940`: about 624 of 3,196 Screener rows had no ratios or sector) and `#949` (part of `#942`). Filed `#943`–`#947`.
**Verified:** tests first; a reviewer checked 14 live Screener pages and found two retry faults in the news fix, both fixed before merge; CI.
**Not verified:** neither is deployed; news timings not measured on Cloud Run; the two news fixes were not reviewed again. Screener rows fill in over about 8 days of refreshes after a deploy.

## 2026-12-30 — Deploy of data service 00020-wgg

**What changed:** On the maintainer's "ok, deploy and continue", deployed the data service only (`2aeb81d`, Cloud Run `00020-wgg`, rollback `00019-4bk`); no app files had changed.
**Verified:** smoke checks; a refreshing `/news` answered in 9.3 s and six companies in 4.0 s; company and peer requests 200; no errors on the new revision.
**Not verified:** one timing sample each, not a cold start; screener rows for standalone-only companies fill in over about 8 days.
