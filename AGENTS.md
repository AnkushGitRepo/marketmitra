# MarketMitra v2 — instructions for any coding agent

This is the **single source of truth** for AI coding agents working in this repo (Cursor,
Antigravity, Claude Code, Codex, …). `CLAUDE.md`, `GEMINI.md` and `.cursor/rules/` only point
here — if two files ever disagree, **this file wins**. Keep it short: detail lives in `docs/`.

## Start here (every new session)

1. Read this file fully.
2. Skim [`docs/CODEMAP.md`](./docs/CODEMAP.md) to find where things live instead of listing the repo, then read [`docs/HANDOFF.md`](./docs/HANDOFF.md) — where the project is right now, what is open,
   how to run/deploy it, and the gotchas that cost us time before.
3. Read the last 3 entries of [`docs/session-log.md`](./docs/session-log.md).
4. **Picking up an issue?** Run `npm run checkpoint -- resume <N>` before anything else (see below).
   Check live state, do not trust memory or documents: `npm run state` (main, production, pull requests, decisions waiting), `gh issue list`,
   and the board https://github.com/users/AnkushGitRepo/projects/2.
5. Next.js here is **v16 with breaking changes** — read the relevant guide in
   `node_modules/next/dist/docs/` before writing Next code (see the managed block at the bottom).

## Project summary

MarketMitra is a financial dashboard for Indian markets (indices, stocks, IPOs, news sentiment,
screener, alerts, AI insights). v2 is a full teardown-and-rebuild of the v1 repo into a single
Next.js + MongoDB Atlas stack, built to serve both a human dashboard and a documented API surface
an AI agent can call ([ADR 0001](./docs/decisions/0001-teardown-and-rebuild.md)). Free and
open-source; maintainer: `AnkushGitRepo`.

## Stack (non-negotiable constraints)

- Next.js, App Router, TypeScript ([0002](./docs/decisions/0002-nextjs-app-router.md)); Node 24
- CSS Modules + `styles/tokens.css` — **no Tailwind, no Bootstrap, no hand-rolled utility framework** ([0003](./docs/decisions/0003-css-modules-no-framework.md)); build every page against [`docs/design-system.md`](./docs/design-system.md) (landing) or [`docs/design-kit.md`](./docs/design-kit.md) (the app), not the last page you saw
- Backend = Next.js API route handlers only, **no separate Express server** ([0004](./docs/decisions/0004-nextjs-api-routes-as-backend.md)) — **scoped exception:** `services/fundamentals-api/` is a standalone Python/FastAPI service for data ingestion/serving ([0011](./docs/decisions/0011-three-tier-fundamentals-data-sourcing.md), [0013](./docs/decisions/0013-fundamentals-api-vercel-hosting.md))
- **No paid tier, no billing, no trial limits — ever.** Free libraries/sources only, identical in hosted and self-hosted mode ([0011](./docs/decisions/0011-three-tier-fundamentals-data-sourcing.md), [0016](./docs/decisions/0016-landing-page-no-paid-tier-reconciliation.md))
- Auth = Clerk, **hosted mode only** ([0005](./docs/decisions/0005-clerk-auth.md)); DB = MongoDB Atlas (native driver) + Neon Postgres for the fundamentals service; hosting = Vercel
- **Every feature ships UI + a documented API endpoint together** (`public/openapi.json` must list every route — a test enforces it)
- **Deployment-mode gate** ([0010](./docs/decisions/0010-deployment-mode-gate.md)): respect `isHosted()` (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted` in prod); feature backends gate on their own config env vars, never on `isHosted()`. Self-host = single local user (`getCurrentUserId()` returns `'local'`).
- Never invent metrics, user counts or "battle-tested" language in README or copy. This is a fresh v2 — say so plainly.
- AI: Vercel AI SDK v7, bring-your-own key (Gemini / Anthropic / OpenRouter). Mitra/insights never give investment advice by default (see `GUARDRAIL` in `src/lib/ai/prompts.ts`); the only exception is the **opt-in, off-by-default** unrestricted mode ([0054](./docs/decisions/0054-unrestricted-mitra-local-only.md), [0070](./docs/decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md)): available on a local install, and on the hosted site only to an admin listed in `ADMIN_USER_IDS`; enforced server-side, so an ordinary hosted user can never get it.

## Working agreement (how work is done here)

These rules were set by the maintainer. Follow them exactly.

**0. Finish the issue; do not ask for routine approvals** ([0129](./docs/decisions/0129-one-pr-per-issue.md)). The maintainer's approval of this
agreement covers the whole loop: issue, branch, commits, tests, review, pull request, squash merge once the required checks are green, closing,
then the next issue. Do these without asking or waiting. Stop and ask only for:
- a choice that is the maintainer's (product, cost, new account or service, production data, unclear scope on more than a small change);
- a deploy, production migration, release, secret, or anything destructive or hard to undo (see Safety rules).

A question about one part does not stop the rest: record it (label `needs-decision`, below) and carry on with everything it does not block.

**One pull request per issue, and it closes the issue.** Put all of an issue's work on its one branch as several commits, then open one pull
request with `Closes #N`. Never deliver slices as a series of `Part of #N` pull requests. For a large issue, do every item that needs no
decision in that branch, move what is left (items awaiting a decision, or truly separate work) into a new follow-up issue that lists them, and
close the original. Finish one issue before starting another. If a session ends early, push the branch and update the checkpoint; do not open a
pull request for partial work. Only two cases differ: an unrelated fix that blocks yours gets its own issue and pull request, and a step only the
maintainer can do (such as a production migration) leaves the issue open, said once in a comment.

**1. Issue first.** When the maintainer reports a problem or asks for a feature, create a GitHub
issue **before touching code**: `gh issue create` using the fields of `.github/ISSUE_TEMPLATE/`
(bug_report / feature_request), labels (type `bug`/`enhancement`/`documentation` + an `area: …`
label + `priority: …` for bugs), `--assignee AnkushGitRepo`, and a `--milestone`. A feature that
arrives outside GitHub (chat, email) gets its issue too, with acceptance criteria in the body; if
scope is genuinely ambiguous, confirm the criteria with the maintainer before building. If an
issue already exists, work from it — never create a duplicate. Trivial doc typos don't need one.

**Side findings get an issue too.** If you notice something wrong while doing other work, do not ignore it: check for an existing issue, create one as above (say what was and was not investigated) and tell the maintainer. Filing it is not permission to fix it in the current branch. Ask subagents to report such findings back.

**Who it is for** (maintainer, from their own experience): people in India who invest but have no time to follow the market, such as
someone with a job, who may add their holdings and not look for months. They want to be told what is happening to what they own, in one
place instead of many sites. Everything is free; AI features need the user's own API key, so say what a feature does without one. Never
promise protection or imply advice. Test a design against this person first: what reaches them if they never open the app?

**Start from the user** ([0125](./docs/decisions/0125-start-from-the-user.md)). Working code nobody needs, or that confuses, is not done.

- **Before building** a feature, page or visible change, write a **user brief** in the issue: who it is for and in what situation; what
  they are trying to do, and why; what they do today; how this helps; what could confuse or mislead them; how we will know it helped.
- **Say what each answer rests on:** `seen` (a real user said or did it; say who and when), `maintainer` (their own view) or `guess`.
  Never present a guess, or an AI persona, as research; never invent users, quotes or numbers.
- If who needs it or why is only a guess and the work is more than small, ask the maintainer before building. A bug that breaks
  something users already rely on needs no permission: just say who it hits and how.
- **Simplest thing that works:** prefer improving or removing something over a new page, setting or option.
- **After building,** use it as a first-time user would, empty, loading and error states and a phone width included: is the next step
  obvious, is every word plain (no jargon or unexplained figure), can they recover from a mistake, could a number or AI text be read as
  advice or as more certain than it is? Fix what you find, or say what is left, in the PR's "For the user" section.

**A question only the maintainer can answer** (a product or cost choice, production data, a new account or service) gets the label
`needs-decision` on its issue, with the options and your recommendation in a comment. Remove the label once answered. That label is the
only list of waiting decisions.

**Small changes** (one file, a few lines, no behaviour a user would notice, such as a typo or a comment) need the branch (`chore/trivial-slug` or
`docs/trivial-slug`) and PR, but no issue, `Closes #N`, checkpoint, feature-doc or session-log entry. Anything touching auth, data, money figures or migrations is never small.

**Review the fix too.** When a review changes code around auth, stored data, migrations or rate limits, have the new diff reviewed again,
or say plainly that it was not.

**2. One branch per issue**, cut from an up-to-date `main`, named `fix/<issue#>-slug`,
`feat/<issue#>-slug`, `chore/<issue#>-slug` or `docs/<issue#>-slug`. `main` is the **only**
long-lived branch and is protected (PR required; checks `build`, `python` and the three CodeQL
`Analyze` jobs must pass; no force-push). Never commit to `main` directly.

**3. Commits** use Conventional Commits — concise imperative subject `type: description` (`feat`,
`fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`) — **one logical change per commit**.
Every PR that spans multiple layers must contain **multiple commits** rather than one bundled
commit: split core logic/math, backend/migration, each distinct UI or accessibility fix, CSS
tokens/typography, and docs (`docs/features/*.md`, `CHANGELOG.md`, `docs/HANDOFF.md`,
`docs/session-log.md` as separate trailing commit(s)). Every commit **must have a substantive multi-line body** wrapped at ~72
characters explaining what changed structurally, the *why* / key trade-offs or defaults, any
relevant ADR (`ADR NNNN`), and `#N` (`Closes #N` or `#N`) — never a bare `Ref #N` stub or lazy
one-liner. Match the repository's commit quality (`git log --no-merges -n 10`). End every commit
authored or edited by an AI coding agent with its `Co-authored-by:` trailer (e.g.,
`Co-authored-by: Antigravity <noreply@google.com>`, `Co-authored-by: Cursor <cursoragent@cursor.com>`,
`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`, or
`Co-authored-by: Codex <noreply@openai.com>` — using the tool's own trailer if it injects one).

**4. Pull request** from `.github/PULL_REQUEST_TEMPLATE.md` (fill the headings and checklist for
real): `Closes #N`, the same labels, milestone and assignee as the issue. Run the checks first:
`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` (and the Python tests if
`services/fundamentals-api` changed).

**5. Merge** with **squash** once the required checks are green — the maintainer authorised this for
every issue an agent works on (rule 0), without asking again. Then update `main`, and delete the local branch. The remote
branch is deleted automatically by the repo setting; if stale branches remain, verify they are
fully merged (compare their files with `origin/main` — squash merges make `git rev-list` counts
misleading) and list them for the maintainer.

**6. Project board + milestones.** Board: https://github.com/users/AnkushGitRepo/projects/2
("MarketMitra": Todo / In Progress / Done). Ten built-in project workflows are on, so new issues/PRs
are added as Todo automatically, and closing/merging sets Done — **setting Status to Done closes
the issue**, so only do that for finished work (leave an issue In Progress while a manual step
remains, e.g. a production migration). Move an item to In Progress when work starts. Milestones are
one per release/goal; create a new one rather than reusing a finished one. Dependabot PRs need no
issue and stay off the board.

**7. Versions and releases** ([0051](./docs/decisions/0051-version-management.md)). One SemVer product version in
`package.json` (the API reference follows it). A new version is a release, cut **only when the maintainer asks for one**: `npm run release` (reads the
Conventional Commits, bumps `package.json`, the lockfile, `openapi.json` and `CHANGELOG.md`), then commit it as exactly
`chore(release): vX.Y.Z` on a `chore/<issue>-release-vX.Y.Z` branch, PR, squash-merge; the Release workflow tags and publishes it.
A deploy does **not** imply a release ([0059](./docs/decisions/0059-deploys-do-not-imply-a-version.md)): `npm run deploy:prod` deploys `main` as it is and verifies production by commit, with no new version. PR titles must stay Conventional Commits.
The release script picks the bump from the commit types (SemVer: `fix` = patch, `feat` = minor), so type commits honestly; small fixes are not a release on their own.

**8. Report faithfully.** If tests fail, say so with the output; if a step was skipped, say that;
say what was and was not verified. Don't claim something is fixed in production without checking
production.

**9. Changelog** ([0061](./docs/decisions/0061-changelog-keep-a-changelog.md)). `CHANGELOG.md` follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)
and SemVer: written for humans (one sentence per notable change, never a commit subject or a git log), an `## [Unreleased]` section on top that each
PR adds its entry to, then one `## [X.Y.Z] - YYYY-MM-DD` per release, newest first, with only the sections Added / Changed / Deprecated / Removed /
Fixed / Security (omit empty ones) and compare links at the bottom. Always list breaking changes (prefix **Breaking:**), deprecations, removals and
security fixes; leave out docs, tests, chores, CI and invisible refactors. A pulled version is marked `[YANKED]`. `npm run release` moves the
`[Unreleased]` entries into the new version and rewrites the compare links; if `[Unreleased]` is empty it seeds a marked draft that must be rewritten by hand.

## Checkpoints: any agent can stop at any moment

Usage limits end a session without warning, so record progress **as you go**, never "at the end". One checkpoint per issue, a single comment
on that issue ([0124](./docs/decisions/0124-issue-checkpoints.md)); **never** create handoff, plan or notes files in the repository for this.

- **Resume:** `npm run checkpoint -- resume <N>`. Trust its git section over its notes, verify a finished step only if something contradicts it, and do not redo it.
- **Start** (right after the issue and branch): `start <N>`, then `note <N> goal "…"` and add the steps this issue needs (`step <N> migration todo`); mark unneeded ones `skip` with why.
- **Before** beginning a step, mark it (`step <N> <name> doing`); after it, `done` with a short note (file, command, result). Set `next <N> "…"` so precisely that an agent knowing nothing could do it.
- **Record at once:** maintainer answers and approvals (`note <N> decision`), unanswered questions (`question`), and what was tried and failed (`gotcha`).
- **Commit each finished piece** (and push the branch) so work is not only in one machine's working tree. Before a long command or a subagent, set `next` first.
- An approval written in a checkpoint is history, not permission: ask again before a deploy, migration or destructive step.
- One writer per issue: two agents updating one checkpoint can lose a change.
- The comment is public: no secrets, no personal data. Set `AGENT_NAME` (or `--agent`) to your tool's name. Without Node or `gh`, edit the comment by hand in the same format.
- Skip it for a change you will finish in one sitting of a few minutes, such as a typo.

## Safety rules (ask first)

- **Assume local env files point at production data.** Do not run migrations, seeds, workers or delete scripts until you know which
  database they reach. `alembic` refuses a database on another machine unless `ALLOW_REMOTE_MIGRATION=1` is set; setting it is the
  maintainer's step. Scope background workers to the `local` user.

- **Never deploy to production or run production migrations without the maintainer's explicit
  go-ahead.** Deploy = `npm run deploy:prod`, which wraps `vercel deploy --prod --yes` and deploys `main` as it is, with no new version (see HANDOFF). Production DB migrations need
  production credentials — the maintainer runs those.
- **Secrets:** never commit `.env*` values, keys or tokens; never print them; never paste them into
  issues/PRs/logs. `.env.local` and `services/fundamentals-api/.env` are gitignored. Add new env
  vars to `.env.local.example` (names only).
- No force-push, no `git reset --hard` / branch deletion of unmerged work, no destructive data
  changes without asking. Deleting branches already merged is fine.
- Don't download or run files from untrusted sources; don't bypass bot checks (e.g. BSE blocks
  automated downloads — supply a filing URL/text instead of spoofing a browser).
- **Mitra Advisor** (`ADVISOR_MODE=enabled`, ADR 0035, 0070) must never be offered to an ordinary hosted
  user: on the hosted deployment only a user in `ADMIN_USER_IDS` can reach it (and only with the flag on),
  and its thesis-review cron stays local-only. It never places orders and never gives return promises or
  "buy this" language. Unrestricted Mitra follows the same admin-only rule on hosted.

## Coding standards (the maintainer's preferences)

- **Immutability:** build new objects, don't mutate inputs. Pure functions for logic (allocation,
  screening, filtering) with the clock/network passed in, so they test without mocks.
- **Many small files** (200–400 lines typical, 800 max), organised by feature/domain.
- **Validate at system boundaries** with Zod (TS) / Pydantic (Python); fail fast with clear
  messages. Never trust API responses, user input or file content.
- **Handle errors explicitly**; user-friendly messages in UI, detailed context in server logs; never
  swallow errors. Route handlers answer `{ success, data, error }`.
- **TypeScript strict**; explicit types on exported APIs; no `any` (use `unknown` + narrowing);
  string-literal unions over `enum`; props as named interfaces. **Python:** type hints on every
  signature; ruff/black style.
- **Tests:** write the test first when adding logic; aim for ≥80% coverage of new logic. Vitest
  (`src/**/*.test.ts`, node env — pure logic, mocked storage) and pytest. Don't weaken a test to
  make it pass. Use Playwright for end-to-end flows.
- **No `console.log`** in committed code. No hardcoded secrets or magic values.
- Docs move with code: update `docs/` (architecture, api-surface, data-sources, ADR) and add an
  ADR (next number: 0130) for a real decision. ADRs are never pruned.

## Commands

```bash
npm install && cp .env.local.example .env.local    # then fill MONGODB_URI etc.
npm run dev            # Next app on :3000 (self-host mode: no login)
npm run lint | typecheck | test | build            # exactly what CI runs
npm run e2e            # Playwright; needs a local mongod (ADR 0107); first: npm run e2e:install
cd services/fundamentals-api && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"
.venv/bin/uvicorn app.main:app --reload --port 8420  # fundamentals service
.venv/bin/python -m pytest -q                        # Python tests
.venv/bin/alembic upgrade head                       # DB migrations (refused for a remote database)
bash scripts/smoke-test.sh                           # post-deploy checks against production
```

More (deploying, production migrations, scheduled jobs, environment) in `docs/HANDOFF.md`.

**When a rule fails twice, make it a check** (a test, a script or a hook) instead of adding more words here.

## Docs map

- [`docs/CODEMAP.md`](./docs/CODEMAP.md) — **where things live**: directory map and feature → files table (update it when you add a folder, page or workflow)
- [`docs/agent-setup.md`](./docs/agent-setup.md) — the agent folders (`.claude`, `.cursor`, `.agent`, `.agents`), their shared skills and how to keep them in sync
- [`docs/features/`](./docs/features/README.md) — one page per feature (overview, diagrams, API, data model, failure modes, review log); the README holds the review loop and template. Work that can only be confirmed after a maintainer deploy is listed in the PR and the page's Review log
- [`docs/HANDOFF.md`](./docs/HANDOFF.md) — what cannot be computed (kept under 150 lines): environment, deploy, gotchas, and **how to check a data fix without waiting for the cache** (clear it with `gh workflow run clear-data-cache -f symbol=TCS`)
- `docs/architecture.md` — current system architecture (routes, components, data flow)
- `docs/design-system.md` — colors/type/spacing/component patterns (landing page and token rules)
- [`docs/design-kit.md`](./docs/design-kit.md) — **how the logged-in app must look and behave**: canvas, colour roles, type, shape, every component and its states, data states, motion, accessibility, voice, agent checklist, known drift. Read it before building any `/dashboard*`-style page.
- `docs/decisions/` — ADRs, one per decision, numbered, **never pruned** (search the folder by title)
- `docs/data-sources.md` — every external API/scraper: endpoint, auth, rate limits, cost, ToS
- `docs/api-surface.md` and `public/openapi.json` — public API for agent consumers
- `docs/session-log.md` — the newest ~12 session entries; older ones are in `docs/archive/session-log/` (verbatim, one file per month, search with grep)
- `docs/ROADMAP.md` — roadmap and post-sign-off follow-ups
- `docs/archive/` — full detail for shipped features, the old compressed session-log rollup, and the verbatim session-log archive
- `docs/wiki/` — the published GitHub wiki source (auto-published from `main`)

## Context maintenance protocol

At the end of a work session, and when a feature is approved as done:

1. Update the lines in **`docs/HANDOFF.md`** that changed (no commit ids or open-issue lists) and add a short entry to `docs/session-log.md`
   (what changed, what was verified, what is not).
2. Collapse the finished feature's detail in `docs/architecture.md` to a 3–5 line summary + link;
   move full build detail (why, gotchas, abandoned approaches) to `docs/archive/<feature>.md`.
3. If `docs/session-log.md` has more than 15 entries, move the oldest, **unedited**, to
   `docs/archive/session-log/YYYY-MM.md` until 12 remain (steps in that folder's README,
   [0063](./docs/decisions/0063-session-log-archive-by-month.md)). Never summarise or delete an entry;
   to look something up in the archive, grep it instead of reading it whole.
4. Never prune `docs/decisions/`, `docs/data-sources.md`, or `docs/api-surface.md` — update them.
5. If you change a rule in this file, change it here only — the other entry-point files link here.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
