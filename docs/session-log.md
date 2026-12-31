# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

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

## 2026-12-30 — Small fixes and the minimatch alert

**What changed:** Merged `#974` (`#913`), `#977` (`#916`), `#978` (`#890`), `#979` (`#975`, Dependabot alert 13), `#980` (`#964`), `#981` (`#965`), `#982` (`#951`), `#983` (`#932`), `#984` (`#911`). Filed `#970`–`#973`, `#976`. Left `#945` unchanged with the reason on the issue.
**Verified:** tests first; two reviewers; the new screener SQL run on a real local Postgres; CI; alert 13 reads `fixed`.
**Not verified:** nothing deployed; no browser check; the data service image (`#932`) not built locally. Rows already stored with a wrong `annual` label (`#965`) are not rewritten.

## 2026-12-30 — Deploy of 767c04b and data service 00023-25w

**What changed:** On the maintainer's "deploy and continue", deployed the data service (Cloud Run `00023-25w`, rollback `00022-f64`) and then the app (`767c04b`, v0.7.0).
**Verified:** deploy smoke checks; price, statement and screener requests; app screener facets 200; no errors and no "Permission denied" lines on the new revision at check time.
**Not verified:** that a price fetch from Yahoo ran on the new revision, so `#932` is not yet proven; signed-in pages.

## 2026-12-30 — Filing periods, sector exclusion and table marks

**What changed:** Merged `#986` (`#970`), `#990` (part of `#976`), `#991` (`#988`), `#992` (`#972`), `#993` (`#971`) and `#994` (`#960`). Filed `#985`, `#987`–`#989`.
**Verified:** tests first; two reviewers. They caught a cleanup SQL on `#976` that could delete real year-end rows (replaced before anyone ran it) and March cash flow being marked as a quarter (fixed). CI.
**Not verified:** not deployed; `#970` not checked against a real filing; no browser check. The corrected SQL has not been run.

## 2026-12-30 — Deploy of 211659a and data service 00024-lh4

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00024-lh4`, rollback `00023-25w`) and then the app (`211659a`, v0.7.0).
**Verified:** deploy smoke checks; balance sheet, cash flow, ratio, price and screener requests; no errors on the new revision at check time.
**Not verified:** signed-in pages and the new column marks in a browser; the `#976` cleanup SQL has not been run.

## 2026-12-31 — Lender sector, expired news, cash flow, cold start, sector names

**What changed:** Merged `#999` (`#959`), `#1000` (`#943`), `#1001` (`#903`), `#1002` (`#985`), `#1003` (part of `#942`), `#1004` (`#989`), `#1005` (part of `#987`) and `#1006` (`#921`). Filed `#995`–`#998`. Left `#947`, `#952` open with reasons; `#973` held for the maintainer.
**Verified:** tests first; two reviewers; the statement freshness fix on a local Postgres; CI.
**Not verified:** not deployed; the data service image with `compileall` not built locally; no browser check; `#985` not checked against a real filing.

## 2026-12-31 — Deploy of edcdb43 and data service 00025-fhj

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00025-fhj`, rollback `00024-lh4`; the image with compiled Python built) and then the app (`edcdb43`, v0.7.0). `#973` not merged.
**Verified:** deploy smoke checks; cash flow, ratio, price, news and screener requests; no errors on the new revision at check time.
**Not verified:** cold start times; signed-in pages and the Advisor warning in a browser.

## 2026-12-31 — Cron history, quarter marks, statement history and indexing

**What changed:** Merged `#1009` (`#998`), `#1011` (`#1007`), `#1012` (`#997`), `#1013` (part of `#995`) and `#1014` (part of `#996`). Filed `#1008` and `#1010`. No rate limit changed.
**Verified:** tests first; two reviewers found three problems (lost self-hosted job history, a year end after a transition year, three bad reports blocking a whole host), all fixed before merge; CI.
**Not verified:** not deployed; whether batching stops the 429s; those three review fixes were not reviewed again.
