# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

## 2026-12-08 (phase 3) — Offline Mitra eval suite & Harness² Propose–Probe–Compose adapter (#482, ADR 0091)

**What changed:** Merged Dependabot PRs `#474`–`#477` and `#481` (`#480`) to `main` (`089e571`, CI passing on `main`), cut `feat/482-mitra-offline-evals`, and built Phase 3 of [docs/mitra-harness.md](./mitra-harness.md) ([ADR 0091](./decisions/0091-mitra-offline-eval-harness2-adapter.md)): `evals/mitra-eval/` (`28` Zod-validated deterministic golden cases, `runner.ts`, Vite SSR CLI `npm run eval:mitra:deterministic`), `src/lib/mitra-harness/evals.test.ts`, isolated Python `Propose–Probe–Compose` adapter under `evals/harness2_adapter/` (`EXPERIENCE.md`, `adapter.py` with `assert_safe_target_path`, `test_adapter.py`), `.github/workflows/mitra-harness-eval.yml`, and Next.js `16.5.0`'s managed `<!-- BEGIN:nextjs-agent-upgrade -->` block in `AGENTS.md`.
**Decisions:** ADR 0091 — kept PR evaluation deterministic without live API keys per `ADR 0018`, enforced `MUTABLE_PLAYBOOK_PREFIX` + `EXPERIENCE.md` allowlist in Python so `Harness²` proposals can never touch `H_inv`, `composePrompt.ts`, `toolSurface.ts`, `verify.ts`, or `prompts.ts`, and staged candidate probes in `tempfile.TemporaryDirectory`.
**Verified:** `npx next typegen`, `npm run lint`, `npm run typecheck`, `npm test` (403 passed / 1 skipped file [`live.test.ts`]; 3,652 passed / 15 skipped tests), `npm run eval:mitra:deterministic` (`28/28`, guardrails `PASSED`), `ruff check evals/`, `pytest -q evals/harness2_adapter/test_adapter.py` (`14 passed`), and `python -m evals.harness2_adapter.adapter --dry-run`.
**Not verified:** `npm run build` locally (left to GitHub CI), optional manual live-key sweeps (`--live` LLM evaluation), and PR workflow execution until PR `#482` opens.

## 2026-12-08 — unzipper Zip Slip override (Dependabot alert 9, #484)

**What changed:** Pinned the transitive `unzipper` copy (`exceljs@4.4.0` → `unzipper@0.10.14`) to `0.12.5` with an npm override. `exceljs` declares `^0.10.11`, which cannot land on the patched `0.12.x` line, and `4.4.0` is already the latest exceljs. `0.12.5` replaces the string-prefix Zip Slip check with `path.relative` in both `Extract` and `Open.directory` (GHSA-2756-j7rr-9464 / CVE-2026-59972). Portfolio import still uses `workbook.xlsx.load` (JSZip), not `unzipper.Extract`.
**Verified:** `npm ls unzipper` shows `0.12.5 overridden`; `npm audit` reports 0 vulnerabilities. A sibling-prefix archive (`../mm-unzip-dest-evil/escaped.txt`) and a classic `../..` entry were blocked, and `nested/ok.txt` was extracted. `unzipper` is a `serverExternalPackages` entry because 0.12's optional S3 helper statically requires `@aws-sdk/client-s3`, which Turbopack otherwise fails to bundle. `npm run lint`, `npm run typecheck`, `npm test` (402 passed / 1 skipped file; 3,649 passed / 15 skipped), and `npm run build` passed. The same exceljs streaming-reader error (`this.model` unset) reproduces on `unzipper@0.10.14`, so it is not a regression from this pin. The app does not call `WorkbookReader`.
**Not verified:** production (Vercel paused until 2026-12-12). No production deploy.

## 2026-12-08 (night) — Public branded /changelog page and GET /api/changelog (#488)

**What changed:** Built public `/changelog` (`src/app/changelog/page.tsx` + `src/components/changelog/ChangelogView.tsx`) using MarketMitra's light cream/obsidian/mint design tokens (`--color-*`, Manrope + JetBrains Mono, CSS Modules). Added pure Keep a Changelog 1.1.0 parser and filtering (`src/lib/release/changelogView.ts` + `loadChangelog.ts`) supporting `[Unreleased]`, tagged releases, `Breaking` tags, inline code/links, `[YANKED]`, trailing `#N` issue/PR reference chips, and compare/tag links; exposed `GET /api/changelog` (`?version=`, `?category=`, `?q=`) in `public/openapi.json` and `docs/api-surface.md`; traced `./CHANGELOG.md` in `next.config.ts`; updated `Footer.tsx` (`Changelog` → `/changelog`), `Navbar.tsx` / `Footer.tsx` section links to `/#...` so subpage navigation works, `src/app/sitemap.ts`, `src/emails/samples.ts`, `docs/CODEMAP.md`, `docs/architecture.md`, and `CHANGELOG.md` (adding `#488` and removing an accidental duplicate `#448` line).
**Decisions:** Kept `src/lib/release/changelogView.ts` free of Node `fs` imports (`loadChangelog.ts` holds disk reads) so the client filter UI shares the exact filtering logic without bundling `fs`. Mapped all six Keep a Changelog categories strictly onto existing `--color-*` tokens in `tokens.css` rather than inventing raw hex values.
**Verified:** `npx next typegen`, `npm run lint`, `npm run typecheck`, `npm test` (405 passed / 1 skipped [`live.test.ts`]; 3,666 passed / 15 skipped including 14 new parser/route tests and `openapi.test.ts` + `consistency.test.ts`), plus live Playwright verification on `http://localhost:3000/` → footer click → `/changelog` and `/api/changelog?version=0.6.0` across `1280×900` and `390×844` (`0` console errors, `0` horizontal overflow).
**Not verified:** local `npm run build` (`next/font/google` failed fetching Manrope/JetBrains Mono through the local proxy CA; GitHub CI runs `next build`) and hosted production (`docs/POST-PAUSE-CHECKS.md` §4x, queued for Vercel unpause).

## 2026-12-08 (night, 2) — Upgraded /status page with CSS Modules UptimeCard, 24h (30m) drill-down, security fixes, and 30-minute real probe (#490)

**What changed:** Rebuilt the KokonutUI `UptimeCard` into native CSS Modules + `tokens.css` (`src/components/status/UptimeCard.tsx` + `.module.css`, zero Tailwind, zero `shadcn`, inline SVGs instead of `lucide-react`) and upgraded `/status` (`src/app/status/`) with a UTC-pinned live telemetry hero band, component `latencyMs` chips, dual `[ Infrastructure | Scheduled jobs ]` × `[ 30d daily | 24h (30m) ]` controls (keeping 30 daily bars while exposing all 48 half-hourly probes in a non-scrolling 48-bar strip and 48-tick UTC day-drawer strip), keyboard/pointer/touch bar magnification, and WCAG AA status pills (`--color-danger-bg` / `--color-danger-text`, `--color-amber-strong` in `tokens.css`). Added pure 30-day and trailing-24h aggregation (`src/lib/system/uptime.ts` with check-weighted availability + legacy count backfill), bounded 30-day TTL MongoDB snapshots (`systemUptimeDays` storing `okCount`/`degradedCount`/`downCount` + 48 `slotRanks` in `uptimeStore.ts`), per-source projected queries (`listEventsForSourcesSince` excluding `message`/`meta`) in `eventLog.ts`, `PublicCronRun` projection on `crons[].lastRun` (`health.ts`, closing a pre-existing `#312` leak on public `/api/status`), plus `GET|POST /api/cron/status-check` (`cronAuth.ts`-guarded) and `.github/workflows/status-check.yml` (`*/30 * * * *`, 48 real probes/day). Rolled the 4 oldest `2026-11-26` entries out of `session-log.md` into `docs/archive/session-log/2026-11.md` to stay at 12 entries.
**Decisions:** Preserved `ADR 0003` (CSS Modules + design tokens, no Tailwind/shadcn). Never fabricate uptime or demo incidents: unmonitored days/30m slots render as `'none'` (`No data`) and `uptimePct: null` (`—`), recovery preserves the worst day status without synthesizing false failure updates, and public `/status` + `/api/status` expose only sanitized notes and `PublicCronRun` metadata (`#312`). Used GitHub Actions (`status-check.yml`) on half-hourly cadence because Vercel Hobby caps `vercel.json` at one daily cron, paired with daily bucket aggregation (`1 bar = 1 day · up to 48 checks`) plus a non-scrolling `24h (30m)` strip so 30 bars never fill up or scroll horizontally.
**Verified:** `npx next typegen`, `npm run lint`, `npm run typecheck`, `npm test` (408 passed / 1 skipped [`live.test.ts`]; 3,687 passed / 15 skipped), code review completed and all findings addressed, plus live Playwright checks on `http://localhost:3000/status` at `1280×900` and `390×844` (`0` console errors, `0px` horizontal overflow across `30d daily` & `24h (30m)`).
**Not verified:** local `npm run build` (`next/font/google` proxy error; CI validates `next build`) and hosted Vercel production (`docs/POST-PAUSE-CHECKS.md` §4y; `status-check.yml` will also wait until Vercel unpauses on 2026-12-12).

## 2026-12-09 — Multi-key BYOK vault, Auto router, `SKILL.md` engine & `/` palette (#492–#496, ADR 0092)

**What changed:** Shipped epic `#492` across 4 sequential PRs under the `Mitra Multi-Key, Auto Router & Skills` milestone: (1) `#493` / PR `#497` added `userAiKeys` AES-256-GCM vault (`src/lib/ai/keyVault*`, reusing `SETTINGS_ENC_KEY`) with atomic legacy migration from `userSettings`, `<ProviderLogo />` SVGs for all 11 providers, `/api/settings/ai/keys*` routes, and `AiKeyVaultCard`; (2) `#494` / PR `#498` added `modelRouter*` intent routing, `GET /api/mitra/models`, `createFailoverUIMessageStream` (`429` cooldown + `401` failover across both `/api/mitra/.../messages` and `/api/ai/chat`), `ModelSelectorPill` (`Auto` default), and `Routed to <Model> · <Intent>` assistant header badges; (3) `#495` / PR `#499` added `agentskills.io` `SKILL.md` parser/safety validator, 10 built-in financial skills under `skills/*/SKILL.md` (traced in `next.config.ts`), MongoDB `agentSkills` with 15-version rollback, progressive prompt disclosure + `load_skill`/`list_skills` + confirmation-staged `create_skill`/`update_skill` (`SkillProposalCard`), and `/api/mitra/skills*`; (4) `#496` / PR `#500` added keyboard-navigable `SlashCommandPalette`, customizable top-4 pinned empty-chat command chips, and `SkillVaultDrawer` (`Skills` header button / `/skills`) with edit, toggle, pin, `.md` import/export, and version rollback.
**Decisions:** ADR 0092 — reused `SETTINGS_ENC_KEY`, all 11 `AI_PROVIDER_IDS`, and existing keyless `web_search`/`fetch_page` tools; required `[ Save Skill ]` confirmation cards for LLM-authored skills (mirroring ADR 0080) ahead of trailing `H_inv` guardrails.
**Verified:** `npx next typegen`, `npm run lint`, `npm run typecheck`, `npm test` (415 passed / 1 skipped [`live.test.ts`]; 3,738 passed / 15 skipped), all 4 PRs green on GitHub CI (including `next build`, `CodeQL`, `Mitra Harness Evals`, `CI/python`), plus live Playwright checks on `/settings?tab=ai` and `/mitra` across `1280×900` & `390×844` (`0` console errors, `0px` horizontal overflow).
**Not verified:** live LLM `429` key rotation end-to-end, live LLM `SkillProposalCard` authoring round-trip, and hosted Vercel production (`docs/POST-PAUSE-CHECKS.md` §4z).

## 2026-12-09 (later) — Onboarding Step 3 multi-key vault & Logo.dev provider logos (#502)

**What changed:** Added `src/lib/ai/providerLogos.ts` (+ `providerLogos.test.ts`) mapping all 11 `AI_PROVIDER_IDS` to canonical domains and building `https://img.logo.dev/{domain}?token=...&format=png&retina=true&fallback=404` URLs from `NEXT_PUBLIC_LOGO_DEV_KEY` / `NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY` (rejecting empty tokens and `sk_` secret keys), updated `<ProviderLogo />` to load Logo.dev PNGs with `onError` inline-SVG fallback, added `https://img.logo.dev` to `next.config.ts` CSP `img-src`, and added an empty `NEXT_PUBLIC_LOGO_DEV_KEY=` placeholder to `.env.local.example`. Extracted shared `formatKeyStatus` in `src/lib/ai/keyVaultLogic.ts` for both `AiKeyVaultCard` and Onboarding `AiStep`. Upgraded `src/app/onboarding/page.tsx`, `POST /api/onboarding` (+ `route.test.ts`), `OnboardingWizard.tsx`, and `AiStep.tsx` to read `listUserAiKeys(userId)` instead of legacy `getAiSettingsView`, show saved vault keys with `<ProviderLogo />` / status / `Test` / `Remove`, and provide a visual 11-provider pill grid with optional key labels and `ModelPicker` saving into `/api/settings/ai/keys`.
**Decisions:** Used Logo.dev CDN publishable tokens client-side with `fallback=404` and per-URL `onError` SVG fallback so unconfigured self-hosted installs, tests, and offline sessions continue rendering inline vector logos cleanly without broken image icons; guarded against `sk_` secret keys ever being placed in `<img src>`.
**Verified:** `npx next typegen`, `npm run lint`, `npm run typecheck`, `npm test` (`416 passed | 1 skipped (417)` files, `3,743 passed | 15 skipped (3,758)` tests), plus live Playwright verification on `/settings?tab=ai` (`1280×900`) and `/onboarding` Step 3 (`1280×900` & `390×844`): all 11 Logo.dev provider images loaded (`naturalWidth: 48`), `0` console errors, `0px` horizontal overflow.
**Not verified:** live key save/test/delete clicks in Step 3 against MongoDB (kept local credentials untouched) and hosted Vercel production (`docs/POST-PAUSE-CHECKS.md` §4z).

## 2026-12-10 — Chart toolbar menus open downward (#505)

**What changed:** Stopped `useMenuPlacement` from flipping chart toolbar menus above their buttons. `Indicators`, `Setups`, `Candles`, the timeframe picker, and `Saved` now open downward, left-aligned, 6px under the button. `Indicators` and `Setups` scroll inside a 280px panel. The toolbar is stacked above the chart and the OHLC legend and under the app header. Horizontal clamping from #262 is unchanged.
**Decisions:** Kept CSS Modules and the existing surface, border, and shadow tokens. Did not add an ADR; this narrows the #262 collision behaviour rather than a new placement system. A menu that is taller than the viewport under the button is shortened and scrolls, and is never moved upward.
**Verified:** `npm run lint`, `npm run typecheck`, and `npm test` (420 passed / 1 skipped file; 3,765 passed / 15 skipped, including `menuPlacement.test.ts`). In the browser on `http://localhost:3000/stock/TCS` at 1280×900 with the page at the top: all five menus opened downward, did not cover the company heading, and sat inside the chart card. `Indicators` and `Setups` were 280px (`scrollHeight` 933 for Indicators). Toolbar `z-index` 30, menu 40, OHLC legend 10.
**Not verified:** `npm run build` (left to CI; `next dev` is already on port 3000) and hosted production (`docs/POST-PAUSE-CHECKS.md` §4aa). At 390×844 the stock page uses the compact candle view, so these toolbar menus are not on screen (`scrollWidth` matched the viewport).

## 2026-12-10 — Mitra chat edit, copy, redo, and listen (#504)

**What changed:** `/mitra` gained four message actions. Edit on the last user message keeps its attachments, truncates later turns in MongoDB, and streams a new reply (`mode: 'edit'`). Copy writes the visible reply without `<follow_ups>`. Redo truncates the latest assistant reply, raises sampling temperature to `0.7`, fences the rejected text as untrusted, records a thumbs-down only when none exists, logs `retried: true`, and runs contrastive reflection when adaptive learning is on (`mode: 'redo'`). Listen speaks a markdown-stripped reply through `speechSynthesis` and stops on toggle, send, conversation change, or unmount.
**Decisions:** Redo does not overwrite an explicit thumbs-up or thumbs-down. The rejected reply is sanitised with `untrusted()` before it enters the prompt. No new ADR; this extends the existing harness feedback and contrastive loop (ADR 0089, 0090).
**Verified:** `npm run lint`, `npm run typecheck`, `npm test` (419 passed / 1 skipped file [`live.test.ts`]; 3,759 passed / 15 skipped), `npm run build`, and headless Chrome on an existing local thread at 1280×900 and 390×844: Edit opened the saved prompt and Cancel closed it, Copy / Listen / Redo were in the action bar, and horizontal overflow was 0px.
**Not verified:** a live Redo model call (the maintainer's Gemini daily quota was already used, and Redo rewrites the stored reply), clipboard confirmation inside headless Chrome, actual spoken audio, and hosted production (`docs/POST-PAUSE-CHECKS.md` §4ab).

## 2026-12-11 — Open-issue pass: portfolio chart gaps (#441), gold duty check (#458), PR #440

**What changed:** The portfolio value chart now plots only days on which every holding has a close, and says which holding is missing or shortens the range (`src/lib/dashboard/portfolioSeries.ts`; PR #508, merged). Recorded the December gold duty check (PR #509). Merged `main` into the removal-reason branch (PR #440).
**Decisions:** A holding with no prices is left out and named rather than blanking the chart. #440 and #509 were merged on the maintainer's go-ahead; the duty still rests on secondary reports.
**Verified:** lint, typecheck, 3,776 tests, build and CI on all three branches.
**Not verified:** the gap note in a browser with real missing data; production (`docs/POST-PAUSE-CHECKS.md` §4ac); the duty on an official source (CBIC and PIB could not be fetched).
**Local gotcha:** many files in `node_modules` are iCloud "dataless" (Desktop sync), so `cp -c -R node_modules` hung; `npm ci` in the build copy worked.

## 2026-12-11 — #421 slices and the conviction alert fix (#512)

**What changed:** "Add to board" on the stock page (PR #510). Booked capital gains saved per financial year, `PUT /api/tax` (PR #511). Editing a conviction entry no longer re-arms a fired alert unless the target moves (#512). Corrected the ADR numbers quoted in `AGENTS.md`.
**Decisions:** The board is read before "Add to board" writes. A passed booked figure, zero included, overrides the saved one.
**Verified:** lint, typecheck, tests, build and CI; both new buttons seen on the dev server.
**Not verified:** neither button was pressed (local data is the shared database); production (`docs/POST-PAUSE-CHECKS.md` §4ae–§4ag).

## 2026-12-11 — P/E level alerts (#421, ADR 0093)

**What changed:** New `valuation_pe` alert type (Alerts page, stock pages) and a P/E level on conviction board entries. "+ Board" in Screener results merged earlier (PR #514).
**Decisions:** P/E comes from the company ratios the stock page shows; missing or negative is skipped. Not offered to Mitra's alert tools.
**Verified:** lint, typecheck, tests, build; the alert form seen on the dev server.
**Not verified:** no alert was created or fired (local data is the shared database); the board row and editor were not seen with data; production (`docs/POST-PAUSE-CHECKS.md` §4ai). Tax constants remain unconfirmed on an official source.

## 2026-12-11 — Saved what-if scenarios (#421)

**What changed:** The what-if sandbox on `/portfolio/cash` can save, load and delete named scenarios (`/api/what-if/scenarios`, collection `whatIfScenarios`), included in the data export. P/E alerts merged earlier (PR #515).
**Decisions:** Only the typed legs are stored, only on Save; results are recomputed. This amends ADR 0084's "nothing is saved".
**Verified:** lint, typecheck, tests, build; the sandbox seen on the dev server.
**Not verified:** nothing was saved or loaded (local data is the shared database); production (`docs/POST-PAUSE-CHECKS.md` §4aj). #413 also asked for a simulate API endpoint, which does not exist.

## 2026-12-11 — What-if API and Mitra tool (#413)

**What changed:** `POST /api/what-if/simulate` and the read-only `run_what_if` Mitra tool, both over the existing pure simulation. Saved scenarios merged earlier (PR #516).
**Decisions:** Mitra runs only the changes the user describes and does not suggest one.
**Verified:** lint, typecheck, tests, build.
**Not verified:** no live Mitra call; production (`docs/POST-PAUSE-CHECKS.md` §4ak).

## 2026-12-11 — Purchase lots for tax (#414)

**What changed:** Optional lots per holding (`holdingLots`, `PUT /api/holdings/{id}/lots`), one Tax page row per lot, a lot editor, and Mitra's tax view per lot. The what-if API and tool merged earlier (PR #517).
**Decisions:** Maintainer chose optional lots (holdings unchanged, fallback to one lot when they stop matching) and flag-and-exclude for lots bought before 1 February 2018. Oldest shares are assumed sold first, so a loss behind them is not offered for harvesting.
**Verified:** lint, typecheck, tests, build; the editor opened on the dev server.
**Not verified:** nothing was saved (local data is the shared database); production (`docs/POST-PAUSE-CHECKS.md` §4al). The FIFO and 2018 rules rest on secondary sources.

## 2026-12-11 — Recorded sale price (#421)

**What changed:** Removing or reducing a holding can record the price sold at (API, remove dialog, edit row); the journal and Mitra measure the sale from it. Purchase lots merged earlier (PR #518).
**Decisions:** Optional. A `DELETE` with a bad body is now refused instead of silently ignored. The price does not change the booked gains on the Tax page.
**Verified:** lint, typecheck, tests, build.
**Not verified:** no holding was changed (local data is the shared database); production (`docs/POST-PAUSE-CHECKS.md` §4am).
