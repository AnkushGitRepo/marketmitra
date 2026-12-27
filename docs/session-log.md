# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

## 2026-12-25 — Follow-up phase begins: cron auth (#666) and rate-limiter headers (#670)

**What changed:** After the 17-feature programme, started the follow-up issues, security first. #666 (PR #762): five job routes had their own `authorize()` that ran without `CRON_SECRET` outside production; they now share `authorizeCronOrSelfHost` (no secret is allowed only for a non-hosted, non-Vercel, non-production process), and `cronRoutesAuth.test.ts` fails if a cron route writes its own. #670 (PR #763, issue stays open): the rate limiter reads `x-vercel-forwarded-for` and `x-real-ip` only when `VERCEL` is set, else the last `x-forwarded-for` hop, else one shared bucket.
**Decisions:** kept production-mode refusal for self-host so nothing got looser. Left open on #670: the token IP pre-guard failing open, `/api/ai` `/api/insights` `/api/mcp` skipping the proxy guard, and whether hosted should fail closed (maintainer decision).
**Verified:** lint, typecheck, vitest (4,806 passed, with and without `MONGODB_URI`), pytest (679, last run at #757), CI on both PRs including e2e.
**Not verified:** a real Vercel preview or production, a browser; none is deployed.

## 2026-12-25 — Follow-up: self-host Host check against DNS rebinding (#667)

**What changed:** `src/proxy.ts` refuses an unknown `Host` with 403 in self-host mode (`src/lib/security/hostGuard.ts`, ADR 0117): `localhost`, `*.local`, any IP address, the app URL's host and `SELF_HOST_ALLOWED_HOSTS`. **Breaking** for a self-host opened under another name.
**Decisions:** IP addresses are allowed, which is wider than the issue proposed: rebinding needs a domain name, and LAN use by IP keeps working.
**Verified:** lint, typecheck, 4,841 tests, a production build in a clone, and forged Host headers against that build (403), with local and listed names answered. One read-only security review: no bypass; its three low items fixed.
**Not verified:** a browser-driven rebinding attempt, LAN access from a second machine, CI at the time of writing.

## 2026-12-25 — Follow-up: encryption-key rotation and key exposure (#721, part)

**What changed:** ADR 0118. Stored secrets are `v1.<key id>.…`, bound to user and field; `SETTINGS_ENC_KEY_PREVIOUS` still decrypts; unreadable keys and channels ask to be re-entered; `scripts/reencrypt-secrets.mjs` moves values to the current key. Keys are masked to the last 4 characters and removed from provider error text.
**Decisions:** kept the `SETTINGS_ENC_KEY` name. The erase-window race in #721 was already fixed. Export coverage belongs to #739 and re-verification to #738.
**Verified:** lint, typecheck, unit tests; the script against a throwaway local database (dry run, apply, read back with the new key only).
**Not verified:** the Settings, onboarding and Alerts screens in a browser with an unreadable value; nothing on production, and the script was never run there. A rollback past this change cannot read secrets saved after it.

## 2026-12-25 — Triage of all open issues and two waves of fixes (#768 to #776)

**What changed:** four read-only reviewers triaged the open issues; engineers in separate worktrees fixed them in non-overlapping areas, and a code reviewer checked the alert, account and rate-limit changes before merge. See the Start here block for what was fixed and what is left. New issues #766 and #767 were filed and closed; #657 and #658 closed.
**Verified:** each PR passed lint, typecheck, tests and CI (build, e2e, python, CodeQL) before merging.
**Not verified:** nothing was checked in a browser, against a real database or live data source, or in production. No speed-up was measured. Nothing was deployed.

## 2026-12-25 — Approved removals, token rules, export and shared controls (#778 to #782)

**What changed:** on the maintainer's approval the old multi-agent system was removed, access tokens became read-only and allow-listed, and account deletion asks for re-verification; also a complete data export, shared menu/tab/status behaviour, 44px touch targets and a catch-up of 20 feature pages. The floating AI widget stays.
**Verified:** lint, typecheck, tests and CI on each PR; security reviews of the export and token changes found no code blocker.
**Not verified:** no browser, phone, screen reader, real database or live Clerk check. Nothing deployed.

## 2026-12-25 — Production deploy of #778 to #782 and the earlier fix waves

**What changed:** with the maintainer's go-ahead, deployed the data service (Cloud Run `00015-25w`, rollback `00014-hg7`) and then the app at `d5c7afe` (0.7.0, no release). No migration or new required variable. Removed one identical stray `gmp 2.py` first.
**Verified:** pytest 694 passed, 22 skipped; data service `/health`, `/ipos`, `/screener/stats`, a company, peers and fund facets; `deploy:prod` smoke test; `/status` shows the three cron sources; anonymous calls to protected routes refused; no error logs in the first minutes.
**Not verified:** any signed-in page, account re-verification with a Google-only account, phone layout, a scheduled job run after the deploy. The last probe before the deploy had reported the data service not responding (cause not confirmed).

## 2026-12-25 — Second confirmation for "Delete now" (#783)

**What changed:** "Delete now" and "Erase all data" now take two steps (typed word, then an "Are you sure?" screen) and end on `/account-deleted`. The final button is off for 600 ms, because a double click on "Continue" reached it (found in review, reproduced by an end-to-end test). Merged, not deployed.
**Verified:** end-to-end (self-host, throwaway database, phone width), unit tests, type check, lint. In production, a made-up write token got 403 on the writes tried and on Mitra conversations.
**Not verified:** the hosted path with Clerk; reading with a real token. **Found on phone width (local), not filed:** the screener "Filters" button is hidden behind the bottom navigation; the "All stocks" pill text is top-aligned; the "Add a free AI key" link on News spreads its lines; some buttons are under 40px.

## 2026-12-26 — Phone layout fixes (#785) and second app deploy

**What changed:** the screener "Filters" bar was hidden by a transform the page entrance animation left behind (fixed on 18 pages); the board pill text is centred; the AI key link stays in its sentence. Deployed the app at `14dbe57` with #783; the data service did not change.
**Verified:** 11 end-to-end and 5,034 unit tests, CI, the deploy smoke test, `/account-deleted` in production.
**Not verified:** signed-in pages in production, a real phone, Clerk re-verification.

## 2026-12-26 — Phone touch targets (#787)

**What changed:** tabs and chips on News, Alerts, Settings, the screener and Mitra chat have 44px tap areas; Mitra's skill chips scroll in one row on phones; the Alerts "Manage" link stays in its sentence. Merged, not deployed.
**Verified:** 18 end-to-end and 5,034 unit tests, type check, lint, screenshots at 390px (local).
**Not verified:** a real phone; controls that only appear with data or in open sheets and dialogs.

## 2026-12-26 — Third app deploy (#788)

**What changed:** deployed the app at `6434622` with the touch target fixes; data service unchanged.
**Verified:** deploy smoke test, no error logs in the first minutes.
**Not verified:** signed-in pages, a real phone.

## 2026-12-26 — Skill Vault keyboard focus (#754, part)

**What changed:** the Skill Vault is now a native modal dialog (focus contained and returned). Merged, not deployed.
**Verified:** 19 end-to-end and 5,034 unit tests, type check, lint. **Not verified:** screen reader, real phone, production.

## 2026-12-26 — Handover to Antigravity

**What changed:** `docs/HANDOFF.md` "Start here" rewritten for a new agent; no code changes. Found that the 03:15 UTC `status-check` failure was a data-service cold start (8.8 s, probe limit 5 s); no issue opened yet.
**Verified:** production app is `6434622`, `/status` and the data service `/health` answer.
**Not verified:** the lost-message bug in Mitra chat (#754) has not been reproduced. #789 is merged, not deployed.

## 2026-12-26 to 2026-12-27 — Phase 2 design & a11y passes (#790, #754, #705, #699, #734, #687, #693, #662, #722, #717, #808, #681)

**What changed:** Closed 10 open Phase 2 issues plus 2 newly filed bugs (`#790` fundamentals probe cold-start timeout, `#808` remaining `11px` `--text-2xs` labels on `/status`). Open issues dropped from 66 to **56**. Deployed `e02f62a` (v0.7.0) to production with `#790`, `#754`, `#705`, `#699`, `#734`, `#687`, `#693`, `#662`, `#722`, and `#717`; subsequently merged `#808` (`3c6586f`) and `#681` (`fd9c0af`, Portfolio design & a11y pass) on `main`.
**Process update:** Maintainer clarified PR commit hygiene — use multiple logical commits per PR (splitting logic, UI/a11y, CSS tokens/type, and trailing docs commits). Recorded in `AGENTS.md` rule #3.
**Verified:** Smoke checks passed on `e02f62a`. Signed-in live browser verification passed on `/dashboard`, `/settings`, `/ipos`, `/screener`, `/funds`, and `/alerts` (0 console errors, 0 4xx/5xx, 0 `< 12px` text); `/status` flagged 19 `11px` spans via `--text-2xs` (fixed in `#808`). All PRs passed 9/9 CI checks (`styleGuard.test.ts` caught `--app-bg` on `#681`, switched to `--app-bg-top`).
**Not verified:** `#808` and `#681` are merged on `main` (`fd9c0af`) but not yet deployed; `/dashboard` had no currently open IPOs to spot-check the `Mainboard` tag and `−` GMP live; real phone and screen reader checks remain unverified.

## 2026-12-27 — Remaining design passes (#711, #743, #749, #759), deploy of 8e2eb26, and live polish (#816)

**What changed:** Shipped multi-commit PRs (code, CSS tokens/12px, trailing docs commits) for `#711` (Stock page, PR #812), `#743` (Research & Notes, PR #813), `#749` (Analyst desk, PR #814), and `#759` (Mitra Advisor, PR #815), plus the `AGENTS.md` multi-commit rule update (PR #811). Deployed `8e2eb26` (v0.7.0) to production. Filed and fixed `#816` for the last 8 sub-`12px` labels caught live (`ProChart.module.css`, `/notes` & `/agents` eyebrows) and the leftover `"smart money"` wording in `MitraBrief`. Open issues: 52 (51 once `#816` merges).
**Verified:** Smoke checks passed on `8e2eb26`. Signed-in live browser checks (1280×800, 0 console errors, 0 4xx/5xx): `/status` (`0` `< 12px`), `/portfolio` (`0` `< 12px`, `.srOnly` summary), and `/research` (`0` `< 12px`) passed; `/stock/TCS` showed `"Ownership · 2026-09-30"` and disclaimer, `/notes` showed `0` `aria-current="false"`, `/agents` showed `0` `aria-live="polite"`.
**Not verified:** `#816` is in PR (not yet deployed); real phone and screen reader checks remain unverified.

## 2026-12-27 — Phase 2 tests, auth path, copy and token polish (#816 to #735)

**What changed:** Shipped 11 multi-commit PRs (all passing 9/9 CI checks), bringing open issues from 52 down to **42** (24 original issues closed plus 2 newly filed bugs since the start of the cycle at 66): `#816` (PR #817, remaining sub-`12px` rules & `ownership` copy), `#740` (PR #818, Account pages design/a11y), `#669` (PR #819, `proxy.ts` behavioural tests + bidirectional route sync), `#668` (PR #820, PAT `auth()` skip + `getCurrentUserId` React `cache()`), `#718` (PR #821, `portfolioHistory` & `/api/markets/overview` tests + `api.dharun.dev` doc), `#709` (PR #822, `/api/stock/[ticker]/live` tests + pledge copy + `yahoo-finance2` doc), `#672` (PR #823, auth logo label, sample carousel caption & `--text-xs`/tokens), `#727` (PR #824, `Scheduled-job secret` copy, method-chip tokens & `12px`), `#723` (PR #825, usage `logEvent`, guardrails `503` + route tests), `#728` (PR #826, `/api/mcp` route tests + `api-surface.md` tool count 7 → 10), `#735` (PR #827, `pausedJob` & `meter` unit tests).
**Verified:** Each PR passed `eslint`, targeted Vitest suites, `styleGuard.test.ts` where CSS changed, and all 9 CI checks (`build`, `e2e`, `python`, CodeQL, Dependency review, GitGuardian).
**Not verified:** Production still runs `8e2eb26` — none of `#816` through `#735` is deployed yet. Real phone and screen reader checks remain unverified.
