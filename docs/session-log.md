# Session Log

Rolling log of work sessions. Append new entries at the **bottom** (oldest first, newest last) and read the **last 3 entries** to catch up. This file holds only the newest ~12 entries so it can be read whole. When it passes 15 entries, move the oldest, unedited, into the monthly archive until 12 remain (see the context maintenance protocol in `AGENTS.md` and [ADR 0063](./decisions/0063-session-log-archive-by-month.md)). Never rewrite history, and never summarise an entry on the way.

> **Older entries are not lost.** Every entry older than the ones below is in [`docs/archive/session-log/`](./archive/session-log/README.md), one file per month, as it was written. Search it with grep instead of reading it (the README there has the commands). The Phase 0–10 build history is in the compressed [`session-log-archive.md`](./archive/session-log-archive.md) (Rollup 1 = Phases 0–7, Rollup 2 = Phase 8 + Phase 9, Rollup 3 = Phase 9 follow-ups + Phase 10). Per-feature build detail: [`/docs/archive/`](./archive/).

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

## 2026-12-11 — Funds on the conviction board (#421, ADR 0095)

**What changed:** Fund entries on the board with a NAV target (`nav_threshold` alert), add buttons on the Funds list and fund page, and the board in the data export. The recorded sale price merged earlier (PR #519).
**Decisions:** Maintainer chose funds first, then IPOs with a note and an opens alert.
**Verified:** lint, typecheck, tests, build.
**Not verified:** nothing was added (local data is the shared database); no NAV alert was fired; production (`docs/POST-PAUSE-CHECKS.md` §4an).

## 2026-12-12 — Back online: deploy, post-pause checks, Screener peers fix (#521) and on-demand cache clearing (#523, ADR 0096)

**What changed:** Vercel was unpaused. Deployed `main` to production (`185c62b`, v0.6.0, smoke 6/6) after setting `AI_PROVIDER=gemini` and `AI_API_KEY` (the maintainer added the key; `ADVISOR_MODE` left off on purpose). Ran the post-pause checks in a signed-in browser and from the CLI (funds API and compare page, an IPO brief and the `ipo-briefs` workflow: 15 generated, 0 failed, SIP and commodities APIs, the System page). While doing that found that the Screener peers table is sector-specific (TCS has seven extra IT-services KPI columns) and the parser read fixed positions, so every value landed in the wrong field: #521, fixed in PR #522 (header-based parsing that fails closed, real TCS fixture). Production Neon held 150 shifted `peer_comparisons` rows (of 1,247, 17 companies, 25 Nov to 12 Dec); with the maintainer's go-ahead they were backed up and deleted in one guarded transaction and the data service was redeployed (Cloud Run `00010-84g`, previous `00009-d6h`). The app then served old answers from its own hour-long cache, so added on-demand clearing: #523 / PR #524 (tags on all five data-service fetch sites, `POST /api/system/revalidate` for an admin or `CRON_SECRET`, a "Cached data" card on `/system`, the `clear-data-cache` workflow for agents, PAT blocklist entry). Deployed that too.
**Decisions:** [ADR 0096](./decisions/0096-on-demand-data-cache-clearing.md). Agents cannot read `CRON_SECRET`, so the supported agent path is `gh workflow run clear-data-cache -f symbol=TCS`. HANDOFF has a recipe, "Checking a data fix without waiting for the cache" (ask the data service directly, clear the company, re-check). Both issues were closed once verified; the PRs said "Part of" so they did not close early.
**Verified:** on production: smoke; funds API (`exclude_thematic` 1,811 to 1,557, `max_fall_3y`), compare and fund pages; an IPO brief in under 30 s and the `ipo-briefs` workflow; the route's auth (401 signed out and wrong bearer, 403 for a PAT-shaped bearer, 405 GET), the workflow, the System card and its event log; and the point of the feature: 10 of 51 stocks served bad peers from stale cache and one clear fixed all 10, then a final scan of 51 stocks (226 peer rows) was clean. Locally: against a counting mock data service a symbol clear re-fetched only that company. CI green on both PRs; 3,888 TS and 602 Python tests.
**Not verified:** most of `docs/POST-PAUSE-CHECKS.md` (the signed-in checks that write data or spend AI quota: Research reports, Mitra memory and web search, board and journal writes, onboarding, non-admin behaviour, the chart toolbar at desktop width); the lazy AJAX peers fragment (Screener answered 405 from a developer machine, so only the inline table is tested); a real personal access token against the new route; TCS-style data problems in the other Screener tables. Found but not fixed: the Clerk sign-in goes through a development instance (`clerk.accounts.dev`) on the hosted site, and `agents-tick` last ran before the unpause (check its next scheduled run).

**Later the same day (the signed-in post-pause checks):** ran most of the app-side checks that were blocked while Vercel was paused, in a signed-in browser at 1440 px: chart menus, the SIP simulator, the dashboard SIP card, Bullion and the metals portfolio, the cash page and saved what-ifs, booked gains and purchase lots, the conviction board and its alerts, Mitra (memory, the PAN guard, web search, what-if, gold, notes, rich replies), a full BHARTIARTL research report (under 153 s) saved to Notes, and the Analyst Desk overview card. Test data was removed afterwards (metal, cash entry, scenario, board entry, note, memory); the tax lots and booked gains were restored. All seven scheduled workflows were re-run by hand and succeed (`agents-reflect`, `agents-tick`, `analyst-dispatch`, `evaluate-alerts`, `index-corpus`, `refresh-screener-quotes`, `stock-analysts`); `check-gold-duty` opened #525 (closed). Found that every Mitra turn first tried `gemini/gemini-4-argon`, which the API reports unavailable for the maintainer's key, then failed over (a "failover" label and a warn event each turn): fixed in #526 by remembering `model_unavailable` per key for 30 minutes. Not run on purpose: onboarding and the non-admin checks (need another account), the holding-removal and sold-price checks (they would create alerts and analysts on the real account), and the data-service-only checks in section 4h (maintainer's production steps). A later pass also ran: Mitra edit and redo, '+ Board' in the Screener and on funds, the Portfolio, Compare and Theme (tiny theme) research reports (113 s, 182 s and 133 s against the 300 s limit), the Fund X-Ray write-up (about 90 s) and the 'Needs work' feedback path; the 15 test chats were deleted afterwards. Not observed: Mitra's clarifying-question card (two prompts, the model answered in text). Both noted items were then fixed and checked on production: the conviction board, tax lots, cash and metals lists now show "Saving…" until the new value is on screen (#530, PR #532; sampled at 500 ms: Saving… for about 5.5 s, new value at about 6 s), and a conviction target is listed as "Entry target at or below ₹…" under Price target (#529, PR #531).
