# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

## 2026-12-14 — `/ipo` skill hardening and `validate_ipo_metrics` (#540)

**What changed:** Rewrote `skills/ipo-rhp-analyzer/SKILL.md` (v2): one parallel retrieval round (`list_ipos`, peers, four `web_search` queries, `fetch_page` on broker RHP summaries), a zero-surrender rule, Reg 6(1)/6(2) quota check, a loss-making P/E rule and a fixed 7-section output. Added `src/lib/ipo/verifiedMetrics.ts` (pure: subscription range and same-day check, market cap, EV, P/S, EV/Sales, P/E label, contingent liability % of net worth) and registered it as the `validate_ipo_metrics` tool in `src/lib/mcp/tools.ts`, so MCP and Mitra chat both get it.
**Decisions:** A TypeScript tool in the shared registry, not a Python CLI, because the chat already wraps that registry. The skill body must stay under the 6,000-character activation limit (a test enforces it). No new ADR: no new decision beyond ADR 0092's skills engine.
**Verified:** lint, typecheck, `npm test` (4,036 passed). Ran the retrieval by hand for Atomberg (web search plus broker pages) and fed the figures to the helper: market cap ₹6,968.7 Cr, FY26 P/S 5.39x, P/E `N/A (Loss-making)`, contingent ₹393.81 Cr = 145% of net worth (₹271.48 Cr); Day 1 total 2.42x passes against 0.97x–4.94x, and a 9x total (Day 2 headline, or same-day) is withheld.
**Not verified:** a live `/ipo` run through Mitra chat with an AI key (the model's prose and whether it obeys the skill), `npm run build` (left to CI), and production. The Atomberg sources disagreed on net worth (₹271.48 Cr vs ₹264.74 Cr) and Day 1 QIB (0.97x ex-anchor vs ~0.66x), which is what the skill's "report with source and time" rule is for.

## 2026-12-14 (later) — Mitra chat web limits raised for `/ipo` (#542)

**What changed:** A live `/ipo Atomberg Technologies` run in Mitra chat (after #540) still surrendered sections 2, 3, 5 and 6 and left the issuer row blank: the chat allowed 3 searches and 2 pages per reply, refused 3 of the model's 6 searches and read no page. Raised `CHAT_WEB_BUDGET` to 12 searches / 10 pages, `MAX_TOOL_STEPS` 9 -> 30 and `maxDuration` 120 -> 300 s (a first re-run with 15 steps still cut off at section 2 because Gemini made one call per step). The `fetch_page` allow-list is unchanged.
**Decisions:** Amended ADR 0082's budget line in place rather than a new ADR; the exfiltration protection rests on the allow-list, not on the small budget. The limits apply to every chat reply, not only `/ipo`, so heavier questions can cost more tokens and time.
**Also found:** the real chat route (`api/mitra/conversations/[id]/messages`) had its own `MAX_TOOL_STEPS = 9` and `maxDuration = 120`, separate from `/api/ai/chat`; both now read one `MAX_TOOL_STEPS` (30) and `CHAT_WEB_BUDGET` from `lib/mitra-chat/limits.ts`. The web-search prompt said "a few times per reply"; it now states the real budget and tells the model to read the page when a snippet lacks the figure.
**Verified:** lint, typecheck, `npm test` (4,041 passed). Live `/ipo Atomberg Technologies` re-runs (4): the step-limit cut-off and the quota/fresh-OFS/corrupted-total handling improved in one run, but the sections stayed "Not disclosed" because the model made 10 searches and **0 `fetch_page` calls**.
**Root cause, not fixed:** `html.duckduckgo.com` answers with an anti-bot challenge (HTTP 202, "anomaly"), so `web_search` only returns `news.google.com` links, which `fetch_page` cannot open (can_open=false). `fetch_page` itself works on Multibagg and Groww when given the address. Bypassing the challenge is not allowed (AGENTS.md). Separately, `fetch_page` rejects Zerodha because it redirects to http ("URL must use https").
**Not verified:** hosted behaviour and cost under the new limits.

## 2026-12-14 (evening) — Find IPO pages without a search key (#544, ADR 0099)

**What changed:** Added the `find_ipo_pages` chat tool (`lib/mitra-chat/webTools.ts`, candidate builder `lib/ai/research/ipoPages.ts`): from a plain company name it builds addresses on seven broker hosts, opens them, keeps only pages that open and mention the company, and adds those to the reply's `fetch_page` allow-list. `fetch_page` now upgrades an https -> http same-host redirect to https. `web_search` returns `openable` and says when nothing can be opened; the prompt and the `/ipo` skill route that case to `find_ipo_pages` or to asking the user for a link. ADR 0099 amends 0082; `docs/data-sources.md`, HANDOFF and changelog updated.
**Decisions:** No stealth browser (AGENTS.md forbids bypassing bot checks), no keyed search API (maintainer's call), no Crawl4AI / Firecrawl / SearXNG (they read pages or sit on a blocked backend; reading was not the bottleneck). `source_url` from `list_ipos` was dropped: it points at InvestorGain/Chittorgarh, whose terms restrict reuse. Stacked on #542 (same prompt and skill lines).
**Verified:** lint, typecheck, `npm test` (4,059 passed). Against the live sites the tool opened 6 of 7 candidate pages for Atomberg, `fetch_page` read all six, and an unverified address was still refused.
**Not verified:** see the PR for the live Mitra chat re-run result; the broker sites' terms were not reviewed one by one.

## 2026-12-15 — Grainy teal app background, design kit and accessibility fixes (#549, ADR 0100)

**What changed:** The app shell now sits on a radial teal-to-cream wash with a sparse SVG-noise grain (teal at the top, `50% 90%` origin, fixed), and the sidebar and header drop to a 30% cream layer so it shows through. `docs/design-kit.md` is a full rulebook for the app (canvas, colour roles with measured contrast, type, shape, elevation, every component and its states, data states, motion, accessibility, voice, agent checklist, known drift). Contrast was measured at the gradient's greenest point (`rgb(209,237,225)`): muted, faint, subtle and teal-strong text were darkened to 4.6-5.2:1. The design pass then fixed what the kit found: one `--focus-ring` (was 2.2:1), `--focus-glow` on all 13 input modules, `--app-gain` darkened to `#0a7a60` (4.3:1 to 4.8:1 on its chip), a new `--app-border-control` `#b4ad9b` for 64 field rules (1.2:1 to 2.2:1), `visibility: hidden` on closed FAQ answers, and `--shadow-menu/-overlay/-drawer` and `--radius-xs` tokens.
**Decisions:** ADR 0100. The gradient stays literal in the module (bespoke composition). The field edge is 2.2:1 by taste; `#9a9484` (3.0:1) would meet WCAG 1.4.11 in full. Left open and listed in the kit (section 17): touch-sized buttons, one shared `Button`, raw radii and type sizes without tokens, a dark theme, toasts.
**Verified:** lint, typecheck, `npm test` (4,059 passed), `npm run build` in a scratchpad clone, and the dashboard and a focused control in a browser on the local dev server (desktop width only).
**Not verified:** phone widths, every other page, production (Vercel is paused; checks added to `docs/POST-PAUSE-CHECKS.md` section 6b).


## 2026-12-16 — Reply languages, natural voices and Gemini Decision 2 (#559, #560, #561; ADRs 0102 to 0104)

**What changed:** Three issues, three PRs (#562, #563, #564), all squash-merged. (1) A reply-language setting (English, Hindi, Hinglish, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi, or mirror the user) in the system prompt and in dictation. (2) Natural voices for Listen through a server route that uses the user's own Gemini, Sarvam or OpenAI key, chunked playback, and a best-installed-voice browser fallback. (3) A typed Gemini Decision 2 client, used for opt-in router intent and a reply advice check, and an on-demand news tone re-read.
**Decisions:** Decision 2 is a scoring model, not a chat model, so it was not added as a chat provider (the maintainer chose router, guardrail check and news). The router and reply check are opt-in because they send text to Google. News tone is on demand, not in the data service, because ingestion has no user key. Anthropic has no TTS, so no Anthropic voice. Requests capped at 800 characters for Vercel's 4.5 MB response limit.
**Found by review:** the advisor caught a likely build failure (a non-route export in `route.ts`), the oversized-chunk problem and the Safari audio-gesture risk before the PR; all fixed.
**Verified:** lint, typecheck, `npm test` (4,203 passed), CI `build` and CodeQL green on each PR. Live on the local install with the maintainer's saved keys: Gemini English speech (WAV), Sarvam Hindi speech (MP3), Decision 2 news tone (4 headlines, 94 to 98% confidence).
**Not verified:** OpenAI (its models shut down 2027-01-06), long replies, Hinglish, playback in a browser, Safari/iOS, the `noul` advice check, the intent question, production. `.env.local` access was denied, so no key was read; the checks went through the running dev server.

## 2026-12-16 (later) — News tone scored with Decision 2 at ingestion (#565, ADR 0105)

**What changed:** The data service (`app/ingestion/news_decision.py`, wired in `news_service._with_decision_tones`) scores new headlines with `gemini-decision-2` in batches of 30, at most 60 per refresh, when `NEWS_DECISION_API_KEY` is set; otherwise, and on any failure or unsure answer, VADER stays. New column `news_items.sentiment_source` (migration `c4d8a1f6e290`), returned by `GET /news`; the News tooltip names the method.
**Decisions:** Operator-keyed and off by default; only new items are scored (no backfill); VADER is the fallback; the Decision score is the confidence signed by the label. Cost is about $0.50 a month at 1,000 headlines a day (150 tokens each at $0.10 per 1M).
**Verified:** 625 Python tests (21 new, offline with a fake HTTP transport), ruff on the changed files, Next lint, typecheck and tests.
**Not verified / not done:** no live call to the Decision API from Python (the request shape is the one verified live from the Next app in #561), no migration, no secret, no deploy (all need the maintainer), no labelled VADER-versus-Decision comparison.

## 2026-12-16 (later still) — Post-pause checks, second pass

**What changed:** No code. Ran `docs/POST-PAUSE-CHECKS.md` against production (`6ff2ca5`) and recorded each result in it. Filed #569 to #574 under a new milestone "Post-pause fixes".
**Verified:** smoke test; data-service endpoints on Cloud Run; signed-in checks of funds, IPOs, conviction board, alerts (one forced cycle), API docs, settings, research refusals, screener, changelog, status, portfolio dialogs; two Mitra turns. All test entries and the test chat were removed; the forced cycle's notifications remain.
**Not verified / not done:** nothing deployed; alert emails not checked in an inbox; second-account, throwaway-account, real phone, Safari, Word and cost-dashboard items are still open. The oldest entries were moved to the archive.

## 2026-12-16 (evening) — Alert email design, deploy, cost dashboard

- #576: alert emails use the designed template; merged and deployed (`9f4b777`, v0.7.0). No designed email has been seen in an inbox yet.
- Checked on production: news tone badges and re-read, advice refusal, Hindi replies, Gemini and Sarvam voices.
- #578 (#577, ADR 0106): cost dashboard, kill switches, daily limits, usage view. Unit tests, build and a read-only local look; switches not exercised; not deployed.
- Then #579 to #584: Cloud Scheduler script (#569, not run), sector fallback (#570), quality lens (#571), shared-database separation (#572), brief age (#573), question-card prompt (#574). Merged, not deployed.
- Deployed both (app `0cdc7e2`, Cloud Run 00012). #574 re-tried: still no question card. One empty Mitra reply after a model failover; issue filed.
- Rotated CRON_SECRET (maintainer ran it), created two Cloud Scheduler jobs, redeployed; both triggered OK. Sector filter verified: 46 sectors.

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

