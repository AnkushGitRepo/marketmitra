# Analyst Desk redesign (December 2026)

Issues #611, #612, #614, #617, #619; PRs #613, #615, #616, #618, #621; ADRs 0112 and 0113. The summary is in `architecture.md`.

## Layout (`src/components/analysts/`)

- `DeskHeader` is the one header: date, counts, Discuss with the CIO, Open full memo, a settings popover (automatic analysts, daily call limit, test email), notices that show only when they apply, and the memo under it.
- The memo (`MorningBrief embedded`, `BriefSections compact`) is a two-line summary and one row per item. The drawer's full memo (`BriefSections`) expands each item: event, the analyst's reading, weight, cost and gain, what to check next, source link, quiet holdings.
- Toolbar: filters, Watch stock (`SymbolCombobox`, deploys on pick), Activity drawer (`ActivityList`).
- Roster: `AnalystCard` for attention, catalyst, problem, waiting and paused; `QuietTable` for quiet. The grid is 1, 2 or 3 columns and an odd last card takes the rest of the row.

## Status rule

`classifyEntry` (`dispatch.ts`) is the only entry classifier; `deskTone` (`desk.ts`) applies the same 24-hour window. Counts, filters, the memo and the email all read it. A breached thesis criterion adds a badge and sorts an attention card first but does not change the counts.

## Search, memory and activity (ADR 0113)

- Chat: `buildChatWebTools` plus `DESK_WEB_PROMPT`, behind the Web search setting; at most 4 searches and 3 page reads per turn.
- Daily check (`engine.ts` heartbeat): search only for news, filing, earnings or an alert of medium or higher, under the daily cap; one record per check (`analystActivity`, 30-day TTL). A quiet day writes one "nothing material" record and makes no AI or search call. If research fails it falls back to the plain journal call.
- Memory (`analystMemory`, `memory.ts`): written only by the check; a fact or change is kept only if it cites a page that run's searches returned (`collectingWebDeps`). User edits mark a fact as the user's, and the check does not overwrite it.
- The sweep stops starting new checks after 200 s (`SWEEP_CHECK_DEADLINE_MS`) because a search-grounded check is longer than a plain one.

## Brief email

`emails/templates/morning-brief.html` is built from the alert template's shell. `dispatchToEmailData` (`lib/analysts/briefEmail.ts`) rides on the notification as `meta.morningBrief`; `renderDesignedAlert` renders it and returns null on data that does not parse, so the plain email is still sent. The ticker is stripped from headlines (`withoutSymbol`).

## Gotchas and abandoned ideas

- "Harness²" in this repo is the offline prompt-eval tooling (ADRs 0089 to 0091), not a per-stock memory; memory was built as its own store.
- The brief is built from journals at no AI cost on purpose. A deeper narrative means a better journal entry (the search-grounded check), not a new model call per brief. A sector-index comparison needs a per-sector index mapping and is not built.
- Brave Search is not in this stack; web access is the ADR 0111 provider chain.
- `/api/agents/run` (multi-agent deep dive) remains, with no page button since #611.
- Force-push is denied, so a rebased branch is published as a merge; a PR whose base branch is deleted closes itself.
