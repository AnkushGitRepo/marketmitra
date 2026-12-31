# Code map

> **Purpose.** Find the right files fast, without listing the whole repo (~1,200 tracked files).
> Directory-level only: it says *where* a thing lives, not how it works — for that see
> [`architecture.md`](./architecture.md) and the ADRs in [`decisions/`](./decisions/).
> **Keep it current:** when you add or rename a top-level folder, a `src/lib/*` or
> `src/components/*` folder, a page or a workflow, update the matching row (one line).
> Verify a path with `git ls-files <dir>` before trusting it.

## How to look something up

1. Know the feature? Use [Feature → files](#feature--files) below.
2. Know a URL? Page = `src/app/(app)/<segment>/page.tsx`; API = `src/app/api/<path>/route.ts`.
3. Know a symbol? `rg -n "<name>" src services` (tests sit next to the code as `*.test.ts`).
4. Know a decision? `ls docs/decisions | grep -i <keyword>` (ADRs, numbered, never pruned).

## Top level

| Path | What it is |
| --- | --- |
| `AGENTS.md` | The rulebook for every coding agent (wins over every other instruction file). `CLAUDE.md`, `GEMINI.md`, `CURSOR.md`, `.cursor/rules/` only point to it. |
| `skills/` | Ten preloaded `agentskills.io` `SKILL.md` financial workflows (`/portfolio-health`, `/stock-sip`, `/ipo`, `/earnings`, `/compare`, `/tax-harvest`, `/drawdown`, `/bullion`, `/add-holding`, `/create-skill`, #495). |
| `src/` | The Next.js 16 app (App Router, TypeScript, CSS Modules). |
| `services/fundamentals-api/` | Standalone Python/FastAPI data service (ingestion + serving), Postgres via Alembic. Hosted on Cloud Run (ADR 0060). |
| `public/` | Static assets, `openapi.json` (every API route must be listed — a test enforces it), `llms.txt`, `og-image.png`, `email/` images. |
| `docs/` | All project docs (see [Docs](#docs)). |
| `scripts/` | `checkpoint.mjs` (resume half-finished issues across coding agents, ADR 0124), `deploy-prod.sh`, `release.mjs`, `smoke-test.sh`, `setup-cloud-scheduler.sh` (alert and IPO-brief Cloud Scheduler jobs, #772), `reencrypt-secrets.mjs` (rotate the settings encryption key, ADR 0118, #765). |
| `evals/` | Offline Mitra golden eval suite (`mitra-eval/`: `28` cases, Vite/Vitest runner) and isolated Python `Harness²` `Propose–Probe–Compose` adapter (`harness2_adapter/`: allowlisted to `playbooks/*.ts` + `EXPERIENCE.md`). |
| `.github/` | CI + scheduled workflows (`mitra-harness-eval.yml` for harness checks), issue/PR templates, security/contributing docs. |
| `vercel.json` | Vercel config (one daily cron, `evaluate-alerts` at 04:05 UTC, a floor under the Cloud Scheduler jobs). |
| `package.json` | Scripts: `dev`, `build`, `lint`, `typecheck`, `test` (vitest), `eval:mitra:deterministic`, `release`, `deploy:prod`. |
| `next.config.ts`, `eslint.config.mjs`, `vitest.config.mts`, `tsconfig.json` | Tooling config. |
| `.env.local.example` | Names of every env var (never values). |

## `src/` — the app

| Path | What it is |
| --- | --- |
| `src/proxy.ts` | The Next 16 middleware: Clerk auth (hosted), PAT check, CSRF, rate limits. Its protected-route list must match `src/lib/routes.ts` (a test enforces it). |
| `src/instrumentation.ts` | Server start-up hook. |
| `src/app/(app)/error.tsx`, `src/app/global-error.tsx` | Error boundaries: the signed-in shell's error page, and the last-resort page when the root layout itself fails (#768). |
| `src/app/` | Routes. `(app)/` = signed-in pages, `api/` = route handlers, plus public pages (`page.tsx` landing, `changelog`, `privacy`, `terms`, `status`, `sign-in`, `sign-up`). |
| `src/components/` | React components, one folder per feature (see [Components](#srccomponents)). |
| `src/lib/` | All non-UI logic, one folder per domain (see [Lib](#srclib)). Pure functions with the clock/network passed in. |
| `src/lib/ipo/` | Pure IPO arithmetic (`verifiedMetrics.ts`: subscription sanity check, market cap, EV, P/S, EV/Sales, contingent liability %), exposed as the `validate_ipo_metrics` tool for the `/ipo` skill (#540). |
| `src/emails/` | Email rendering: `emails.ts`, `render.ts`, `text.ts`, `tones.ts`, `samples.ts`, `testSend.ts`, and `registry.ts` (which code sends each template; checked by a test), and HTML `templates/` (alert, notice, digest, welcome, verify-email, password-reset, promo, whats-new, mitra-summary). |
| `src/styles/tokens.css` | Design tokens. Build against [`design-system.md`](./design-system.md) (landing) or [`design-kit.md`](./design-kit.md) (the app: grainy teal shell, components, states). |

### `src/app/(app)/` — pages (each folder = one URL)

Pages are top-level (`/portfolio`, not `/dashboard/portfolio`; ADR 0037). The page list is
`APP_PAGE_SEGMENTS` in `src/lib/routes.ts`. Each folder has `page.tsx` (server) and usually a
`*PageClient.tsx` (client UI) plus page-local helpers and `*.module.css`.

`dashboard` (home) · `portfolio` · `markets` · `index/[name]` · `screener` · `ipos` · `news` ·
`research` · `agents` · `notes` · `alerts` · `mitra` · `mitra-activity` · `advisor` (+ `journal`,
`performance`, `policy`, `research`, `screen`) · `stock/[ticker]` · `settings` · `system` (+ `emails`) ·
`api-docs` (API explorer, MCP hub, try-it).

A new page must be added to `src/lib/routes.ts` **and** `src/proxy.ts`.

### `src/app/api/` — route handlers (`route.ts`; all answer `{ success, data, error }`)

| Prefix | Purpose |
| --- | --- |
| `advisor/*` | acknowledge, fit, journal, memo, overview, performance, plan, policy, review, screen |
| `analysts/*` | analyst desk: list, [symbol] (also edits the analyst's memory, #612), chat (web search), dispatch, retry |
| `ai/chat` | streaming AI chat |
| `alerts`, `alerts/[id]` | alert CRUD |
| `funds`, `funds/export`, `funds/facets`, `funds/compare`, `funds/[code]` (+ `nav`, `peers`, `xray`) | mutual funds (ADR 0067) |
| `holdings`, `holdings/[id]` | portfolio holdings |
| `insights/*` | one-shot AI briefs: ipo, market, news, portfolio, stock, stock-brief, chart-overlay (Auto-Chart), fund-xray |
| `markets/overview`, `commodities`, `bullion` (+ `[id]`), `news`, `search`, `stock/[ticker]` (+ `prices`) | market data |
| `mitra/*`, `mitra-activity` | Mitra chat: conversations, messages, files, context |
| `mcp` | MCP server endpoint |
| `tax` | tax view of holdings (`lib/tax/`: pure rules in `india.ts`, purchase dates, purchase lots in `lots.ts`, report); `holdings/[id]/purchase-date`, `holdings/[id]/lots` |
| Portfolio sub-pages | `(app)/portfolio/tax`, `(app)/portfolio/cash` | `tax`, `cash`, `holdings/[id]/purchase-date` | `components/portfolio/TaxHub`, `CashHub`; `components/appshell/AccountMenu` (the profile menu); `components/stock/ThesisCard` (stock page, My journal tab); `lib/tax/ledger.ts` |
| Value chart | `(app)/dashboard`, `(app)/portfolio` | none | `components/dashboard-charts/LineChart` (interactive SVG), `lib/dashboard/chartGeometry.ts` (pure geometry, stats, ticks) |
| `cash` | cash and liquid funds (`lib/cash/`; the what-if maths is `lib/portfolio/rebalance.ts`) |
| `journal` | decision and trade journal (`lib/tradeJournal/`: snapshot on every holding change via `lib/holdingCommands.ts`, pure view helpers) |
| `conviction` | conviction board entries (`lib/conviction/`: pure board logic, store, target-price alert sync) |
| `notes`, `notifications`, `watchlists`, `wishlists` | user data (each has `[id]` / `symbols` children) |
| `portfolio-import/*` | extract + confirm file import (parsing in `lib/portfolio-import/extractStructured.ts` + `normalize.ts`) |
| `research` | research page backend |
| `screener`, `screener/export`, `screener/facets` | screener |
| `settings/*` | ai (+ test), email-alerts, export, guardrails, notifications (+ test), preferences, tokens |
| `onboarding` | first-run wizard state: risk profile, completed / dismissed (ADR 0075) |
| `system/*`, `status`, `version`, `changelog`, `github/repo` | status, logs, email diagnostics, version, changelog |
| `cron/*` | scheduled jobs: advisor-review, analyst-dispatch, evaluate-alerts, index-corpus, refresh-screener-quotes, status-check, stock-analysts (guarded by `lib/security/cronAuth.ts`) |

## `src/lib/`

Top-level files: `mongodb.ts` (lazy Mongo client) · `deployment-mode.ts` (`isHosted()` gate,
ADR 0010) · `currentUserId.ts` (`'local'` in self-host; Clerk or PAT when hosted) · `routes.ts`
(page list + legacy redirects) · `rateLimit.ts` (Upstash, no-op without credentials) ·
`crypto.ts` (secret encryption) · `holdings.ts` (store) · `holdingCommands.ts` (every holding change and its side effects) · `insights.ts` · `userSettings.ts` · `version.ts`.

| Folder | What lives there |
| --- | --- |
| `advisor/` | Local-only Mitra Advisor (ADR 0035/0064). Sub-folders: `allocation`, `behaviour` (dip + trade checks), `diagnostics` (fit, stress, drawdown, deployment), `journal` (+ kill monitor, review job), `memo`, `performance` (paper), `policy`, `screen`; plus `guard.ts`, `flag.ts`, `pageGuard.ts`, `disclaimer.ts`, `chatTools.ts`. |
| `ai/` | AI SDK layer (`ai/research/` = the research agent's web search and page-reading tools and the runner that uses them, #364, ADR 0081; `urlGuard.ts` checks every page the research tools fetch (#775); `ai/research/providers/` = the provider chain behind `web_search` and `fetch_page`: `chain` (order, rests, daily cap, deadline), `classify` (quota vs rate limit vs bad key), `health` + `mongoHealthStore` (shared state), `tinyfish`/`tavily`/`firecrawl`/`langsearch` adapters, `hosts` (BSE/NSE never go to a provider), `index` (plain fetch first, notice when degraded), #607, ADR 0111): `providerCatalog` (the eleven providers and their model lists), `providerLogos` (Logo.dev domain map and publishable-token URL builder, #502), `modelList`/`pickerModels` (the live model list and picker grouping, #333), `keyVault` (`userAiKeys` encrypted multi-key vault, health/cooldown state, UTC counters, legacy migration, #493), `modelRouter` (`Auto` intent classifier, capability-aware model selection, `429`/auth key failover stream wrapper, #494), `providers`, `client`, `userAiConfig` (bring-your-own key), `prompts` (holds `GUARDRAIL`), `tradeActionCheck` (scan for buy, sell or target wording), `generate`/`structuredGenerate`, `stockBrief`/`structuredBrief`, `brief*`, `chatTools` (+ `askUserTool`, `a2uiTools`: tools that answer with an A2UI card, for Mitra chat and the Analyst Desk chat), `platformApi*`, `untrusted.ts` (prompt-injection fencing). |
| `commodities/` | Precious metals (ADR 0086): `view` (GST toggle, ETF sort), `convert` (parity price, duty constant), `rates` (view builder, ETF list), `getCommodities` (server fetch + cache). |
| `bullion/` | Physical gold, silver and platinum (#454, ADR 0087): `schema`, `store` (`bullionEntries`), `value` (estimated valuation). |
| `alerts/` | Alert evaluation: `evaluate`, `delivery` (claim, send, retry; #772), `evaluators`, `guardrails`, `ipoAlerts`, `marketHours`, `mitraBounds`, `portfolioMetrics`, `portfolioRules` (user rules, #442), `rulesForm`. |
| `analysts/` | Per-stock analyst desk: `engine`, `dispatch*`, `sweep*`, `caps*`, `criteria`, `evidence` (what a breached criterion rests on), `briefEmail` (brief → designed email), `memo`, `retry`, `store`, `desk*`, chat prompts/context. |
| `api-docs/` | Data behind the `/api-docs` page: categories, checks, MCP clients/tools. |
| `auth/` | `accounts` (Clerk account helpers), `admin`, `clientSession`. |
| `chart/` | Pro chart logic: `bars`, `drawings`, `indicators`, `fallback`. |
| `chat/`, `mitra-chat/` (`composerSend.ts` keeps a draft through a failed send, `saveTurn.ts` reports a reply that could not be saved, #773), `mitra-skills/`, `mitra-harness/`, `mitra/` | Chat history; Mitra workspace (conversations, attachments, file stores, summarise, windowing, starters); `mitra-skills` (`skillFormat`, `builtInSkills`, `skillStore`, `skillProposal`, `skillTools` for progressive `SKILL.md` loading and `[ Save Skill ]` confirmation cards, #495); Mitra harness (PII-free trajectory ledger, message feedback, modular `H0` playbooks, declarative `toolSurface`, `composePrompt`, deterministic `verify`, opt-in online `experience/` loop); activity log. |
| `dashboard/` | Client-side data layer: fundamentals/IPO/news/Yahoo clients, `quotes`, `stockAggregate`, `enrichedHoldings`, `heroMetrics`, formatting, search hook, mask/page contexts. |
| `email/`, `notifications/`, `welcome/` | Email sending + diagnosis; notification channels, delivery, store; one-time welcome email. |
| `mailings/` | Optional emails (ADR 0115): categories and opt-in, signed unsubscribe token, the send ledger, the `runMailing` runner, `job.ts` wiring, what's-new, digest and Mitra-summary content. |
| `github/`, `release/`, `version.ts` | Repo stats, release/changelog view helpers (`changelogView.ts`, `loadChangelog.ts`), version. |
| `http/`, `net/` | Shared HTTP error mapping; `retry`; `timeouts.ts` (the time budgets for data-service, live, bulk and Yahoo calls, #776); `mapWithConcurrency` (bounded parallel loops, #776). |
| `markets/`, `news/`, `stock/`, `screener/` | Market overview/pulse + TTL cache; news feed/topics; stock-page helpers (ranges, key ratios, sensitivity, signals); screener columns, params, presets, CSV, bulk quotes, Mitra screener. |
| `mcp/` | `server.ts` + `tools.ts`: read-only MCP tools wrapping `dashboard/*` clients (ADR 0019). |
| `mic/`, `shortcuts/` | Dictation guidance; keyboard shortcuts. |
| `ai/decision/` | Gemini Decision 2 (#561, ADR 0104): `client` (typed `askDecision`), `tasks` (the questions and how probabilities become decisions: router intent, advice check, news tone), `use` (user's key, opt-in, fallbacks). Route `api/insights/news-tone`; the News page button is in `(app)/news/NewsFeedClient.tsx`. |
| `speech/` | Natural voices for Listen (#560, ADR 0103): `select` (providers, voices, which one speaks), `providers` (Gemini / Sarvam / OpenAI request builders and parsers), `synthesize`, `keys`, `chunk` (split a reply, detect its script), `browserVoice` (best installed fallback). Route `api/mitra/speech`; client `components/mitra-chat/useSpeechSynthesis.ts`. |
| `notes/`, `wishlists/`, `preferences/`, `settings/`, `tokens/` | User notes; wishlists; preferences schema/store; settings tabs, export (`exportSources` loaders, `exportData` streamed JSON), confirm; personal access tokens (`pat.ts`, `patPolicy.ts` = the routes a token may read, ADR 0119, `store.ts`). |
| `portfolio/`, `portfolio-import/` | Portfolio metrics; file import (structured/unstructured extract, match, diff). |
| `rag/` | Retrieval: `chunk`, `embed` (calls the data service `/embed`), `indexer`, `retrieve`, `userSync`, `pdfTextClient`. |
| `scheduler/` | Local (self-host) schedules: `localSchedule`, `localAiSchedule`. |
| `security/` | `cronAuth`, `csrf`, `internalOrigin` (where the server calls its own API), `outbound` (SSRF defence), `safeHref`, `secrets`, `hostGuard` (self-host Host allow list, ADR 0117, #764), `listedSymbol` (404 for unknown symbols, #775), `reencrypt` (key rotation, ADR 0118, #765). |
| `account/` | Account lifecycle (ADR 0097; `pausedGate.ts` refuses writes and AI routes for a paused account with 423, ADR 0120, #771): `lifecycle` (pure states, 30-day date, request schema), `userDataRegistry` (per-user collections and their export disposition, ADR 0123), `erasure` (the erase), `service` (what each action does, in order), `lifecycleStore` (`accountLifecycle`), `deps` (Mongo, Clerk, event log). Browser side: `components/account` (`accountRequest` call and messages, `useAccountActions` with Clerk reverification, ADR 0121). |
| `cache/` | `dataCache`: cache tags for every data-service fetch, and the validated `symbol` / `tag` request for clearing them (ADR 0096). |
| `system/` | `eventLog`, `health`, `timeout`, `uptime` (pure 30-day aggregation & magnification math), `uptimeStore` (`systemUptimeDays` 30-day snapshot store). |

## `src/components/`

One folder per feature, each with `*.module.css`; shared pieces in `common/`.

`advisor` · `alerts` · `analysts` · `appshell` (Sidebar, AppHeader, MobileTabBar, `navItems.ts`, notifications, AI widget) ·
`auth` (Clerk wrappers, `clerkAppearance.ts`) · `changelog` (`ChangelogView`) · `common` (ConfirmDialog, TypedConfirmDialog, KebabMenu, DataUnavailable, InfoPopover, LiveStatus, and the keyboard helpers `useMenu`, `useDismiss`, `rovingKeys` over the pure `lib/a11y`) ·
`dashboard-charts` (cards and chart widgets used on dashboard/stock pages) · `ipos` · `landing` (public site) ·
`markets` · `mitra` (the one Mitra mascot, `MitraOrb`, its pose mapping and pointer gaze; ADR 0110) · `mitra-chat` · `news` · `portfolio` · `pro-chart` (lightweight-charts workspace) ·
`screener` · `settings` · `status` (`UptimeCard`) · `stock` (deep dive, financials, peers, signal matrix) · `watchlists`.

## `services/fundamentals-api/` (Python / FastAPI)

| Path | What it is |
| --- | --- |
| `app/main.py` | App entry. |
| `app/api/routes/` | HTTP routes: companies, documents, embed, financials, funds, indices, ipos, news, pdf_text, prices, quote, screener, search. `app/api/deps.py` = shared deps. |
| `app/services/` | Query/serving logic: fundamentals, ipo, news, screener, search (+ index); mutual funds: `mf_query` (reads), `mf_ingest` (writes), `mf_metrics` (pure returns/risk maths). |
| `app/ingestion/` | Data sourcing in three tiers (ADR 0011): `tier1_nse_bse`, `tier2_yfinance`, `tier3_*` scrapers, plus `orchestrator`, `quotes`, `news` (+ `news_decision`: optional Gemini Decision 2 tone for new headlines, #565, ADR 0105), `indices`, `mf_amfi` + `mf_mfapi` (mutual fund master/NAV, ADR 0067), `embeddings`, `pdf_*`, `xbrl_parser`, `filing_discovery`, `company_master`, `rate_limit`. |
| `app/db/`, `migrations/versions/` | SQLAlchemy models/session; Alembic migrations. |
| `app/schemas.py`, `config.py`, `security.py`, `rate_limit.py` | Pydantic schemas, settings, auth tokens, per-IP limiting. |
| `scripts/` | `refresh_ipos.py`, `refresh_screener_universe.py`, `refresh_funds.py` (mutual funds), `refresh_stock_sips.py` (Stock SIP precomputation). |
| `deploy-cloud-run.sh`, `Dockerfile` | Deploy (see HANDOFF for the `CLOUDSDK_PYTHON` note). |
| `tests/` | pytest. |

## `.github/workflows/`

`ci.yml` (lint, typecheck, test, build, python) · `codeql.yml` · `dependency-review.yml` · `release.yml` ·
`post-deploy-smoke.yml` · `wiki-sync.yml` · scheduled jobs that call the app/data service:
`evaluate-alerts`, `analyst-dispatch`, `status-check`, `stock-analysts`, `index-corpus`,
`refresh-ipos`, `refresh-funds`, `refresh-screener`, `refresh-screener-quotes`, `refresh-stock-sips`.

## Docs

| Path | What it is |
| --- | --- |
| `HANDOFF.md` | Current state, open work, run/deploy, gotchas — read first. |
| `session-log.md` | Newest ~12 sessions; older in `archive/session-log/YYYY-MM.md`. |
| `architecture.md`, `design-system.md`, `design-kit.md`, `api-surface.md`, `data-sources.md`, `mitra-harness.md`, `ROADMAP.md` | Reference docs (`mitra-harness.md` = Mitra harness architecture, tradeoffs, decisions & changelog). |
| `features/` | One page per feature (overview, diagrams, API, data model, failure modes, review log); `features/README.md` holds the template and status. |
| `decisions/` | ADRs `NNNN-slug.md` (next number: see AGENTS.md). |
| `wiki/` | Source of the published GitHub wiki. |
| `archive/` | Detailed write-ups of shipped features. |

## Feature → files

| Feature | Page | API | Logic | UI |
| --- | --- | --- | --- | --- |
| Dashboard home | `(app)/dashboard` | `markets/overview`, `news`, `screener/sip` | `lib/dashboard` (`stockSip.ts`), `lib/markets` | `components/dashboard-charts` (`HistoricalStockSipCard`), `appshell` |
| First-run onboarding | `onboarding`, `onboarding/demo` (outside `(app)/`) | `onboarding` | `lib/onboarding` (`profiles`, `gate`, `state`, `holdingInput`, `holdingsSummary`, `demoPortfolio`) | `components/onboarding` |
| Portfolio + import | `(app)/portfolio` | `holdings`, `portfolio-import/*` | `lib/holdings.ts`, `lib/holdingCommands.ts`, `lib/portfolio*` | `components/portfolio` |
| Stock page / brief | `(app)/stock/[ticker]` | `stock/[ticker]`, `stock/[ticker]/sip-history`, `insights/stock-brief` | `lib/stock` (`sip.ts`, `sipChart.ts`, `sipHistory.ts`), `lib/ai/stockBrief.ts`, `lib/chart/aiOverlay.ts`, `lib/chart/overlayRuns*.ts`, `lib/chart/timeframes.ts`, `lib/dashboard/yahooCandles.ts` | `components/stock` (`StockChartPanel`, `StockSipSimulator`), `pro-chart` |
| Screener | `(app)/screener` | `screener/*` (`screener/sip`); data service `screener/sip`, cron `refresh-screener-quotes`, `refresh-stock-sips` | `lib/screener` (`sipSchema.ts`) | `components/screener` (`ScreenerModeTabs`, `ScreenerTabsShell`, `ScreenerSipView`) |
| Mutual funds | `(app)/funds`, `(app)/funds/[code]` | `funds/*`; data service `funds`; job `refresh-funds` | `lib/funds` | `components/funds` |
| IPO tracker | `(app)/ipos` | data service `ipos` | `lib/dashboard/ipo*` | `components/ipos` |
| News + sentiment | `(app)/news` | `news`, `insights/news` | `lib/news` | `components/news` |
| Alerts + notifications | `(app)/alerts` | `alerts`, `notifications`, cron `evaluate-alerts` | `lib/alerts`, `lib/notifications`, `lib/email` | `components/alerts`, `emails/` |
| Mitra chat | `(app)/mitra` | `mitra/*`, `mitra/conversations/[id]/feedback`, `mitra/experience/*`, `ai/chat` | `lib/mitra-chat` (`commodityTools.ts`: read-only gold/silver/platinum price tool (#452); `askUser.ts`: clarifying-question tool helpers; `holdingProposal.ts`: add/update/remove-holding proposal card helpers (ADR 0080); `toolActivity.ts`: the stage Mitra is in and the "Used N tools" grouping; `followUps.ts`: the follow-up chip block at the end of a reply; `responseText.ts`: clean copy/speech/edit text helpers (#504); `languages.ts`: the reply languages, their speech/dictation codes and the prompt block (#559, ADR 0102); `a2ui/`: A2UI card builders, `portfolioSnapshot.ts`, `analystCards.ts`, `notesCard.ts` (the notes card and what its buttons mean), shared `kit.ts`; `notesList.ts` + `notesTools.ts` (`list_notes`, `get_note`) + `notesContext.ts` (the notes block read on every question, #400); `executionTools.ts` (read-only `get_conviction_board`, `get_decision_journal`, `get_cash`, `get_tax_view`, #419); `webTools.ts`: web search for the chat with a per-reply budget and an address allow-list, #401, ADR 0082; `memory/`: `rules` (what may be stored and the quote check), `store`, `tools` (`remember`, `forget`), `context`, `schema`, #402, ADR 0083), `lib/mitra-harness` (`ledger*`, `feedback*`, `playbooks/*`, `toolSurface`, `composePrompt`, `redo`, `verify`, #478, #504, ADR 0089; `experience/*`: opt-in contrastive `reflectContrastiveTurn`, safety/dedupe `rules`, `mitraExperience` + `mitraReflectionUsage` `store`, `context`, `schema`, #480, ADR 0090; `evals.test.ts` + `evals/mitra-eval/` & `evals/harness2_adapter/`, #482, ADR 0091), `lib/ai`, `lib/rag` | `components/mitra-chat` (`AskUserCard`, `A2uiView`, `chatCatalog.ts` = the A2UI catalog with a Button that works on Zod 4, `MemoryChip`, `FeedbackBar` (+ Copy/Listen/Redo actions, #504), `useSpeechSynthesis` (natural voice, browser fallback), `ModelSelectorPill`, `SlashCommandPalette`, `SkillProposalCard`, `SkillVaultDrawer`); `components/settings/MemoryPanel`, `components/settings/ExperiencePanel` |
| Analyst desk (one status rule `lib/analysts/desk.ts` + `dispatch.ts classifyEntry`, memo, `activity.ts`, ADR 0112; layout `DeskHeader` + toolbar + cards + `QuietTable`; memory `memory.ts`, search check in `engine.ts`/`researchDeps.ts`, collections `analystMemory` and `analystActivity`, ADR 0113) | `(app)/research`, `agents` | `analysts/*`, `agents/*`, crons | `lib/analysts`, `lib/agents` | `components/analysts` |
| Research brief | `(app)/research`, `(app)/notes` | `research`, `notes/*` | `lib/research` (`report/` = the chapter report, ADR 0081: statements, cash-flow, valuation, governance and risk blocks, `tasks` (prompts and reply parsers), `run` (streams chapters as they finish), `gather`, `liveDeps`; the route is `api/research/report`; `symbolAliases`, `resolveSymbol`, `outage` (503 for unreadable data), `themes`, `themeFacts`, `themeTaxonomy` + `themeSearch` + `themeSuggestions` (the Theme picker; route `api/research/themes`), `sector/` (the nine-chapter sector report: `gather`, `blocks`, `tasks`, `structure` (value chain, comparison table, callouts and checklist cards), `run`, `liveDeps`; route `api/research/sector-report`; it reuses the company report's chapter types, stream and export), `portfolio/` (the seven-chapter portfolio report: `analysis` (attribution, severity, weighted figures, risk register, volatility range), `gather`, `blocks`, `tasks`, `run`, `liveDeps`; route `api/research/portfolio-report`), `compare/` (the seven-chapter head-to-head report: `analysis` (category leaders, the shared fiscal-year trajectory and its fading projection), `gather`, `blocks`, `tasks`, `structure` (sector measures, profiles, issue cards), `run`, `liveDeps`; route `api/research/compare-report`; the combined chart is the `trajectory_chart` block: `trajectory.ts` geometry, `components/research/blocks/TrajectoryChart`, `export/printCharts`), `ratioSummary`; report blocks: `blocks`, `companyData`, `companyBlocks`, `comparisonBlocks`, `financialSeries`, `themeBlocks`, `portfolioBlocks`, `thesis`, `blocksMarkdown`, `chartMath`, `formatters`), `lib/ai/researchPrompts.ts`, `lib/notes` (`limits`, `schema`, `vault` = filters/search/preview), `lib/research/saveNote.ts`, `lib/print` (print a frame), `lib/research/report/export` (the four export formats: `printDoc` PDF document, `docx`, `markdown`, `text`) | `components/research` (`SymbolCombobox`, `ThemeCombobox`, `ReportActions`, `report/` = the streamed company report: `useCompanyReport`, `CompanyReportView`, `ChapterSection`, `ChapterJumpBar`, `ExportMenu` + `exportReport`; `blocks/` = report renderers, `FinancialChart` = sales/margin combo chart), `components/notes` (two-pane vault: a 300px list and the reader; `NoteList` with hover delete, `NoteReader` with the top toolbar, `NoteTags`, `NoteExportMenu`), `lib/notes/tags` (ticker-tag rules) and `lib/notes/exportNote` (Markdown, text and Word files of a note) |
| Mitra Advisor (local) | `(app)/advisor/*` | `advisor/*`, cron `advisor-review` | `lib/advisor` | `components/advisor` |
| Settings / tokens / AI key | `(app)/settings` | `settings/*` | `lib/settings`, `lib/tokens`, `lib/preferences`, `lib/ai/userAiConfig.ts` | `components/settings` |
| Public API + MCP | `(app)/api-docs` | `mcp`, every route | `lib/mcp`, `lib/api-docs`, `public/openapi.json` | `app/(app)/api-docs/*` |
| Auth / hosted gate | `sign-in`, `sign-up` | — | `proxy.ts`, `lib/deployment-mode.ts`, `lib/currentUserId.ts`, `lib/security` | `components/auth` |
| System status | `(app)/system`, `status` | `system/*`, `status` | `lib/system` (`health`, `eventLog`, `uptime`, `uptimeStore`) | `components/status` (`UptimeCard`) |
| Deactivate or delete account (ADR 0097) | `(app)/settings` (Data & Privacy, `AccountPanel`), the gate in `(app)/layout.tsx` (`AccountGate`) | `settings/account`, `cron/account-purge`; workflow `account-purge.yml` | `lib/account` | `components/account` |
| Clear cached data (ADR 0096) | `(app)/system` (`CacheControl`) | `system/revalidate`; workflow `clear-data-cache.yml` | `lib/cache/dataCache`; tags set in `lib/dashboard/{fundamentalsApi,iposApi,newsApi,screener,stockSip}` | none |
| Landing / legal / changelog | `page.tsx`, `changelog`, `privacy`, `terms` | `changelog` | `lib/release` (`changelogView`, `loadChangelog`) | `components/landing`, `components/changelog` |

**Inline AI key setup (#654):** `src/components/ai/InlineKeySetup.tsx` (the guide, paste box and "Save and test"; posts to the existing `/api/settings/ai/keys`, which tests the key with the provider before storing it) and `src/lib/ai/inlineKeySetup.ts` (steps, paste check). Used by `StructuredBriefCard`, `FundXRay`, `MitraBrief`, the Research page and `AiWidget` in place of the old "Open Settings" link.

**Admin users page (#652, ADR 0116):** `src/lib/admin/` (`userReport.ts` the pure report, `userPeople.ts` table filter/sort/CSV, `userFormat.ts`, `userStatsLoad.ts` the only I/O: Clerk list plus one `$group` per collection, 5-minute cache), `src/app/(app)/system/users/` (page, `Sections.tsx`, `PeopleTable.tsx`), `src/app/api/system/users/`.

**Costs, limits and kill switches (#577, ADR 0106):** `src/lib/costs/` (controls, ledger, gates, model metering, report), `src/app/(app)/system/costs/`, `src/app/api/system/costs/`, `src/app/api/settings/usage/`, `src/app/api/cost-controls/operator-ai/`.

## End-to-end tests

`e2e/` holds the Playwright specs; `playwright.config.ts` is at the root (ADR 0107).
