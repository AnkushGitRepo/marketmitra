# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

## 2026-12-16 (evening): open issues

Merged #586 to #594 (question card, empty replies, Gemini 4 Argon retired, IPO brief figures, fund what-if, Playwright, cash switch, IPO schedule). Closed #412 and #414. **Not deployed**; see POST-PAUSE-CHECKS for what to check after the next deploy.

Later: deployed `6c086c3`; checked on production: question card, rewritten IPO briefs, fund what-if. Closed #410, #413, #573. Not checked: a research turn on the new model list.

## 2026-12-17 — IPO GMP from ipomarket.in (#599)

**What changed:** InvestorGain removed its GMP column, so GMP now comes from ipomarket.in (PR #600, ADR 0109); rating parses again. Merged; data service deployed (`00014-hg7`).
**Decisions:** ipomarket's terms forbid scraping: accepted at the maintainer's direction. Joined on name and upper price; a miss keeps the stored value.
**Verified:** lint, typecheck, tests, build, CI; after deploy, a `refresh-ipos` run matched 16 IPOs and live `GET /ipos` shows them; smoke passes.
**Not verified:** the signed-in IPO page, ipomarket's answer to Cloud Run addresses, `refresh-ipos` often times out (separate, not filed).

## 2026-12-19 — Mitra orb mascot (#601) and InsightCard removal (#603)

**What changed:** Mitra's face is now one component, `MitraOrb` (teal orb, ten poses, eyes follow the pointer, crisp below 28px, reduced-motion safe), replacing the mint visor character everywhere (PR #602, ADR 0110, design kit 8.14). Poses are driven by `presenceState` / `useMitraPresence`: reply stages, typing, dictation, failure, a 2.6s `done` hold and sleep after 2 minutes idle; Mitra chat has one header orb for the whole conversation. The unused `InsightCard` and its mapper were deleted and archived (PR #604). Deployed `e5c0b8b` with the maintainer's go-ahead.
**Decisions:** one component, never redrawn; poses chosen only through the tested mappers; amber only for `alert`; `/api/insights/*` routes left alone. `POST /api/insights/stock` looked dead but is an intentional REST-only endpoint (ADR 0056, #152): kept, and documented so it is not mistaken for dead code again (#605). It is not an MCP tool.
**Verified:** lint, typecheck, 4283 tests, build, CI on both PRs; in a local dev server with the chat request faked (no model call, no writes): focus, thinking, done, alert, sleeping; the maintainer confirmed dictation shows listening; after deploy, production reports `e5c0b8b` and smoke passes 6/6.
**Not verified:** the signed-in production UI, the 2-minute sleep timer itself, the writing pose inside the app.

## 2026-12-21 — Analyst Desk redesign: one status rule, memory and search, slim layout (#611, #612, #614, #617, #619)

**What changed:** PR #613 (ADR 0112): one status rule for the desk, the header, the memo and the filters; a detailed morning memo; a 4-tab dossier; priority-sorted compact roster. PR #615: the Mitra orb now shows while an analyst or CIO chat is thinking. PR #616 (ADR 0113): chat grounding and the daily check search the web through the ADR 0111 chain and count against the existing cap; per-analyst memory (facts must cite a page that run's searches returned; only the check writes it; the user can edit) and a 30-day activity record. PR #618: one header and toolbar, quiet holdings as a table, breach evidence (figure against limit and the negative headlines), no doubled ticker. PR #621: compact memo on the page and full memo in the drawer, Watch stock autocomplete, even card grid, a designed `morning-brief` email (preview on `/system/emails`, used for the real send), holder's cost and gain in the brief, and the journal prompt no longer pads price-only moves.
**Decisions:** Harness² in this repo is the offline prompt-eval tooling, so "memory" was built as its own store. The brief stays free of new AI spend: its depth follows the search-grounded journal entries. Rebased branches were published as merges because force-push is denied. #620 closed when its base branch was deleted; #621 replaced it.
**Verified:** lint, typecheck, 4421 tests, `npm run eval:mitra:deterministic`, CI green on every PR; browser on the dev server (header, memo, table, grid, breach evidence from the API, autocomplete, email preview). Deployed `669633c` (0.7.0) with `npm run deploy:prod`; smoke 6/6.
**Not verified:** a live search-grounded check or chat turn (spends the key), the memory add/edit buttons against the database, a real brief email being delivered (the sender address `ALERT_EMAIL_FROM` is reported invalid on `/system/emails`), the signed-in production UI. Sector-index comparison and the multi-agent deep dive button (`/api/agents/run` has no page button) are open.

## 2026-12-25 — Feature docs programme, features 7 to 11 (#701, #707, #714, #720, #725)

**What changed:** One feature page each for news and sentiment, the stock page, the dashboard home, settings (tokens and AI key) and the public API and MCP, each with a five-agent review in section 15 and the small verified fixes made in the same PR (PRs #706, #713, #719, #724 and the one for #725). Highlights: unknown day change and unpriced holdings no longer shown as zero (dashboard); preferences written field by field and the saver queued; account deletion also deletes uploaded chat files; a request id or "invalid model" no longer disables a working AI key; MCP refuses batches, validates symbols and hides tool error text; Mitra's platform tool can no longer reach `/api/system`; API reference samples show a bearer token. `docs/HANDOFF.md` got a short "Start here" progress block and its old dated notes moved to `docs/archive/handoff-status-notes-2026-12.md`.
**Decisions:** larger findings became follow-up issues (#702 to #705, #708 to #712, #715 to #718, #721 to #723, #726 to #728); the handoff update rides in each feature PR, not a separate docs PR.
**Verified:** lint, typecheck, vitest (also with `MONGODB_URI` unset) and pytest on each PR, CI green before each squash merge.
**Not verified:** `npm run build` locally, any browser, any production behaviour; none of these fixes is deployed. Open for the maintainer: #702, #697, #690, #708 (terms and User-Agent), whether the Vercel project sets `NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`.

## 2026-12-25 — Feature docs programme, feature 12 System status (#730, #731)

**What changed:** The System status feature page with a five-agent review in section 15, and the fixes: the probe answers 503 when the system is down (the workflow run fails), only the probe writes uptime history (page views no longer do) and `/api/status` has a 30 s shared cache, the event log creates its TTL and lookup indexes, health checks have time limits, cost switches save by dotted path (and a damaged document can be repaired) and record the actor, the test-email route refuses tokens. Separately (#731, PR #732) the Mermaid sequence diagrams on two pages failed to parse because of `;` and `<placeholder>` text; fixed, with a vitest guard over every feature page.
**Decisions:** larger findings became #733 (history honesty, probe reliability, audit, hardening; needs an ADR), #734 (design and accessibility), #735 (performance, tests, stale docs). ADR 0029 still says history is recorded on every load; the feature page notes the change.
**Verified:** lint, typecheck, vitest and pytest, CI on each PR.
**Not verified:** a browser, the live probe, Atlas indexes, anything in production; none is deployed.

## 2026-12-25 — Feature docs programme, feature 13 Account lifecycle (#737)

**What changed:** The Account lifecycle feature page with a five-agent review in section 15, and the fixes: optional emails skip paused accounts, deletion locks before erasing (atomic `claimForPurge`, forced marker before `delete_now`, one-hour marker after a first purge), the admin users page reads lifecycle ids from `_id`, a failed export is logged.
**Decisions:** larger findings became #738 (re-authentication, notification emails, API pause, purge resilience; needs ADR 0117), #739 (export from the erasure registry, completeness and scale), #740 (design, copy, indexes, tests). The erasure registry itself was found complete.
**Verified:** lint, typecheck, vitest and pytest, CI on the PR.
**Not verified:** the opt-in integration test against a real MongoDB, a browser, Atlas indexes, anything in production; none is deployed.

## 2026-12-25 — Feature docs programme, feature 14 Research (#742)

**What changed:** The Research feature page (company, sector, portfolio and compare reports, themes, notes vault, exports) with a five-agent review in section 15, and the fixes: retrieved passages fenced as untrusted, annual-only figures in the brief, a closed report stream stops and a cut-off one says so, note edits past the limit answer 422, a loss-maker's P/E is no longer "best".
**Decisions:** larger findings became #743 (design and accessibility), #744 (egress policy, abort, concurrency and quota limits, notes hardening; needs ADR 0117), #745 (one shared pipeline, speed, notes list scale, docs and tests). The SSRF guard and export escaping were found sound; the main risk is exfiltration through web tools after a prompt injection.
**Verified:** lint, typecheck, vitest and pytest, CI on the PR.
**Not verified:** a real report against a live model, a browser, anything in production; none is deployed.

## 2026-12-25 — Feature docs programme, feature 15 Analyst desk (#747)

**What changed:** The Analyst desk feature page (spawn, scheduled checks, dossiers, memory, activity, chat, morning brief) with a five-agent review in section 15, and the fixes: both sweep queues now rotate so one user's stuck analysts cannot starve the rest, the usage count is atomic, a built dossier keeps a paused analyst paused, the dossier loop respects the 200 s deadline, an unreadable preference fails closed, and two UI bugs (bad source link, UTC date).
**Decisions:** larger findings became #748 (cross-instance lock, cap unit, email throttle, journal and memory integrity; needs ADR 0117), #749 (cost and staleness honesty, activity record, accessibility), #750 (hosted capacity ceiling of 288 checks a day, query cost, docs, tests). No critical security finding.
**Verified:** lint, typecheck, vitest and pytest, CI on the PR.
**Not verified:** a real sweep against Atlas, a live model, a browser, production; none is deployed. The new `status_attempted` index is created by the next sweep.

## 2026-12-25 — Feature docs programme, feature 16 Mitra chat (#752)

**What changed:** Three Mitra chat pages (core chat, tools and rich replies, memory and harness) with one five-agent review log in the core page, and the fixes: outside text from `search_context`, `get_news` and `call_platform_api` is sanitised, a stopped or cancelled reply is no longer saved as complete (the AI SDK reports `isCancelled`, which the route ignored), a failing summary is capped at one extra window, a memory's text must match its quote, and the feedback route uses the shared step limit.
**Decisions:** larger findings became #753 (alert-write confirmation, memory and skill injection, PAT reach to chat as a maintainer decision, locks, data integrity; ADR 0117), #754 (silent loss, provenance, accessibility), #755 (time to first token, prompt size, rendering, route structure, tests). No cross-user access hole found.
**Verified:** lint, typecheck, vitest and pytest, CI on the PR.
**Not verified:** a live model turn, a real cancel through the SDK, a browser, production; none is deployed.

## 2026-12-25 — Feature docs programme, feature 17 Mitra Advisor (#757)

**What changed:** One Mitra Advisor page with the access gate traced route by route, plus the fixes: the Advisor gate and page guard refuse tokens themselves, the review cron needs `CRON_SECRET` and reviews only the local user (it swept every user's journal and was open without a secret), a firing is recorded once so two overlapping reviews cannot notify twice, the standing debt/equity rule no longer fires for lenders, the Record button locks after success, the workspace chat detects dips like the drawer, and a test forces every advisor route and page through the gate.
**Decisions:** no path to the Advisor for an ordinary hosted user was found. Larger findings became #758 (no stock can be eligible, kill criteria, plan state, memo injection, PAT reach through chat, data integrity; ADR 0117), #759 (design and accessibility), #760 (speed, indexes, shared criteria engine, tests, docs). This completes the 17-feature programme.
**Verified:** lint, typecheck, vitest and pytest, CI on the PR.
**Not verified:** a browser, a live memo or review, the hosted deployment; none is deployed.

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
