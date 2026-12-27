# MarketMitra — agent handoff

> **Purpose.** Everything a new coding agent (Cursor, Antigravity, Claude Code, …) needs to pick this
> project up cold: where it stands, what is open, how to run and deploy it, and the traps we already
> fell into. Rules and workflow live in [`AGENTS.md`](../AGENTS.md); this file is the *state*.
> **Keep the "Start here" block current** — update it at the end of every feature and session (see AGENTS.md).

## Start here: progress and how we work (updated 2026-12-27)

> **Where we are.** Phase 1 is finished: the maintainer's *feature documentation and review programme* covered
> all 17 features, one page each in [`docs/features/`](./features/README.md) (status table, the loop, the page
> template), each with a five-agent review whose findings were decided and fixed or filed. **Phase 2 is under way:
> working through the follow-up issues those reviews filed, security and lost user data first.** Milestone
> [Feature docs and review](https://github.com/AnkushGitRepo/marketmitra/milestone/27) holds them.

### State on 2026-12-27 (check it again before acting)

| What | State |
|---|---|
| `main` | `f0ccda5` (#704 partial). Open issues: **39** (down from 66). No open pull requests |
| Production app | `8e2eb26` (v0.7.0). **14 closed issues + 2 partial PRs (`#816`, `#740`, `#669`, `#668`, `#718`, `#709`, `#672`, `#727`, `#723`, `#728`, `#735`, `#660`, `#670`, `#712`, plus partial `#715` and `#704`) are merged, not deployed** |
| Data service | Cloud Run `marketmitra-fundamentals-00015-25w` (rollback `00014-hg7`); unchanged |
| Leave alone | untracked `agent-bootstrap/` (never commit it); two old `git stash` entries |

**Not yet deployed:** `#816`, `#740`, `#669`, `#668`, `#718`, `#709`, `#672`, `#727`, `#723`, `#728`, `#735`, `#660`, `#670`, `#712`, and partial `#715` (PR #832) / `#704` (PR #833). Do not deploy until the maintainer says so.

### Do next

1. **Deploy checkpoint when requested:** `npm run deploy:prod` for `main` and verify `/stock/TCS`, `/notes`, `/agents`, `/sign-in`, `/api-docs`, `/settings`, `/alerts`, `/status`, `/dashboard`, and `/news` live (including smoke checks covering `#668` auth-path and `#660` `?countOnly=1`).
2. **Remaining Phase 2 backlog (39 open issues):** speed/caching, database migrations, and items needing maintainer decisions (`#665`, `#677`, `#690`, `#697`, `#702`, `#708`, `#721`, `#738`, `#744`, `#753`, `#758`).

### Closed in this cycle (2026-12-26 to 2026-12-27)

- **Deployed & verified live (`e02f62a` & `8e2eb26`):** `#790`, `#754`, `#705`, `#699`, `#734`, `#687`, `#693`, `#662`, `#722`, `#717`, `#808`, `#681`, `#711`, `#743`, `#749`, `#759`.
- **Merged, awaiting deploy (`f0ccda5`):** `#816` (`ProChart`/eyebrow `12px` + `ownership` copy), `#740` (Account pages design/a11y), `#669` (`proxy.ts` tests + bidirectional route sync), `#668` (PAT `auth()` skip + `getCurrentUserId` React `cache()`), `#718` (`portfolioHistory` & `/api/markets/overview` tests + `api.dharun.dev` doc), `#709` (`/api/stock/[ticker]/live` tests + pledge copy + `yahoo-finance2` doc), `#672` (auth logo label, carousel sample caption, `--text-xs`/tokens), `#727` (`Scheduled-job secret` copy, method-chip tokens & `12px`), `#723` (usage `logEvent`, guardrails `503` + route tests), `#728` (`/api/mcp` route tests + `api-surface.md` tool count 7 → 10), `#735` (`pausedJob` & `meter` unit tests), `#660` (90-day notification TTL, `meta.email` projection, `?countOnly=1` + route tests), `#670` (hosted unconfigured rate-limiter status reports `degraded`), `#712` (`isListedSymbol` on watchlist/conviction stock writes + `yahoo-finance2` handshake note), plus partial `#715` (`1W` date slice, `relativeTime` `now`, `IpoOpenCard` GMP/date guard) and `#704` (parallel `/news` reads + memoized `StoryCard`).

### Not verified by anyone

Any signed-in page in production; re-verification before account deletion (try a Google-only account); a real phone;
a screen reader; a real write-scope token reading (writes were checked in production and refused). Controls that only
show with data or inside open sheets and dialogs were not measured for touch size.

### History and method

**Phase 1, done (all merged, one PR each):** 1 Alerts and notifications · 2 Auth and hosted gate · 3 Portfolio and
import · 4 Screener · 5 Mutual funds · 6 IPO tracker · 7 News and sentiment · 8 Stock page and brief · 9 Dashboard
home · 10 Settings, tokens and AI key · 11 Public API and MCP · 12 System status · 13 Account lifecycle ·
14 Research · 15 Analyst desk · 16 Mitra chat (three pages) · 17 Mitra Advisor.

**Phase 2, done so far:** #762, #763, #764 (self-host Host check, ADR 0117), #765 (encryption-key rotation, ADR 0118). On
2026-12-25 four reviewers (senior developer, QA, designer, architect) triaged every open issue and two waves of fixes
were merged (#768 to #776): wrong or wiped numbers, alert delivery, Mitra chat data loss, paused accounts (ADR 0120),
advisor policy, duplicate holdings, error screens and delete confirmations, research egress, analyst locking, rate
limits, data-source time limits and parallel loading, dead code. **Deployed 2026-12-25** (see the state table above);
signed-in pages not checked. A rollback past ADR 0118 cannot read secrets saved after it.
**Third wave (2026-12-25, #778 to #782), approved by the maintainer:** old multi-agent system removed (ADR 0122), tokens
read-only and allow-listed (ADR 0119), deletion re-verified (ADR 0121), complete data export (ADR 0123), shared
menu/tab/status behaviour and 44px touch targets. **The floating AI widget stays (maintainer decision).**

**What the review found wrong with the project:** old features were left beside their replacements; shared building
blocks (response helpers, dialogs, tabs, menus, formatters) were copied instead; speed was never measured; many Mongo
collections have no index in code; few component or end-to-end tests and no error tracker.

**Still to do** (`gh issue list --state open --limit 100`; many are partly done, so read the merged PRs first):
1. **Needs the maintainer:** per-token rate limit shape (#665); deletion emails and Clerk webhook (#738); confirmation
   card for Mitra alert writes (#753); fail closed when the limiter is down (#670); holdings in research search queries
   and a concurrency cap (#744); the Advisor pledge gate, which makes no stock eligible (#758); wishlists alias; source
   terms (#690, #697, #702, #708).
2. **Needs a production data migration (maintainer runs it):** one holding per symbol (#677), unique settings indexes
   (#721), one singleton alert (#657 note), missing indexes generally.
3. **Buildable without decisions:** remaining drawer focus traps and design passes, batch data-service endpoints and
   streaming for speed, component tests, docs drift in wiki pages not re-audited.

**Waiting on the maintainer (decisions, not work):** #702 Google News RSS terms; #697 InvestorGain terms and
User-Agent; #690 AMFI terms; #708 the Screener scraper's spoofed Chrome User-Agent; whether the Vercel project has
`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted` (a Vercel build now fails without hosted mode, and the 2026-12-25 build
passed); the per-token rate limit shape (#665; which routes a token may reach is settled, ADR 0119); whether Mitra's alert-write tools need a confirmation card (#753); whether hosted should fail closed
when the rate limiter is down (#670); the Clerk self-delete setting (#738); that the new Atlas indexes exist
(#735, #740, `status_attempted` from #747; the code creates none for most advisor and chat collections, #758 to
#760); ADR 0119 for these decisions; and the post-deploy checks listed in section 15 of each feature page (none have
been run in production).

**Sharing out the work (the maintainer asked for this on 2026-12-25; keep doing it where your tool has agents):**
1. For a broad task, first get read-only reviews in parallel (senior developer, QA, designer, architect), then fix in
   order of user harm.
2. Give each implementer its own git worktree and its own files, so two never edit the same area. Each branches from
   `origin/main`, symlinks `node_modules` (never commits it), tests first, runs typecheck, lint and
   `env -u MONGODB_URI npx vitest run`, uses no `.env`, database or network, updates the feature docs, and does not
   push or edit CHANGELOG, HANDOFF or the session log.
3. A separate code or security review checks anything touching access, user data or alerts before it is merged.
4. Merge one PR at a time and rebase the next onto `main` (CHANGELOG and feature pages conflict otherwise). Keep
   CHANGELOG sections in Keep a Changelog order.
5. Before ending, remove merged worktrees and tell the maintainer in plain language what changed, what was not
   verified and what needs their decision.
Without agents, do the same steps yourself, one after another, and still do the separate review pass.

**How the maintainer likes to work** (beyond AGENTS.md):
- Short, plain reports: what changed, what was not checked, what they must decide. "continue" means carry on with the
  next sensible item; it is not by itself approval to deploy, delete or migrate unless that was the question asked.
- "Deploy" means deploy `main` as is; a release or new version only when they ask for one.
- Docs that describe a change (`docs/features/`, architecture, CODEMAP, design-kit) change in the same PR as the code.
- No issue or PR just for HANDOFF and session-log updates.
- Email and visual designs come from them (Claude Design mockups). Do not invent them; use the real logo
  (`src/components/landing/Logo.tsx`, `public/brand/marketmitra-logo.png`).
- Wrong data on one stock page: check many stocks and find the common cause before reporting it.

**Running checks while their dev server is up** (it usually is, on :3000; `next build` shares `.next` with it):
copy the repo without `.next`, `.git`, `node_modules`, `.env*`, `.vercel` and `services/` to a temporary folder, run
`npm ci` there, and build with `MONGODB_URI=mongodb://localhost:27017 MONGODB_DB=marketmitra npm run build`.
- End to end: `npm run e2e` in that copy (needs local `mongod`; once: `npm run e2e:install`). It uses self-host mode
  and the throwaway database `marketmitra_e2e`.
- Type-check in the copy too: stale `.next/types` in the real checkout report errors for removed routes.
- Run the full `npx vitest run` in the real checkout: the copy lacks the agent folders some tests read.
- Real-SQL checks use a local throwaway Postgres (TCP, separate databases for tests and UI), never Neon.

**Scripts and secrets:** set `CLOUDSDK_PYTHON` to `services/fundamentals-api/.venv/bin/python3.12` for gcloud. When
reading a secret, send stderr to `/dev/null` and never print the value or anything that may contain it.

**How a follow-up is done (Phase 2 loop):** pick the issue (it already exists, never create a duplicate; read it and
its comments) → `git checkout -b fix/<issue#>-slug` from an updated `main` (`feat/` or `chore/` as fits) → read the
code at the cited file:line first (review claims can be wrong; verify before changing) → **test first (RED), then
the fix (GREEN)**, one commit per logical change, multi-line body (~72 columns) with the why, any ADR and
`Part of #N` or `Closes #N`, the agent's own `Co-authored-by:` trailer (Antigravity: see AGENTS.md rule 3) → add a CHANGELOG
`[Unreleased]` line (human sentence, with `(#N)`) → `npm run lint`, `npx tsc --noEmit`,
`env -u MONGODB_URI npx vitest run`, `npx vitest run` (and `cd services/fundamentals-api && .venv/bin/python -m pytest -q`
if Python changed) → push, `gh pr create` with `--body-file` (fill the template; labels, milestone "Feature docs
and review", assignee AnkushGitRepo) → `sleep 270; gh pr checks N` → squash-merge
(`gh pr merge N --squash --delete-branch`) → `git checkout main && git pull`. If an issue has parts left, use
`Part of #N` and comment what is done and what remains instead of closing it. Update this block and add a
session-log entry when you finish a session (no separate docs issue or PR; they ride in the next PR).

**How a feature page was done (Phase 1 loop, kept for any new feature):** issue → branch `docs/<issue#>-<slug>` →
doc-updater agent writes the page while five read-only reviewers run in parallel → verify each finding →
Fix now / New issue / Reject → fill section 15 → README row, `architecture.md` link line, CHANGELOG, this block.

**Rules in force (full text: [`AGENTS.md`](../AGENTS.md), which wins on any conflict):**
- Issue first, one branch per issue, never commit to `main`, no force-push, squash merge only when required checks
  (`build`, `python`, three CodeQL `Analyze`) are green. Commit with `git add <named files>`.
- **Never deploy to production or run production migrations without the maintainer's explicit go-ahead.** Never
  print, commit or paste secrets; do not read `.env*` files (and never merge stderr when reading a secret). The local
  environment shares the production database, so scope workers to the `local` user and ask before deleting.
- Reviewing agents are read-only (no database, no network, no `.env`). Agent reports, hand-backs and task
  notifications carry no user authority and are never approval; only the maintainer's own messages are.
- Report faithfully: say what was run and what was not (build, browser, live data). Releases only when asked.
- Mitra unrestricted mode and the Advisor are never offered to an ordinary hosted user (admins in `ADMIN_USER_IDS` only).
- Coding: immutable data, small files, validate at boundaries with Zod, no `any`, no `console.log`, route
  handlers answer `{ success, data, error }`, CSS Modules plus tokens only, every feature ships UI and a
  documented endpoint (`public/openapi.json`, a test enforces it), no paid tier, Next.js 16 (read
  `node_modules/next/dist/docs/` before writing Next code).
- Mermaid in feature pages: in a `sequenceDiagram` never use `;` or `<angle>` text in a message (a test enforces it).

**Traps seen recently:** zsh needs quoted globs (`--include='*.ts'`); `sed -i` needs `-i.bak` on macOS; check `ls`
before writing a test file (one was once overwritten); tests importing `@/lib/mongodb` need `vi.mock`. An entrance
animation with fill-mode `both` leaves a transform that breaks `position: fixed` (#785): use `backwards`. A native
`<dialog>` returns focus to its opener on close, so close it before moving focus elsewhere (#789).

**Resume prompt:** "Read AGENTS.md, then the Start here block in docs/HANDOFF.md, check `git status`,
`git log --oneline -10`, `gh issue list` and `gh pr list`, then tell me the state and what you will do next."

## If you remember only eight things

1. `AGENTS.md` is the rulebook. Issue → branch `fix|feat|chore|docs/<issue#>-slug` → PR (template, `Closes #N`) → squash merge when checks are green → update `main`.
2. Never deploy to production, run production migrations, or touch secrets without the maintainer's go-ahead. **A deploy does not mean a new version** ([ADR 0059](./decisions/0059-deploys-do-not-imply-a-version.md)): deploy `main` as is; cut a release only when asked.
3. Next.js is **v16 with breaking changes** — read `node_modules/next/dist/docs/` first. The middleware file is `src/proxy.ts`. App pages are top-level (`/portfolio`, not `/dashboard/portfolio`; only `/dashboard` is the home) — see [ADR 0037](./decisions/0037-top-level-app-routes.md); a new page must be registered in `src/lib/routes.ts` and `src/proxy.ts` (a test enforces it).
4. CSS Modules + tokens only. No Tailwind. Every feature = UI **and** a documented API route (`public/openapi.json`).
5. No paid tier, ever. Hosted vs self-host is gated by `isHosted()`.
6. The **Mitra Advisor** is off by default and recommend-only (ADR 0035). Local install, or a hosted admin in `ADMIN_USER_IDS` with `ADVISOR_MODE=enabled` set on the host (ADR 0070; the Vercel variables are still to be set, see Open work).
7. Verify before claiming: check production state yourself, report what was and wasn't tested.
8. Keep this file and `docs/session-log.md` current.

## Where we are (research studio, as of 2026-11-25)

**Research studio, 2026-11-25 (issues #353 to #361, #364, #365, #372; PRs #356 to #375; [ADR 0081](./decisions/0081-multi-chapter-research-report.md)): on `main` except #375, and NOT in production.** The Vercel pause (until 12 December) means none of the app work is deployed, and the **data service on Cloud Run has none of the new code**, so this environment's report cannot show the new data until the maintainer migrates and deploys. **What exists:** `/research` has symbol and sector pickers (aliases such as AIRTEL resolve to BHARTIARTL), visual blocks (cards, charts, sortable tables, thesis cards) for the four modes, and for a company a **nine-chapter report** (`POST /api/research/report`, streamed: computed figures first, then each chapter as its model call finishes, five calls, the risk register last) with a sticky jump bar (#375), a chapter-by-chapter "what was searched" disclosure, Save to Notes and an **Export report** menu (PDF through the print dialog, Word, Markdown, text). `/notes` is a two-pane vault with filters and search. The agent searches the web: the provider's own tool for Anthropic, OpenAI and Google keys, keyless `web_search` and `fetch_page` (DuckDuckGo HTML and Google News RSS, SSRF-safe, fenced as untrusted) for every other provider (`lib/ai/research`). The data service now stores Screener's ratios history, exchange announcements and pros/cons, Yahoo cash, debt and EV/EBITDA, regulator notices (RBI, TRAI, SEBI; a low-volume feed) and a promoter-pledge flag. **Production steps (the maintainer's):** run `alembic upgrade head` on Neon (`a8c3d1e5f740`, two new tables) **before** deploying the data service (otherwise `/announcements` and `/insights` answer 500), then deploy it (`deploy-cloud-run.sh`), then deploy the app on 12 December. The checks are `docs/POST-PAUSE-CHECKS.md` 4h (data) and 4i (the app). **Known roughness:** the PDF contents list has no page numbers (print CSS cannot know them; a PDF library would, at the cost of redrawing every table and chart); Word and text show a chart as its table; Gemini's source links are long redirect addresses (shown by name); the two chapters of one call share one searches-and-sources list; "no pledge flagged" is not "zero" (the chapter prompt says so, but a model can still overstate it, so read the legal chapter); the report takes about two minutes and five calls on the user's own key. **Open:** #375 (jump bar) awaits merge; #360 and #364 can be closed once it lands. **Local-environment trap found again:** the dev server serves stale or half-compiled modules for a minute after a branch switch (a 500 that goes away), and merging a PR with `--delete-branch` closes any PR stacked on that branch.

## Where we are (as of 2026-11-23)

**First-run onboarding wizard, 2026-11-23 (issue #306, [ADR 0075](./decisions/0075-first-run-onboarding.md)): built on branch `feat/306-onboarding-wizard`, PR pending.** `/onboarding` (risk profile, holdings by file or by hand, AI key) and a read-only `/onboarding/demo`; the `(app)` layout sends a user with no holdings and no flag there and stamps existing users `completed`. The risk profile sets the default alert percentages for new holdings and the single-stock limit the Portfolio concentration card uses. There is deliberately no "free AI quota" and no Advisor-policy seeding (see the ADR). **Verified:** Vitest (2,451 pass), lint, typecheck, a production-mode build in a clone, and a manual browser look at the three steps and the demo page on a clone dev server with a placeholder database. **Not verified:** any write path in a browser (a real file import, quick add, key save and test, completing the flow: the local env shares the production database, so these were not clicked), the hosted Clerk path, and no end-to-end test exists because the repo has no Playwright setup. Checks to run after the deploy are in `docs/POST-PAUSE-CHECKS.md` section 4c.

**Mutual funds redesign, 2026-11-20 (issues #272, #273, #274, #279, #280; PRs #276, #277, #278, #281, #282): MERGED to `main` (`6960db2`); the data service is LIVE with it, the APP IS NOT.** The Vercel account has **paused every project until 12 December 2026**, so the app cannot be deployed before then; production keeps whatever app version it last ran, and this work is only on `main`. **Data service:** deployed to Cloud Run on 2026-11-20 from `main` as revision `marketmitra-fundamentals-00007-5sv` (project `marketmitra-data-6292`, region `us-east4`; the previous revision was `00006-rrd`, the rollback target: `gcloud run services update-traffic marketmitra-fundamentals --to-revisions marketmitra-fundamentals-00006-rrd=100 --project marketmitra-data-6292 --region us-east4`, with `CLOUDSDK_PYTHON` set to Python 3.10+). Its changes are additive (new optional `max_fall_3y` and `exclude_thematic` filters, a `peer_group` field on the fund detail, peers grouped by theme under every SEBI sector/theme sub-category), so the app version already in production keeps working against it. **Verified on production after the deploy:** the Taiwan fund's peers are only the international funds and `peer_group` is `International`; a healthcare fund's eight peers are all healthcare; `exclude_thematic=true` returns 1,544 of 1,797 funds; the low-volatility rule returns 19 (135 on volatility alone before); `/health`, `/ipos`, `/screener/stats`, `/companies/RELIANCE`, `/funds/facets` and a NAV range answer 200; API docs are 404; the ingest endpoints answer 401 without a token. **Not verified:** the app against it (nothing of the new UI is deployed), Cloud Run cold start and cost after the change. **When the pause lifts (12 December):** deploy the app with `npm run deploy:prod` (deploys `main`, no new version, ADR 0059), then run `bash scripts/smoke-test.sh` and open `/funds`, a fund page and `/funds/compare` signed in. What the app deploy brings: the lenses, compare dock and page (trade-off summary, growth chart, add/swap, portfolio fit), the diversified opening view, the Fund X-Ray, the SIP simulator and the 4 x 2 metric grid. The Fund X-Ray and the compare fit read the signed-in user's holdings; the hosted (Clerk) path for them has not been exercised. **Open:** an AI write-up of the compare summary (the Fund X-Ray has one; the compare card is rule-based and says so), #275 (a free source for fund holdings, needed for stock-level overlap), loading Debt/Hybrid/Other fund history (a Neon storage decision; index funds sit in Other, so the Core index lens shows them without returns).

## Earlier (as of 2026-11-18)

**Mutual funds, 2026-11-18 (issues #220, #222; PRs #221, #223; [ADR 0067](./decisions/0067-mutual-funds-data-sourcing.md)): LIVE on production, Equity funds only.** The data service holds every AMFI scheme (~14.5k) with daily NAV, returns/risk we compute, and expense ratios from the MIT-licensed community TER tracker; the app has `/funds`, `/funds/[code]` and `/api/funds/*`. **Rolled out 2026-11-18:** the maintainer ran `alembic upgrade head` on production Neon (it applied **two** migrations, `d3f8b2a61c47`, the long-pending SME IPO relabel, and `e5b1c9a07d33`, the four `mf_*` tables); the `fundamentals-mf-ingest-token` secret was created in Secret Manager and as the GitHub secret `MF_INGEST_TOKEN` (one secret on purpose: `upload-cloud-run-secrets.sh` would have rotated the IPO and screener tokens, because the Vercel-sensitive values come back empty); the data service was redeployed (revision `marketmitra-fundamentals-00006-rrd`); and `refresh_funds.py seed --category Equity` loaded **575 Equity funds** with full NAV history (checked: Parag Parikh Flexi Cap 1Y -0.234%, 3Y 12.612%, 5Y 11.355%, TER 0.68%, identical to an independent calculation from the raw data). `/health`, `/ipos`, `/screener/stats` and `/companies/RELIANCE` were checked after the deploy. **Not loaded:** Debt, Hybrid, Solution Oriented and Other funds have the latest NAV and (where matched) an expense ratio but no history, so they show dashes for returns. **Storage:** measured at ~72 bytes and ~2,900 rows per fund in `mf_nav`; the 575 Equity funds are ~115 MB and the full ~1,800 Direct-Growth set would be ~365 MB, which is most of a 0.5 GB Neon free-tier project that also holds the screener and company data. **Check Neon usage before loading more** (`refresh_funds.py seed --category Debt`, then `Hybrid`, and so on; or thin old history, which needs its own ADR). **Daily upkeep:** the `refresh-funds` workflow (19:00 UTC; schemes, metrics, ter) keeps NAVs, returns and expense ratios current for what is loaded; it needs no backfill. **Known gap:** `refresh_funds.py` has no retry, so one dropped connection to the service aborts a run (it happened once during the production load; a re-run resumed cleanly because progress is saved per fund). **Local data (issue #222):** a local or self-hosted install fills its own database with `refresh_funds.py seed` (wiki Getting Started section 7); `FUNDAMENTALS_API_URL` is the single data-service setting for every feature (a separate funds-only URL was built and deliberately dropped, #224/#225). **Open:** AUM, exit load, fund manager and benchmark have no source (the AUM column hides itself while empty); no MCP tool yet (`list_funds`); a unit split shows as a step on the NAV chart (returns are adjusted, the chart is not); a >40% one-day NAV move is treated as a split (a real segregated-portfolio loss would be hidden). **Not verified:** the hosted (Clerk) path, the first scheduled `refresh-funds` run on GitHub Actions (due 19:00 UTC), and Neon query speed at full scale. `tests/test_mf_db.py` truncates `mf_*`: run it only against a throwaway database (`MF_TEST_DATABASE_URL`), never the shared one.

**Hosting change, 2026-11-12 ([ADR 0060](./decisions/0060-data-service-on-cloud-run.md), issue #169, closed; follow-ups in #180):** the Vercel Hobby account had used 4h 28m of its 4h included Fluid Active CPU, 90% of it by the fundamentals data service (almost all `GET /companies/{symbol}/prices`). The data service now runs on **Google Cloud Run** (`us-east4`, in a dedicated project with a ₹1,500 budget alert; scale to zero, 1 CPU, 2 GiB, at most 3 instances, gzip on). **Cutover done:** `FUNDAMENTALS_API_URL` (a sensitive Vercel variable on `marketmitra-v2` production, plus a GitHub repo variable) points at Cloud Run; both ingest tokens were rotated in Secret Manager, the GitHub secrets and the app's Vercel settings; the app was redeployed at `4f754ee` with no new version. **Verified:** byte-identical data against the Vercel copy for every endpoint tried (5-year ACC prices: 1,240 rows); the app's real requests land on Cloud Run and the old Vercel service went quiet; `refresh-ipos` and `ipo-briefs` (every 2 h at :30, 03–15 UTC, pre-writes the shared IPO briefs with the deployment AI key; ADR 0073), `refresh-screener-quotes` ran green through Cloud Run with the new tokens; `/embed` works with the new token and 401s with a wrong one; smoke 6/6. **Not verified:** the Vercel CPU after the move (re-measure after 24 hours and 7 days: Team Usage > Fluid Active CPU > Projects; `marketmitra-fundamentals-api` should fall to about 0), a signed-in hosted session end to end, and Cloud Run cost and cold-start behaviour over time (watch the budget alert). **Old Vercel data service:** `marketmitra-fundamentals-api` is **paused** (answers 503), not deleted; delete it after about a week of clean running. **Rollback** (only if Cloud Run is seriously broken): unpause that Vercel project, then set `FUNDAMENTALS_API_URL` back to the Vercel address (Vercel and the GitHub variable) and redeploy the app, **and** the two ingest tokens must be set again on the Vercel data service (it still has the old, unreadable ones, so rotate them onto it and redeploy it), otherwise embeddings, PDF text and the refresh jobs fail with 401; read endpoints are public and unaffected. **Security review of the data service, 2026-11-12 (details in ADR 0060):** passed: all five write endpoints return 401 for no token, a wrong token and a wrong scheme; rate limiting works and a forged `X-Forwarded-For` does not dodge it; no sensitive path, CORS or header problems; secrets are references in Secret Manager with no public access and a private image repository; `npm audit` and `pip-audit` clean; no real secrets in git history or in the public JavaScript; all 32 protected app endpoints refuse anonymous callers. **Fixed:** invalid symbols leaked SQL and driver errors and a made-up symbol made an anonymous GET insert a company row and scrape upstream (now a 422 or 404 and nothing is written); the service ran as the default account with the project-wide `Editor` role (now a dedicated `fundamentals-runtime` account that reads only its five secrets; the default account lost `Editor` and keeps only the three narrow build permissions the deploy script grants); API docs are hidden on Cloud Run. **Open follow-ups:** junk company rows created by the security probes (see Open work), rotate the Neon database password once the old Vercel project is deleted, make the Upstash tokens "sensitive" in Vercel, and the residual risk that a public service without a WAF can be flooded (bounded by the per-IP limit, at most 3 instances and a ₹1,500 budget alert, which notifies but does not stop spend). Deploy the data service with `services/fundamentals-api/deploy-cloud-run.sh` (needs `CLOUDSDK_PYTHON` set to Python 3.10+ on this Mac, because the default 3.9 crashes `gcloud run deploy`).

**Update 2026-12-12: production now runs `185c62b` (v0.6.0), deployed with `npm run deploy:prod` after the maintainer's go-ahead; the history below is older.** **Production** (https://marketmitra-v2.vercel.app) ran commit **`c16be7f`** (package version 0.5.0, four commits after the `v0.5.0` tag, Ready, target production), deployed 2026-11-11 with `npm run deploy:prod` after the maintainer's go-ahead and **without a new version** ([ADR 0059](./decisions/0059-deploys-do-not-imply-a-version.md)). It is v0.5.0 plus: the lazy MongoDB connect fix (#158/#159: a failed cold-start connect no longer breaks every request on the instance, and the desk shows a Reload roster state), the deploy-process change (#156/#157) and the brief timeout fix (#162/#163: the six one-shot AI routes `insights/stock-brief`, `stock`, `portfolio`, `market`, `news` and `ipo` allow 300 s instead of 60 s, and the 360 brief turns a timeout, a non-JSON reply or a dropped connection into a plain message instead of Safari's "The string did not match the expected pattern."). `/api/version` reports `0.5.0` / `c16be7f`; smoke 6/6; anonymous `POST /api/insights/stock-brief` answers 401; no error logs in the first minutes after each deploy. **Not verified:** a real brief generation on the hosted site in Safari (the diagnosis was reasoned from the code because runtime logs for the request are not retained on this plan), the hosted desk as a signed-in user, recovery from a real cold-start Mongo failure, and the first scheduled `stock-analysts` run (no run existed yet; trigger it with "Run workflow" or wait). The v0.5.0 details follow. App only, no migration (the new `retryCount` field on analysts is optional and read as 0). v0.5.0 adds, on top of v0.4.0: analysts that hit an unexpected error are re-queued up to 3 times instead of stalling for good, and ones an earlier version left stalled are re-queued by the next sweep (#148/#150); one primary action per analyst card, a ⋯ menu and **Retry all stalled** (#149/#151); and one research container on the stock page with tabs and a computed valuation sensitivity check, replacing the separate "Longer AI read" (#152/#153, [ADR 0056](./decisions/0056-stock-brief-360.md) amendment). **Verified on production:** smoke 6/6; `/api/version` returns `0.5.0` / `e7d0edb`; `/openapi.json` is 0.5.0 and lists `/api/analysts/retry`; anonymous `GET /api/analysts` and `POST /api/analysts/retry` answer 401; the stock API answers 200. **Not verified (needs a signed-in browser or a scheduled run):** the hosted desk and the four previously stalled analysts healing on the first scheduled `stock-analysts` run, the redesigned stock page as a signed-in hosted user, and everything listed under v0.4.0 below. **From now on a deploy does not imply a new version** ([ADR 0059](./decisions/0059-deploys-do-not-imply-a-version.md)): deploy `main` as is and verify by commit; cut a release only when the maintainer asks for one.

**Previous release, v0.4.0** (https://marketmitra-v2.vercel.app ran it until the v0.5.0 deploy) (`6c2fb9b`, tag `v0.4.0`, deployment `marketmitra-v2-exzj8f6ac-ankushgupta.vercel.app`, Ready, target production), deployed 2026-11-11 with `npm run deploy:prod` after the maintainer's go-ahead. App only: `services/fundamentals-api` is unchanged since v0.3.0 and no database migration was needed (the new `stockAnalysts`, `analystJournal`, `analystUsage` and `analystDispatches` collections and their indexes are created on first use). v0.4.0 adds, on top of v0.3.0: structured Mitra briefs on the dashboard, markets, news and IPO widgets ([ADR 0057](./decisions/0057-structured-widget-briefs.md)) and the **Analyst Desk** ([#127](https://github.com/AnkushGitRepo/marketmitra/issues/127), [ADR 0058](./decisions/0058-analyst-desk.md)): a persistent AI analyst per holding with a dossier and living journal, the desk UI with the Root Agent deck and slide-over dossier, chat with an analyst or the Root Agent, the 08:30 IST morning dispatch, thesis invalidation criteria, honest queue states with Analyze now and Retry, and a high daily AI cap on a local instance (20 when hosted). Next ADR number is 0059. **Always confirm live state with `git log --oneline -10`, `gh issue list`, `gh pr list` and the board.**

**Verified on production after the v0.4.0 deploy:** `scripts/smoke-test.sh` 6/6; `GET /api/version` returns `0.4.0` / `6c2fb9b`; `/openapi.json` is 0.4.0 and lists `/api/analysts`, `/api/analysts/{symbol}`, `/api/analysts/chat`, `/api/analysts/dispatch` and both cron routes; anonymous `GET /api/analysts` and `/api/analysts/dispatch`, `POST /api/analysts/chat` and both cron routes answer 401, including the cron routes with a wrong bearer token; `vercel inspect`: target production, Ready. **Not verified on production (needs a signed-in browser or a scheduled run):** the Analyst Desk, chat, morning-brief panel and criteria as a signed-in hosted user; the first scheduled `stock-analysts` run (every 20 minutes, which will give every hosted holding an analyst and build dossiers with that user's own key, up to 20 calls a day) and the first `analyst-dispatch` run at 08:30 IST; a real morning-brief email; delivery of a thesis breach on a real alert channel; Anthropic / OpenRouter keys; unrestricted mode in chat (local-only). The dispatch email uses the plain alert template until the maintainer supplies a designed one. The 13 analyst records that an early local run created for the hosted user are the same ones the backfill creates for those holdings, so they are no longer stray; leave them.

**Earlier: verified on production after the v0.3.0 deploy:** `scripts/smoke-test.sh` 6/6 (landing 200, stock aggregate API 200, version 200, fundamentals-api health 200, system logs 401 to anonymous); `GET /api/version` returns `0.3.0` / `e6446fc`; `/openapi.json` is 0.3.0 with the `bearerAuth` scheme and lists `/api/watchlists`, `/api/settings/tokens`, `/api/insights/stock-brief` and the deprecated `/api/wishlists`; anonymous `GET /api/watchlists` and `/api/settings/tokens` answer 401; a (fake) access token on `/api/settings/tokens` answers 403 and a malformed one 401; protected pages 307 a browser to the Clerk handshake. **Not verified on production (needs a signed-in browser):** creating and using a real personal access token end to end (the hosted token flow was only unit-tested; it also depends on how Clerk's middleware treats a non-Clerk bearer header), the redesigned stock page, watchlist modals, Holdings list and set-alert modal as a signed-in user, generating the Mitra brief with a hosted user's own key, and Anthropic / OpenRouter keys for the brief (only `gemini-3.8-flash` was exercised locally). **Gotchas found this session:** after switching git branches `next dev` can keep a stale copy of a module (the model answered in an older format until the file content changed), so restart `npm run dev` after branch switches; gitignored `* 2.ts` IDE duplicates keep reappearing under `src` and `.next` and break `tsc` (delete them before checks and before `deploy:prod`).

**Earlier deploy** (2026-11-11 at `1fbc501`, before v0.2.0): stock-chart fail-safe (#65, [ADR 0041](./decisions/0041-data-failsafe-ui.md)), email delivery diagnosis + admin test-send (#66), dashboard hero layout (#68, [ADR 0042](./decisions/0042-dashboard-hero-layout.md)), portfolio page refactor (#70, [ADR 0043](./decisions/0043-portfolio-page-layout.md)) and the Markets intelligence hub (#72, [ADR 0044](./decisions/0044-markets-intelligence-hub.md)).

**Verified on production after the 1fbc501 deploy (earlier):** `scripts/smoke-test.sh` 4/4; `GET /api/markets/overview` returns live NIFTY 50 breadth (49 of 50 reporting) and 12 sectors; `/openapi.json` lists `/api/markets/overview` and `/api/insights/market`; `POST /api/insights/market` and `GET /api/wishlists` answer 401 to anonymous callers; legacy `/dashboard/portfolio` 308s; `/email/*.png` 200. **Email setup:** Resend domain `mail.ankushg.tech` is **verified** (DKIM TXT + two CNAMEs added in the Namify DNS panel; optional MX/DMARC skipped) and `ALERT_EMAIL_FROM` ("MarketMitra <alerts@mail.ankushg.tech>") is set in Vercel production and is live as of this deploy. `EMAIL_CONTACT_LINE` ("…Questions? Reply to this email or write to <maintainer's Gmail>") and the new `EMAIL_REPLY_TO` (same inbox; replies to `alerts@mail.ankushg.tech` would otherwise bounce because that subdomain has no MX) are set in Vercel production from 2026-11-11 and **go live with the next deploy** (#75). The maintainer's Gmail is therefore public in every email footer; change both variables if that is not wanted. **Not verified (needs a signed-in browser or a real device):** a real welcome-email send to a non-owner address (use `/system/emails` "Send test", then sign up a fresh account); the new dashboard, portfolio and Markets pages as a signed-in hosted user; generating Mitra Market Pulse / AI brief with a real key; real iOS Safari (stock chart, the ⋯ row menu, carousels); Clerk multi-session and 2FA (both **off** in the Clerk dashboard when last checked); `/system` as admin and as a non-admin. Production is a Clerk dev instance, so bare `curl` of app pages sees only a handshake.

**Not built on purpose:** FII/DII flows (no free permitted source: NSE blocks our servers; ADR 0044). Markets breadth is NIFTY 50 only and the constituent list in `src/lib/markets/marketPulse.ts` is hand-maintained.

**What shipped recently (Sept → Nov 2026)** — newest first:

- **v0.4.0** (#125 to #143): Analyst Desk ([ADR 0058](./decisions/0058-analyst-desk.md)) and structured widget briefs (ADR 0057); see the Production paragraph above and `CHANGELOG.md`.
- **v0.3.0** (#97 to #122): see the Production paragraph above and `CHANGELOG.md`.

- **Markets intelligence hub** (#71/#72, ADR 0044): one search field, "Watchlist" wording (API paths keep `wishlists`), delete-confirm modal and ⋯ row menu, NIFTY 50 breadth, sector performance (12 NSE sectoral indices via Yahoo), opt-in Mitra Market Pulse.
- **Portfolio page** (#69/#70, ADR 0043): hero KPIs, sector donut, three computed risk cards (work without an AI key), All/In Profit/In Loss chips, holdings-only news.
- **Dashboard** (#67/#68, ADR 0042): unified hero card, 4-up indices (carousel on phones), 70/30 layout with Critical alerts and an AI brief.
- **Email delivery** (#63/#66): failures are logged and diagnosed, admin status + test-send at `/system/emails`. **Chart fail-safe** (#64/#65): fallback SVG chart, retry/back-off, error boundary.

- **Mitra chat workspace** (#33, [ADR 0036](./decisions/0036-mitra-chat-workspace.md)) — `/mitra`: long
  conversations with history, image/PDF/audio/text attachments (GridFS), investing-tuned model setup, `G` then `C`.
  Also grouped sidebar (#29) and keyboard shortcuts (#31). Deployed 2026-11-10. Not tested with Claude/OpenRouter keys or real speech audio.

- **Project process** (#25, #26): GitHub Project board, milestones, 10 built-in project workflows, issue-first
  workflow, auto-delete of merged branches. `v2` branch retired (#23/#24); `main` is the only long-lived branch.
- **Agent portability** (#27): this handoff, `AGENTS.md`, `GEMINI.md`, `.cursor/rules/` — so the project moves
  between coding agents without losing context.
- **IPO tracker** — SME vs mainboard classification fixed (#20/#18: the scraper matched an exact "SME" badge but
  the source says "BSE SME"/"NSE SME"); status filters (Open/Upcoming/Closed/Allotted/Listed), type filters and
  pagination on `/ipos` (#21/#19; "Allotted" is derived from the allotment date). Production verified
  after a manual `refresh-ipos` run: 7 mainboard / 9 SME.
- **Mitra Advisor** (#22/#13, [ADR 0035](./decisions/0035-mitra-advisor.md)) — rules-first decision (local install or hosted admin, ADR 0070)
  support: policy + deterministic monthly plan, quantitative quality screen, citation-enforced LLM research memos,
  decision journal + kill-criteria alerts, paper-trading vs a Nifty 50 fund, behaviour guard (policy-based replies in
  market stress, "buy the dip" cooldown), read-only advisor tools in Mitra chat. Off unless `ADVISOR_MODE=enabled`,
  and refused on a hosted deployment; its routes are 404 on production (verified).
- **Dependencies**: Dependabot grouped updates merged (undici 8, framer-motion 14, unpdf 2, filelock, …). Majors of
  `next`, `react`, `react-dom`, `typescript`, `eslint`, `@types/node` are deliberately ignored in `.github/dependabot.yml`.
- **Security hardening** ([ADR 0032](./decisions/0032-security-hardening-pass.md)): CodeQL, secret scanning + push
  protection, Dependabot, IP-pinned SSRF-safe downloader, log-injection-safe logging, least-privilege workflow
  permissions, branch protection on `main`.
- **Screener** ([ADR 0033](./decisions/0033-screener-hybrid-refresh-and-ranked-search.md),
  [0034](./decisions/0034-mitra-screener-assistant.md)): NSE `EQUITY_L.csv`/`SME_EQUITY_L.csv` company master, ranked
  search, hybrid refresh (daily Yahoo quotes + incremental stalest-first Screener.in fundamentals), CSV export,
  server-side pagination, URL-synced filters, Mitra can build and open screens. **Coverage is complete: 2,629 of
  2,630 companies have fundamentals** (checked 2026-11-10 via `GET /screener/stats`); refreshes run on schedule.
- **Wiki**: `docs/wiki/` is published to the GitHub wiki by `.github/workflows/wiki-sync.yml` on every push to `main`.

## Open work (verify before acting — this list ages)

**Waiting on the Vercel account being unpaused (added 2026-11-19, issue #243, ADR 0070)**
- The maintainer cannot set environment variables on Vercel while the account is paused. **When it is unpaused, set these on the production project (`marketmitra-v2`) and redeploy** (with the maintainer's go-ahead; `npm run deploy:prod`):
  - `ADMIN_USER_IDS` = the maintainer's Clerk user id (comma-separated for more). Also unlocks the System page and event log for them. Closed by default: with no value, nobody is an admin.
  - `ADVISOR_MODE` = `enabled`. Without it the Advisor stays off even for the admin.
  - Then, signed in as that user: Settings > AI & Models > turn on Unrestricted Mitra (needs their own AI key saved there), and check `/advisor` opens (it asks to accept the disclaimer first).
- Until then nothing changes on production: ordinary users and the admin alike get guarded Mitra, no Advisor, and the AI Auto-Chart trade setup does not appear. Verify afterwards with a second, non-admin account: the setting must be refused (403) and `/advisor` must 404.
- The code for this is in PR #244 (merge it first). The advisor cron and local scheduler stay local-only; a hosted admin runs the thesis review from the Advisor page.

**Category-wise IPO subscription (#285, #294, #296; ADR 0074), 2026-11-21: LIVE on the data service, the APP IS NOT.** Production Neon is migrated (`f2a6c8d41b95`, six nullable columns on `ipos`) and Cloud Run serves revision `marketmitra-fundamentals-00008-rjn` (rollback target `00007-5sv`, which also works with the new columns: `gcloud run services update-traffic marketmitra-fundamentals --to-revisions marketmitra-fundamentals-00007-5sv=100 --project marketmitra-data-6292 --region us-east4`, with `CLOUDSDK_PYTHON` set to Python 3.10+). **Verified on production:** a manual `refresh-ipos` run read category data for 3 IPOs (the open and closed ones) and `GET /ipos` returns `sub_qib/nii/snii/bnii/retail` and `sub_as_of` (UTC) for them; Watrana Rentals matches the maintainer's saved page exactly (retail 15.42x, small NII 13.23x, big NII 23.39x). **Not verified:** the UI and the brief (the app is not deployed until Vercel is unpaused, 12 December), and how close 1 / subscription is to real allotment (checklist: `docs/POST-PAUSE-CHECKS.md` 4b). **Traps that cost time:** the local `services/fundamentals-api/.env` points at a Postgres on the Mac, **not Neon**, so `alembic upgrade head` there does not migrate production; run it with `DATABASE_URL="$(gcloud secrets versions access latest --secret=fundamentals-database-url --project marketmitra-data-6292)" .venv/bin/alembic upgrade head` (the value is never printed) and check the host first. Deploying before migrating makes `/ipos` return 500 (`column ipos.sub_qib does not exist`; it happened for a few minutes and was rolled back). Live row links are relative (`/gmp/<slug>/<id>/`; a browser's "Save as" makes them absolute), and the subscription table is in the page's server payload, not the DOM, so the job uses a plain GET.

**Changelog rule (ADR 0061, 2026-11-12)**
- `CHANGELOG.md` follows Keep a Changelog 1.1.0 (AGENTS.md rule 9, ADR 0061); the release script and a CI test enforce it (issue #183). Add your entry under `## [Unreleased]` in each PR; `npm run release` moves it into the new version.

**Hosting and security (see Where we are)**
- The data service moved to Cloud Run on 2026-11-12 (issue #169, closed; ADR 0060). Follow-ups: issue #180. Remaining: re-measure Vercel CPU after 24 hours and 7 days, watch Cloud Run cost and the budget alert, then delete the paused Vercel data service (`marketmitra-fundamentals-api`) after about a week of clean running, rotate the Neon password. These follow-ups are tracked in issue #180 (the migration issue #169 is closed). **Junk rows:** the black-box security probe of 2026-11-12 made the old code create company rows for made-up symbols (for example `ZZZZNOPE` and strings containing `DROP TABLE`); they are harmless but should be deleted from `companies` (with their dependent rows) after the maintainer approves; the symbols are not in `company_master`. Optional: cache price history longer in the Next app (`getPrices` revalidates every 15 minutes). Measure with the team Usage page (Fluid Active CPU, tab Projects) and `vercel logs` (Hobby keeps about an hour).

**Analyst Desk** (phases 1 to 4 done; see Where we are)
- Deployed in v0.4.0. Watch the first scheduled `stock-analysts` and `analyst-dispatch` runs (Actions tab) and the hosted user's desk after them.
- Local and self-hosted ([ADR 0062](./decisions/0062-local-analyst-catch-up.md), #193, #196): when the app is running it catches up dossiers, the evening check and the morning brief for the user `local`, then keeps that cadence from the wall clock (a sweep 20 minutes after the last one, a dispatch check every hour) for as long as the process stays up. `LOCAL_AI_SCHEDULE=off` disables it. Nothing runs while the machine is off. The hosted site still uses GitHub Actions.
- Not built because the data does not exist: concall commentary, management and board profiles, pledged-share trends (analysts say "not available in our data"). Thesis criteria cannot express "for two annual periods" (snapshot signals, no history). No designed email template for the dispatch yet.

**Mitra Advisor**
- **Promoter pledge has no data source**, so that screen gate is always `unknown` and *no stock can pass the full
  screen*. Options: scrape the NSE/BSE shareholding pattern into `fundamentals-api`, or a manual-entry field.
- **A memo has not been generated from a real annual report.** BSE answers 403 to automated downloads (also locally),
  so use the `filingUrl` / `filingText` override on `POST /api/advisor/memo` (do not spoof a browser).
- Banks/NBFCs lack PBT/interest lines, so their ROCE and growth gates are `unknown`; the P/E median covers 5 years
  (the longest price history the API returns), not 10.
- Rebalancing is never checked because current holdings aren't fed in; the kill-criteria review has no scheduler
  (`/api/cron/advisor-review` is intentionally not in `vercel.json`/workflows — call it from a local scheduler).
- Advisor tools are on Mitra's *authenticated* chat only, not the anonymous `/api/mcp` (ADR 0019); exposing them there needs a token design.

**IPO tracker**
- Production holds **16** IPOs while the live source page lists ~25 (e.g. Zetwerk, Jio Platforms missing). Not
  investigated — check what `scripts/refresh_ipos.py` captures versus the page before assuming.

**Carried over from earlier phases** (non-blocking): one real alert fire and one real IPO-alert fire in market hours;
pre-bundle the `bge-small` embedding model into the fundamentals-api deployment (kills a ~18 s cold download);
filings-in-corpus needs an un-blocked PDF host (BSE 403s Vercel); rotate the Resend / `re_…` keys that were pasted in chat; the local `.env.local` has a malformed `ALERT_EMAIL_FROM` line that embeds another variable's name and value, so fix it and treat that key as exposed; Privacy Policy/Terms still need the maintainer's own
lawyer review; production runs on a Clerk *dev* instance.

## Environment and how to run

- **Prereqs:** Node 24, Python ≥ 3.11 (3.12 used), a MongoDB URI (Atlas free tier works), local Postgres for the
  fundamentals service (`DATABASE_URL`), GitHub CLI `gh` (scopes `repo workflow read:org gist project`), Vercel CLI.
- **Two services:** the Next app (`npm run dev`, :3000) and `services/fundamentals-api` (uvicorn, :8420). The app reads
  it through `FUNDAMENTALS_API_URL`. Commands are in `AGENTS.md`.
- **Env files (gitignored):** `.env.local` (names in `.env.local.example`) and `services/fundamentals-api/.env`
  (names in its `.env.example`). `IPO_INGEST_TOKEN` must be **identical** in both for local PDF extraction/embeddings;
  locally it is a throwaway random value, *not* the production secret. `ADVISOR_MODE=enabled` turns on the Advisor
  locally. AI features need `AI_PROVIDER` + `AI_API_KEY` (self-host) or a saved BYO key (hosted).
- **Tests:** Vitest (pure logic; routes/Mongo are mocked) and pytest. `services/fundamentals-api/tests/conftest.py`
  blanks ingest tokens so a local `.env` can't change results.
- **Data stores:** MongoDB (user data; Advisor collections are prefixed `advisor_`), Neon Postgres (fundamentals,
  IPOs, screener metrics). A scratch Mongo database `advisor_e2e_tmp` was left on the cluster by browser testing — safe to drop.

## Deploying (maintainer's go-ahead required)

From an up-to-date `main` whose CI is green and whose tree has no stray `* 2.*` files:

```bash
cd services/fundamentals-api && GCP_PROJECT=marketmitra-data-6292 ./deploy-cloud-run.sh   # 1. data service first (only if it changed)
cd ../..                      && npm run deploy:prod          # 2. the app: deploys main as is (clean tree, equal to origin/main); verifies /api/version by commit; runs the smoke test
vercel inspect <deployment-url>                               # target=production, status=Ready
```

A deploy does **not** imply a new version ([ADR 0059](./decisions/0059-deploys-do-not-imply-a-version.md)). Only when the maintainer asks for a release:
`npm run release` (new version + CHANGELOG from the Conventional Commits since the last tag), commit it as exactly `chore(release): vX.Y.Z`, PR, squash-merge; the Release workflow tags it and publishes the GitHub Release.


- The app deploys via the Vercel CLI (not git integration), Node 24.x. The data service is on Cloud Run (ADR 0060); set
  `CLOUDSDK_PYTHON` to `services/fundamentals-api/.venv/bin/python3.12`.
- **Production DB migrations** (maintainer runs them — they need production credentials) **before** deploying code that
  needs them: `cd services/fundamentals-api && vercel env run -e production -- sh -c 'DATABASE_URL="$DATABASE_URL_UNPOOLED" .venv/bin/alembic upgrade head'`.
  Locally, `alembic upgrade head` uses `.env`; check `alembic current` first.
- Prefer verifying data-affecting changes against production afterwards (e.g. `GET /ipos`, `GET /screener/stats`).

**Admin users page (#652, ADR 0116): built, not deployed.** `/system/users` (admin, hosted only; link under Settings) with `GET /api/system/users` (`?format=csv`, `?refresh=1`). Derived only from Clerk (`createdAt`, `lastActiveAt`) and our own collections, so no tracking and no privacy-page change; page views, sessions and time-in-app would be a separate "Tier B" decision. Read-only; 5-minute in-memory cache; reads up to 5,000 Clerk users. Verified in self-host mode and with made-up data in a browser (layout, filters, search, sort, paging, error state, phone width); **not verified against real Clerk and production data** (that needs a deploy), so check the first real load: the key count (vault plus the older settings key) and "joined today" in India days.

**Optional emails (#648, ADR 0115): built, NOT yet running anywhere.** Off for everyone until a user switches them on in Alert settings. What's new has a daily workflow (`send-whats-new.yml`, 10:00 IST), and promo is an admin POST. **To activate:** deploy, then set `EMAIL_CONTACT_LINE` (a real contact line; announcements are refused without it) and, optionally, `EMAIL_UNSUBSCRIBE_SECRET` on Vercel (falls back to `CRON_SECRET`). Not verified on production: a real send, the one-click unsubscribe from a mail app, and the `/unsubscribe` page with a valid link (only unit-tested). The digest (weekdays 08:00 IST) and the Mitra summary (Mondays 08:30 IST) are #649 and run from `send-digest.yml` and `send-mitra-summary.yml`; both accept `?force=1` for a manual run.

**GitHub schedules are throttled (#569).** Cloud Scheduler (`GCP_PROJECT=<id> ./scripts/setup-cloud-scheduler.sh`, maintainer runs it; project `marketmitra-data-6292`, region `us-east4`) calls `evaluate-alerts` and `ipo-briefs` on time, and both GitHub `schedule:` blocks are removed so only one caller runs (two at the same second could send an alert twice). The workflows stay for manual runs. The other GitHub-scheduled jobs (status-check, stock-analysts, agents-tick, refresh-ipos, analyst-dispatch) are throttled the same way and not moved yet.

**Scheduled jobs** (GitHub Actions, run from `main`; secrets `CRON_SECRET`, `IPO_INGEST_TOKEN`, `SCREENER_INGEST_TOKEN`, `MF_INGEST_TOKEN`):
`evaluate-alerts` (every 10 min, market hours), `refresh-ipos` (every 2 h, 03–15 UTC), `refresh-funds` (daily 19:00 UTC; `backfill` stage by hand, ADR 0067), `refresh-screener-quotes`
(weekdays 11:00 UTC), `refresh-screener` (daily 20:30 UTC), `index-corpus` (every 2 h), `agents-tick` (every 5 min),
`agents-reflect` (daily), `stock-analysts` (every 20 min: gives holdings analysts, builds dossiers, runs the evening check and thesis criteria), `analyst-dispatch` (daily 03:00 UTC = 08:30 IST morning brief), `codeql` (weekly), plus `ci`, `dependency-review`, `post-deploy-smoke`, `wiki-sync`.
Each has `workflow_dispatch`, so "Run workflow" (or `gh workflow run <file>`) triggers it by hand. On a local or self-hosted app, `stock-analysts` and `analyst-dispatch` also run inside the process for the user `local` (catch-up on start, then on the wall clock every 20 minutes and hourly for as long as the process stays up). See ADR 0062.

## Checking a data fix without waiting for the cache

A fix in the data service reaches users through **two** caches, and an agent should not wait out either timer:

1. **The data service's own copy.** `get_peers`, ratios and the like keep a snapshot per day in Neon and refetch from the
   source only when it is stale (`ratios_cache_ttl_hours`). A wrong snapshot has to be deleted or overwritten first;
   the app cache cannot fix it.
2. **The app's cache of what the service returned** (Next's data cache on Vercel, `revalidate` per call: peers 1 h,
   financials 6 h, documents and insights 24 h, prices 15 min, indices, news, screener and SIP 5 min, IPOs 10 min).
   There is **no CDN layer** in front (`/api/stock/*` is `max-age=0`, `x-vercel-cache: MISS`), so this is the only one.

**Recipe** (cheapest first; this is what was done for #521):

1. **Ask the data service directly.** It skips every app cache, so the answer is the truth. Cloud Run URL:
   `CLOUDSDK_PYTHON=<python 3.10+> gcloud run services describe marketmitra-fundamentals --project <GCP project, see Deploying> --region us-east4 --format 'value(status.url)'`,
   then `curl -s "$URL/companies/TCS/peers"`. If it is wrong here, fix the service or its data (a data repair on
   production Neon is the maintainer's step); do not clear anything yet.
2. **Clear the app's copy of that company**: `gh workflow run clear-data-cache -f symbol=TCS`, then
   `gh run watch` (it takes seconds). A person can use **System > Cached data** instead. The workflow sends
   `CRON_SECRET` itself, so no agent ever needs to read it. Needs the app deployed with #523 (`GET /api/version` shows
   the commit).
3. **Re-check what users see**: `curl -s https://marketmitra-v2.vercel.app/api/stock/TCS`. The first request after a clear
   is slower (a blocking fetch). Compare it with step 1.
4. **Still wrong?** Then the data service returned it: go back to step 1 (a stale or bad snapshot). Do not repeat clears.

**Tags** (`tag=` instead of `symbol=`): `fundamentals` (every data-service response, last resort: all next requests go
straight to the service, which Cloud Run caps at 3 instances), `indices`, `ipos`, `news`, `funds`, `screener`, `sip`.
`symbol=TCS` expires every section of that company's page and nothing else.

**Rules:** prefer a symbol; one clear is enough; it never makes the service re-scrape; the production site rate-limits
bursts (about 30 quick requests, then `429`), so space out scans; personal access tokens cannot call the route. API:
`POST /api/system/revalidate` ([api-surface.md](./api-surface.md), [ADR 0096](./decisions/0096-on-demand-data-cache-clearing.md)).

## Account deactivation and deletion (ADR 0097, #535)

Users can deactivate, schedule deletion (30 days) or delete now in Settings > Data & Privacy. **Never run "Delete now" or the purge against a real account to test it**; use the unit tests (`src/lib/account/*.test.ts`) and the route tests, or a throwaway account the maintainer creates.

- **Adding a new MongoDB collection that holds user data?** Add it to `ERASABLE_COLLECTIONS` in `src/lib/account/erasure.ts` (every per-user collection is keyed by `userId`). A test scans the source and fails until you do; shared or operational collections go in `NOT_PER_USER_COLLECTIONS` with a reason.
- A paused user is left out of background jobs at the query (`pausedUsersExcluded()`), their tokens stop resolving (`getCurrentUserId`), and the app shows `AccountGate`. A new job that selects users across the whole collection must add the same filter.
- Deletion order is data, then the Clerk user, then the `accountLifecycle` record last; a partial failure queues a retry that the daily `account-purge` workflow finishes.

## Gotchas that already cost us time

0b2. **Anything a serverless request must remember for the next one cannot live in process memory** (#526): the first fix for "Mitra retries an unavailable model every turn" kept the fact in a module-level map, passed its tests, and did nothing on Vercel because consecutive requests land on different instances. Shared facts go in Upstash Redis (`KV_REST_API_*`, already used by the rate limiter) with a short expiry, with the in-process map only as the fallback, and the test must use two independent instances over one fake store. `src/lib/ai/modelAvailability.ts` is the pattern. Also: a catalog entry is not proof the provider serves that model for this key; the router now learns `model_unavailable` per key for 30 minutes.

0a. **Screener's peers table is sector-specific, so read it by header** (#521): TCS's table has seven IT-services KPI columns (BFSI mix, Americas share, client counts, attrition, order TCV) before CMP / P/E / market cap, and a fixed-position parse (`cells[2:11]`) shifted every value (P/E landed in `sales_qtr`, market cap in `qtr_sales_var_pct`) and named the company "Source". `_parse_peer_rows` now maps columns by header and stores nothing when cmp, P/E or market cap is missing. The service writes one `peer_comparisons` snapshot per day and the app reads the newest, so bad snapshots hide the good older ones until they are deleted or overwritten by a fresh fetch. Production had **150 shifted rows (of 1,247) across 17 companies, from 2026-11-25 to 2026-12-12**; they were backed up and deleted on 2026-12-12 (signature: `cmp`, `pe` and `market_cap` all null) and the data service redeployed (revision `00010-84g`). The app then kept the old answer for up to an hour because of its own cache: see "Checking a data fix without waiting for the cache". Fixture: `tests/fixtures/screener_tcs_sector_peers.html`.

0. **A failed MongoDB connect used to stick** (#158): `src/lib/mongodb.ts` connected once at import, so one cold-start failure (`MongoServerSelectionError ... ReplicaSetNoPrimary`) broke every request on that instance. It now connects lazily, never caches a failure and retries once. If you see that error in production logs again, it is Atlas reachability (check the cluster and its network access list), not the code.

0b. **Long AI generations need room, and Safari reports a non-JSON reply oddly** (#162): a brief on the thinking model takes about 35 to 100 s, so one-shot AI routes need `maxDuration = 300` (the plan maximum; 60 s cuts them off with a plain-text timeout page). Safari's `response.json()` on that page throws "The string did not match the expected pattern." A client that calls an AI route should read the reply defensively and map it with `src/lib/http/generationError.ts`. **Open risk:** Safari may drop a request that is silent for about 60 s even when the server allows 300 s; if a brief still fails there, keep the response alive with periodic whitespace or generate asynchronously and poll. A finished brief is cached for 24 h, so retrying shows it at once.

1. **Next 16:** the request middleware is `src/proxy.ts` (not `middleware.ts`). Read the bundled docs; don't rely on older Next knowledge.
2. **macOS is case-insensitive:** `Pagination.tsx` and `pagination.ts` in the same folder clash. Name helpers differently (`pageMath.ts`).
3. **Stray duplicate files** named like `name 2.ext` (an IDE/file-sync bug) appear locally, are byte-identical and gitignored (`* [2-9].*`), but break `tsc`, `next build` and Alembic ("Multiple head revisions") when inside scanned folders. They also appear inside `.next/cache/turbopack` (a corrupt cache that makes `next dev`/`build` fail with "Failed to open database"; fix: `rm -rf .next`), as `.git/index 2…` copies and `.git/logs/refs/heads/… 2` files. **Scope the delete and count first:** on 2026-11-11 a repo-wide `find . -name "* [0-9]*" -delete` (only `node_modules`, `.next`, `.git`, the venv pruned) removed **25,329** files, far more than the ~20 expected under `src/`/`docs/`; tracked files were untouched and all tests passed, but the rest were gitignored and unrecoverable (`.claude/` was left empty). List with `find … -print | head` and `| wc -l` before adding `-delete`, and limit it to `src docs public`. **2026-11-11 (after v0.3.0):** found and removed **239** duplicates (166 in `.next/dev`, 44 in `.next/cache`, 8 ADR copies in `docs/decisions`, plus `CHANGELOG 2.md` / `CHANGELOG 3.md`, `scripts/release 2.mjs`, `scripts/deploy-prod 2.sh`, `.github/workflows/release 2.yml`). Before deleting: all 239 were gitignored and none tracked, and the ones that differed from their original were **older snapshots** (the CHANGELOG and ADR copies were strict subsets; `release 2.mjs` was the old pre-#95 script). The count was then 0, `git status` clean, `tsc` clean. `.git/index 2` to `.git/index 5` were left alone (harmless git-internal copies). **Likely cause (unconfirmed):** the repo lives in `~/Desktop`, which macOS can sync through iCloud ("Desktop & Documents Folders") and iCloud creates ` 2` conflict copies; if so, move the checkout out of `~/Desktop`/`~/Documents` (for example `~/dev/`) or turn that sync off, because deleting them only treats the symptom.
4. **Don't run `next build` while `next dev` runs in the same directory** — they share `.next` and corrupt each other. Build in a copy, or stop dev first.
5. **Embeddings run in `fundamentals-api` `POST /embed`** (`fastembed`, 384-dim), never in the Next app — `onnxruntime-node` can't load on Vercel. `EMBED_DIM = 384` must stay in lockstep across `src/lib/rag/embed.ts`, `app/ingestion/embeddings.py` and the Atlas Vector Search index def in `src/lib/rag/chunks.ts`.
6. **BSE returns 403 to automated clients** (Vercel and local). Don't spoof browsers; the Advisor accepts a filing URL or pasted text.
7. **IPO source is a client-rendered SPA**; scraping runs out of band in `refresh-ipos` (Playwright), parsed by `_parse_ipo_rows`. SME issues are badged "BSE SME"/"NSE SME", mainboard "IPO". A backfill migration (`d3f8b2a61c47`) classifies older rows by application size (price × lot ≥ ₹50,000 → SME).
8. **Production is a Clerk *dev* instance:** bare `curl` of `/` or `/dashboard/*` sees a handshake only a browser completes — not a regression.
9. **Next dev caches `fetch` data** (`revalidate`), so the dev server can show stale API data for minutes after a DB change.
10. **A `vercel.json` misconfiguration once took `fundamentals-api` down** (2026-09-27, see `session-log.md`); treat deploy config changes carefully and smoke-test.
11. **New outbound fetches** in the Python service must reuse the SSRF-safe helpers in `app/security.py` (`resolve_public_target`, `PinnedTarget`) and `log_safe` for user-controlled log values (ADR 0032).
12. **GitHub board:** project workflows can only be enabled in the web UI (the API can only delete them); setting Status = Done closes the issue; the `project` token scope is needed for `gh project …`.
13. **Squash merges** make `git rev-list main..branch` report unique commits after a branch is merged — compare file contents against `origin/main` instead.
15. **Stray `* 2.*` duplicates are recreated in `src/` as you edit, and `vercel deploy` uploads them.** They are gitignored (so CI is green) but break the remote `tsc` (e.g. `index 2.ts` importing a deleted file) and the deploy fails. Right before deploying: `find src public -name '* [2-9].*' -delete` (confirm `git ls-files src public | grep -E ' [2-9]\.'` is empty first). They can also appear as `.git/refs/heads/… 2` files that break `git pull`.
14. **`lsof -ti:3000` lists browser *clients* as well as the server.** Use `lsof -nP -iTCP:3000 -sTCP:LISTEN` before killing anything. (A killed browser helper is how this was learned.)

## Using different coding agents on this repo

Antigravity has project skills in `.agent/skills/` and the workflows `/start-session`, `/new-issue`, `/pre-pr` and
`/end-of-session` ([agent-setup.md](./agent-setup.md)).

| Tool | Reads | Notes |
|---|---|---|
| Cursor | `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*.mdc` | `.cursor/rules/marketmitra.mdc` is always-on and points here |
| Antigravity | `GEMINI.md`, `AGENTS.md` (and a rules folder) | `GEMINI.md` just points at `AGENTS.md`; it takes precedence on conflicts, so it must not duplicate rules |
| Claude Code | `CLAUDE.md` | imports `AGENTS.md`; used up to 2026-12-26, then the maintainer moved to Antigravity |

Things that existed only in Claude Code's private setup and are now in this repo: the workflow rules (AGENTS.md),
the gotchas above, and the maintainer's coding preferences. Things that do **not** carry over: Claude's skills,
hooks and permission prompts — in another tool, simply follow the safety rules in `AGENTS.md` by hand.
`next dev` rewrites the marked Next.js block in `AGENTS.md`; leave the markers intact.

### Kickoff prompt for a new agent session

Paste this as the first message in Cursor / Antigravity / any new tool:

> You are taking over the MarketMitra repo. Read `AGENTS.md` and `docs/HANDOFF.md` fully, then run
> `git log --oneline -10`, `gh issue list`, `gh pr list` and look at the project board. Reply with: (1) the
> current state of `main` and production, (2) the open work and what you'd do first, (3) the exact workflow you
> will follow for a bug I report and for a feature I request, (4) what you will never do without asking me.
> Don't change anything yet.

A correct answer names the issue-first loop (issue → `fix/<n>-slug` branch → PR with `Closes #N` → squash merge when
checks are green), the Project board and milestones, the "no deploy / prod migration / secrets without asking" rule,
Next.js 16 + `src/proxy.ts`, and the open Advisor/IPO items above. If it misses any, point it at the file again.

---

## Feature status history (moved here from the old `CLAUDE.md`, September 2026)

> **Historical.** Written in September 2026 and carried over unchanged. Where it conflicts with "Where we are" above, that section wins — for example the screener's daily refresh **is** running and its coverage is complete, and `v2` no longer exists.

**Phase 10a — RAG** ([ADR 0020](./decisions/0020-phase-10-rag-chat.md)) — done, archived, deployed + verified live on hosted 2026-09-07. `chunks` collection + Atlas Vector Search index; **embeddings run on `services/fundamentals-api` `POST /embed`** (`fastembed`, `bge-small-en-v1.5`, 384-dim — NOT in the Next app; `onnxruntime-node` won't load on Vercel), `src/lib/rag/embed.ts` is an HTTP client to it; `POST /api/cron/index-corpus` (`.github/workflows/index-corpus.yml`, every 2 h); agentic tool-calling chat (`search_context` + the 7 MCP tools); retrieval-grounded stock/portfolio/IPO insights; per-user layer (`/api/notes` + `/notes`, holdings snapshot, chat history). **Everything degrades to pre-Phase-10 behaviour** when the corpus/embed service is unavailable. Full detail + the onnxruntime saga: [`./archive/rag-chat.md`](./archive/rag-chat.md). `EMBED_DIM = 384` must stay in lockstep across `embed.ts` / `embeddings.py` / the index def in `chunks.ts`.

**Phase 10b — research surface** ([ADR 0020 amendment](./decisions/0020-phase-10-rag-chat.md#amendment-2026-09-07-phase-10b-scoped)) — done, archived, deployed 2026-09-07. `POST /api/research` (subject = company | theme | portfolio | comparison; BYO key, `ai` tier, **no cache**, `generateInsightText` @ 3.5k tokens) + `/research` (`ResearchPageClient` + `MarkdownLite`). A structured brief, retrieval + synthesis only — **no agentic loop** (that's Phase 11). Detail: [`./archive/rag-chat.md`](./archive/rag-chat.md#phase-10b--the-research-surface).

**Phase 11 — multi-agent analytical briefings** ([ADR 0021](./decisions/0021-phase-11-multi-agent-analysis.md)) — built, tested, **verified with a real live end-to-end run** (TCS, self-host, 2026-09-12), merged to `main`/`v2`, and **deployed to production 2026-09-12**. Four analyst agents → bull/bear debate → synthesis briefing, async checkpointed runs (`/api/agents/run` → `/api/agents/tick` → `/agents`), a daily reflection loop. Stops before any trade decision — no trader/risk-manager/position/execution, ever. Detail: [`./archive/multi-agent-analysis.md`](./archive/multi-agent-analysis.md).

**Still open** (non-blocking): one real alert fire + one real IPO-alert fire in market hours; pre-bundle the `bge-small` embedding model (kills a ~18s cold-instance download); filings-in-corpus needs an un-blocked PDF host (BSE 403s Vercel's IP). Optional Resend verified domain in `ALERT_EMAIL_FROM`; rotate the Resend + `re_…` keys pasted in chat.

### Active-focus notes from September 2026

**No build in flight.** Everything below — including the collapsible sidebar navigation
([ADR 0026](./decisions/0026-collapsible-sidebar-navigation.md)), the stock detail
page restructure + shareholding 100%-stacked-bar chart ([ADR 0027](./decisions/0027-shareholding-stacked-bar-chart.md)),
the Mitra character redesign (`src/components/mitra/MitraCharacter.tsx`, now used by the AI
insight card, the sidebar/mobile-header logo, and the floating chat widget alike), the
Price History range-tab bug fix, and the landing-page navbar/hero blend fix + Markets page
per-user wishlists + self-serve Slack/Telegram/WhatsApp/webhook alert channels
([ADR 0028](./decisions/0028-user-wishlists-and-notification-channels.md)) — is merged to
`main`/`v2`, pushed, and **deployed to production**, most recently 2026-09-27 (wishlists +
alert channels + navbar link fixes, verified live including the signed-out→sign-in→
signed-back-in round trip; one checklist item — Portfolio's holdings-news section — wasn't
verifiable live since the hosted account currently has no holdings), and before that the
same day (Mitra character + price-history fix — that deploy also caused and then fixed a
real production outage on `fundamentals-api`, root-caused to a `vercel.json` misconfiguration;
full account in `session-log.md`), before that 2026-09-20.

- **Screener** ([ADR 0025](./decisions/0025-screener-bulk-ingestion-and-shared-filter-schema.md)) — `/screener` filters the NSE universe by financial criteria; Mitra's `run_screener` tool shares the exact same preset filter schema (no custom query builder in v1 — deliberate, on both sides). New bulk, out-of-band ingestion pipeline (`screener_metrics` table, `scripts/refresh_screener_universe.py`, daily cron) since every other `fundamentals-api` table is populated lazily per-company. **The prod Neon migration (`15d9b474e4fe`) is applied and the endpoints are live** — but the daily cron is **not yet activated**: only a `--limit 5` local test run has happened, not the real full-universe (~2,570 company) run, so production's `screener_metrics` table is currently empty. Do that full run and review it before turning the cron on.
- **Live-quote fix (yahoo-finance2 + NSE/BSE) + stock aggregate endpoint** ([ADR 0024](./decisions/0024-live-quote-yahoo-finance2-and-stock-aggregate-endpoint.md)) — dashboard/portfolio prices were stale (the UI never called a real live-quote path, deriving price from the latest end-of-day close); fixed by wiring yahoo-finance2 (primary) → NSE → BSE into the dashboard home, markets, portfolio, and stock page alike. Also `GET /api/stock/{ticker}`, a screener.in-style aggregate endpoint. Verified live in production (`/api/stock/TCS` returns a real yahoo_finance2 quote).
- **Index detail pages** (`/index/[name]`) — NIFTY 50/SENSEX/NIFTY BANK/INDIA VIX each get a stock-page-like detail page (live quote, 52w hi/lo, price chart via yahoo-finance2, general market news), reached via search or the existing index cards — **deliberately not in the nav**. Verified live in production.
- Mitra navigation + file-based portfolio import ([ADR 0022](./decisions/0022-mitra-navigation-and-file-import.md)) — deployed 2026-09-12; archiving/pruning protocol still deliberately not run.
- The production-readiness pass ([ADR 0023](./decisions/0023-analytics-and-cookie-consent.md)) — legal/security/SEO/a11y/mobile, now pushed and deployed alongside everything above. Privacy Policy/Terms still flagged as needing the user's own lawyer review before being treated as final.

Mobile app development (formerly Phase 12) is dropped — not on the roadmap; that number is now Screener's.

**Non-blocking follow-ups** (see docs/ROADMAP.md): pre-bundle the `bge-small` embedding model into the fundamentals-api deployment; filings-in-corpus (blocked — BSE 403s Vercel); one real alert fire + one real IPO-alert fire in market hours.

### Standing facts

**Standing facts that outlived the phase detail:**

- **Deploy mechanism:** both Vercel projects deploy via the Vercel CLI
  (`vercel deploy --prod --yes`; `.vercel/project.json` linked to `marketmitra-v2`). The CLI
  session is authenticated as the user and persists locally. `services/fundamentals-api/`
  → `https://marketmitra-fundamentals-api.vercel.app` (Vercel Python fn + Neon Postgres,
  [ADR 0013](./decisions/0013-fundamentals-api-vercel-hosting.md)); `marketmitra-v2`
  → `https://marketmitra-v2.vercel.app`.
- **Deployment-mode gate** ([ADR 0010](./decisions/0010-deployment-mode-gate.md)) is
  live in prod (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`). Every new feature must respect
  `isHosted()`; feature backends gate on their own config env vars, never `isHosted()`.
- **Prod runs on a Clerk *dev* instance** (`touched-perch-1357.clerk.accounts.dev`) —
  pre-existing; bare `curl` of `/` or any `/dashboard/*` sees a handshake/rewrite only a
  real browser completes. Not a regression.
- **No paid tier, ever.** The landing page's "Two ways to run it" framing is settled
  ([ADR 0016](./decisions/0016-landing-page-no-paid-tier-reconciliation.md)); the
  hosted instance's fair-use rate limiting shipped in Phase 9 and is live (Upstash).
- **Post-sign-off follow-ups** (small, non-blocking) are listed in docs/ROADMAP.md after Phase 8:
  activating the alert-eval + IPO-refresh GitHub Actions schedulers, Resend email delivery,
  DRHP grounding for IPO briefs, one real alert fire + one real IPO-alert fire in
  market hours.
