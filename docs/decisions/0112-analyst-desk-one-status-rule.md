# ADR 0112: One status rule for the Analyst Desk and the morning brief

- **Status:** Accepted (#611)
- **Date:** 2026-12-21
- **Related:** [ADR 0058](./0058-analyst-desk.md) · [ADR 0091](./0091-mitra-offline-eval-harness2-adapter.md)

## Context

The maintainer's screenshots showed `Needs attention 0` on the desk's filter bar while the morning brief said `2 items need a look`. Two rules existed. The desk looked only at each analyst's latest journal entry in the last 48 hours and counted a medium or high alert, and any analyst in error. The brief (`lib/analysts/dispatch.ts`) classified every entry of the last 24 hours (thesis breaches, negative readings, "Routine ..." titles, price and volume logs). Failures also counted as "attention" on the desk and never in the brief.

## Decision

1. `classifyEntry` in `dispatch.ts` is the only rule for what a journal entry means (attention, catalyst or routine). The desk uses it with the brief's 24-hour window, over every entry in the window (`RosterAnalyst.recent`, loaded by `loadDeskData` from the same `recentEntries` query).
2. `deskTone` gives every analyst exactly one tone: `attention`, `problem` (stalled or error, never news), `catalyst`, `quiet`, `waiting` or `paused`. The header sentence, the filter counts, the roster order and the pills all read it, so they add up. The brief's holding count and the desk's attention count are tested against the same fixture.
3. The brief title counts holdings, not items, to match the desk.
4. The memo stays deterministic and free: each item now carries the entry's time, the analyst's own reading, the holding's weight and a neutral "to check next" line chosen by the kind of event (`openQuestion`). Items saved before this change open as before (the new fields are optional).
5. The activity stream is built from journal entries and last-check times only (`lib/analysts/activity.ts`). A check with nothing to log says so.
6. The "Deep dive on any stock" section is removed from `/agents` at the maintainer's request. The multi-agent analysis API (`/api/agents/run`) is unchanged and stays in `openapi.json`; the page no longer calls it.

## Not decided here

Per-analyst memory, an activity log of searches and web-search grounding are tracked in #612. "Harness²" in this repository is Mitra's offline prompt-evaluation tooling (ADRs 0089 to 0091), not a per-stock memory, so analyst memory is new work.

## Consequences

- A thesis breach or an old entry still inside 24 hours now counts on the desk the same as in the brief; an alert older than 24 hours no longer holds a card in "Needs attention" for 48 hours.
- Multi-agent deep dives have no button in the app until they get a home (for example on a stock page). Flagged in the PR.
