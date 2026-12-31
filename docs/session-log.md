# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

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

## 2026-12-31 — Alert hardening and public API errors

**What changed:** Merged `#1036` (part of `#661`) and `#1037` (part of `#726`), from separate worktrees while another agent did `#1032`. Filed `#1035`. No rate limit changed.
**Verified:** tests first; a read-only review of each found nothing blocking; CI on `main` at `76ed7ba`; no open Dependabot alerts.
**Not verified:** not deployed; no live MCP client or data-service outage tried.

## 2026-12-31 — Deploy of 76ed7ba

**What changed:** On the maintainer's "deploy", deployed the app (`76ed7ba`, v0.7.0): error tracking, the privacy page paragraph, alert hardening and public API errors. Data service unchanged (`00027-nm2`).
**Verified:** deploy smoke checks; the privacy paragraph is live; the error-report endpoint refuses an anonymous request.
**Then, on the maintainer's yes:** opened all 32 signed-in pages in their Chrome, read-only: none showed an error screen or a failed request, and the last 50 event log rows were all `info`.
**Not verified:** clicking, saving, figures or phone layout; that a real production error reaches the System page.

## 2026-12-31 — End of session summary

**Done today:** security-first follow-ups and reliability fixes (`#1005` to `#1018`), issue checkpoints for resuming work in any agent (`#1020`), the workflow audit actions (`#1027`), error tracking and a signed-in page check (`#1030`), alert hardening and public API errors (`#1036`, `#1037`). Neon password rotated; admin enforcement and required `e2e` on; checkout excluded from iCloud. Production is `76ed7ba`, data service `00027-nm2`.
**Waiting on the maintainer:** `gh issue list --label needs-decision`; whether to require `EMAIL_UNSUBSCRIBE_SECRET` (`#661`); whether to send one test error report to production.
**Not verified:** actions and figures on signed-in pages; a real production error arriving; no other provider's agent has resumed from a checkpoint yet.


## 2026-12-31 — Deploy of db8fb94

**What changed:** Merged `#1040` (`#1035`) and `#1041` (`#1038`), filed `#1039`, then on the maintainer's "deploy" deployed the app (`db8fb94`, v0.7.0). Data service unchanged (`00027-nm2`).
**Verified:** CI on `main`; deploy smoke checks.
**Not verified:** the outage answers in production.

## 2026-12-31 — Start from the user

**What changed:** `#1042`: `AGENTS.md` requires a user brief before building and a first-time-user check after (ADR 0125); issue, PR and feature page templates and the new-issue skill ask for it.
**Verified:** agent-folder and docs tests; the issue form parses; CI.
**Not verified:** no feature has been built under the rule yet. Who the product is mainly for is still undecided, and no real user has been observed.

## 2026-12-31 — Who MarketMitra is for

**What changed:** recorded the maintainer's audience statement in `AGENTS.md`. Filed `#1044` (needs a decision): without an AI key, holdings get price alerts but no company news.
**Verified:** read the code and feature pages for the gap.
**Not verified:** the gap has not been tried with a real hosted account.


## 2026-12-31 — Say when nothing is watching

**What changed:** `#1044` (`#1049`): without a working AI key, onboarding, the Agents page, the landing page and docs say holdings are not watched and what still works. Filed `#1046`, `#1047`, `#1048` (needs a decision).
**Verified:** first version reviewed and viewed locally at desktop and 390px; CI on the final version.
**Not verified:** the follow-up fixes were not reviewed or viewed; nothing checked in hosted mode; not deployed.

## 2026-12-31 — Deploy of 31056fb

**What changed:** on the maintainer's "deploy and continue", deployed the app (`31056fb`, v0.7.0): the no-key wording. Data service unchanged.
**Verified:** deploy smoke checks. **Not verified:** the new wording on the hosted screens.

## 2026-12-31 — Self-host alerts and a dependency update

**What changed:** `#1046` (`#1051`): a self-host now checks price alerts while the app runs, `local` user only; on every install, price alerts no longer fire on an earlier day's quote. `#1033` (`#1050`): semver updated. Filed `#1052`.
**Verified:** tests first; CI. The first version of the alerts fix was reviewed.
**Not verified:** the review follow-ups were not reviewed again; no self-host scheduler run against a database; no alert observed on a real holiday; not deployed.

## 2026-12-31 — Three small fixes

**What changed:** `#1052` (`#1055`): the backup quote carries the exchange's time, or none. `#1047` (`#1056`): a failed symbol search no longer covers Add; symbols can be typed while it is down. `#1039` (`#1057`): conviction IPOs and research no longer read an outage as missing. Filed `#1053`, `#1054`.
**Verified:** tests first; CI.
**Not verified:** not reviewed separately, not tried in a browser, not deployed; the exchange timestamp formats were not checked against a live response.

## 2026-12-31 — Deploy of 1e66af0 and the data service

**What changed:** on the maintainer's "deploy": data service `00028-6h4`, then the app (`1e66af0`, v0.7.0).
**Verified:** deploy and smoke checks.
**Found:** the data service's backup quote returns nothing because NSE answers 403, also on the two earlier revisions; filed `#1058` (needs a decision). So `#1052` could not be checked live.

## 2026-12-31 — Price time and fund outage

**What changed:** `#1053` (`#1060`): a price with no market time no longer claims the fetch time. `#1054` (`#1061`): conviction funds and the comparison report no longer read an outage as missing. Filed `#1059`.
**Verified:** tests first; CI.
**Not verified:** not reviewed separately, not tried in a browser, not deployed.

## 2026-12-31 — News refresh and the fund page

**What changed:** part of `#1059` (`#1062`): the fund page no longer says "not found" during an outage. Part of `#942` (`#1064`): news pages show stored headlines and refresh after; other callers still wait. Filed `#1063`.
**Verified:** tests first; CI. The first version of the news change was reviewed.
**Not verified:** the review fixes were not reviewed again; not tried in a browser or against Cloud Run; not deployed (news needs a data service deploy).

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
