# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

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

## 2026-12-30 — Price history speed, scraper gaps and lender debt alerts

**What changed:** Merged `#956` (`#944`), `#957` (part of `#946`) and `#958` (`#936`). Filed `#950`–`#955`.
**Verified:** tests first; a reviewer found the AI summary could compare a 15-month period with a 12-month one, fixed with a test; CI.
**Not verified:** nothing from this batch is deployed; price history speed only measured locally (4.8 s to 1.2 s). Bank borrowings left unread pending a decision on `#946`.

## 2026-12-30 — Deploy of 8e357d8 and data service 00021-jkd

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00021-jkd`, rollback `00020-wgg`) and then the app (`8e357d8`, v0.7.0, no version bump).
**Verified:** deploy smoke checks; price, statement, ratio and news requests on the data service; error log of the new revision (see the report).
**Not verified:** signed-in pages; price history refill time under the app's 14 parallel requests; irregular periods on a stock page.

## 2026-12-30 — Stale refresh values, lender figures and multi-year growth

**What changed:** Merged `#961` (`#950`), `#962` (`#953`) and `#963` (`#955`). Filed `#959` and `#960`.
**Verified:** tests first; a reviewer found no blocking problems; CI.
**Not verified:** none of the three is deployed; no browser check of the growth figures.

## 2026-12-30 — Fund overlap, watchlist errors, debt highlighting and period gaps

**What changed:** Merged `#966` (`#954`), `#967` (`#915`), `#968` (`#905`) and `#969` (`#929`, `#930`). Filed `#964` and `#965`.
**Verified:** tests first; a reviewer found that half-yearly SME filings would have silenced promoter alerts, fixed before merge; CI.
**Not verified:** not deployed; no browser check; the half-yearly rule was not reviewed by the reviewer again or checked against real SME data.

## 2026-12-30 — Deploy of c2b35d9 and data service 00022-f64

**What changed:** On the maintainer's "deploy and continue", deployed the data service (Cloud Run `00022-f64`, rollback `00021-jkd`) and then the app (`c2b35d9`, v0.7.0).
**Verified:** deploy smoke checks; price, ratio, balance sheet, shareholding and news requests on the data service; no errors on the new revision at check time.
**Not verified:** signed-in pages; watchlist errors, growth figures and Advisor wording in a browser.
