# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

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

## 2026-12-31 — Import cap, unknown alert symbols and status page doc

**What changed:** On the maintainer's "merge and continue", merged `#1015` (`#973`, closed). Then merged `#1017` (`#1010`) and `#1018` (`#906`). Filed `#1016`.
**Verified:** tests first for the review fix (the first route tests were written after the code); a reviewer found a Yahoo outage would refuse valid ETF alerts, fixed; CI.
**Not verified:** not deployed; no live check against Yahoo or the data service; alerts already saved on unknown symbols are unchanged.

## 2026-12-31 — Deploy of d880684 and data service 00026-tcr

**What changed:** On the maintainer's "deploy", deployed the data service (Cloud Run `00026-tcr`, rollback `00025-fhj`) and then the app (`d880684`, v0.7.0).
**Verified:** deploy smoke checks; statement, ratio, price, news and quote requests; no errors on the new revision at check time.
**Not verified:** whether the next indexing run stops the 429s (`#995`); cold start times; signed-in pages.

## 2026-12-31 — Issue checkpoints for resuming work across agents

**What changed:** `#1019`: `npm run checkpoint` keeps one comment per issue (steps, next action, decisions, failed attempts) and `resume N` adds the live git state. Rule in `AGENTS.md`, ADR 0124. Say "Resume issue N" to any agent.
**Verified:** unit tests; tried on `#1019` itself; a reviewer found 7 problems (worst: a failed read could overwrite the shared checkpoint), fixed with tests; CI.
**Not verified:** not yet resumed by a different provider's agent; the offline path only through its pure function; fixes not reviewed again.

## 2026-12-31 — Symbol checks and checkpoint step marks

**What changed:** Merged `#1022` (`#1021`, the checkpoint command takes the marks as well as the words) and `#1023` (`#1016`, one symbol check for alerts, watchlists, conviction board and guardrails).
**Verified:** tests first; read-only review of `#1016` found nothing blocking; CI. `#987`'s warning was already merged in `#1005`.
**Not verified:** not deployed; no live check against Yahoo or the data service; the guardrail lookup burst on large imports is noted on `#995`, unmeasured.

## 2026-12-31 — Deploy of 8ece248

**What changed:** On the maintainer's "deploy", deployed the app (`8ece248`, v0.7.0). The data service is unchanged (`00026-tcr`).
**Verified:** the deploy smoke checks.
**Not verified:** signed-in pages, watchlist and alert writes in production.

## 2026-12-31 — Acted on the two workflow audits

**What changed:** `#1024`: HANDOFF cut from 77 KB to 8 KB (old text archived, size test), `npm run state`, `needs-decision` label, migration guard for remote databases, stricter permission list, small-change and review rules. Outside the PR: merged local branches deleted, stale memory notes corrected, `#1025` and `#1026` filed. Findings about the global `~/.claude` setup were left out, as the maintainer asked.
**Verified:** tests first for the guard, size cap and state command; a read-only review, its findings fixed; CI.
**Not verified:** the review fixes were not reviewed again; the guard was not run against a real remote database; no other provider's agent has started from the new handoff.

## 2026-12-31 — Branch protection, iCloud exclusion and maintainer decisions

**What changed:** On the maintainer's yes: admin enforcement on and `e2e` required (`#1028`). Excluded the checkout from iCloud sync, tested first on throwaway folders. Separate dev databases declined (`#1025`). Neon rotation decided, not yet done (`#180`).
**Verified:** protection read back; iCloud reports the folder excluded and a new file untracked; file count and `git fsck` unchanged.
**Not verified:** whether the exclusion survives a restart or macOS update (the attribute is undocumented).

## 2026-12-31 — Neon password rotated

**What changed:** The maintainer reset the Neon password and stored it as secret version 2 (`#180`). Their redeploy failed on the system Python 3.9; redeployed as `00027-nm2` with the service's Python. The deploy script now picks that Python itself.
**Verified:** data, IPO, screener and news requests answered; no errors or password failures on the new revision; smoke test passed.
**Not verified:** the old Vercel data-service project's variables (paused project).
