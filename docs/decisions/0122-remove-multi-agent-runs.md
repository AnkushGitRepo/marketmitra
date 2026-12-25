# 0122 — Remove the multi-agent run system

**Status:** accepted and built (2026-12-25, issue #777). Supersedes ADR 0021.

## Context
The Phase 11 pipeline (`/api/agents/*`, ADR 0021) has had no button in the app since #611 made `/agents` the Analyst Desk only. It
duplicated the desk, and two scheduled workflows kept calling it. The maintainer approved removing it.

## Decision
- Remove the `/api/agents/*` routes, the `agents-reflect` cron route, `src/lib/agents`, the `agents-tick` and `agents-reflect`
  workflows, their OpenAPI and API reference entries, and the "Agent reflection" row on the status page.
- Keep what other features use, moved out of the folder: `internalOrigin` to `lib/security`, `tradeActionCheck` to `lib/ai`.
- Keep the Analyst Desk (`lib/analysts`, `/agents`), the floating AI widget and Mitra's skills (`agentSkills`).
- Keep `agentRuns` in the account erasure list. No data is migrated or deleted: stored runs stay until their owner deletes the
  account. The export never included them.

## Consequences
- **Breaking** for API clients: the removed endpoints answer 404. Stored runs can no longer be read through the API, and the
  120-day pruning of old runs stops.
- A maintainer can drop the `agentRuns` collection by hand; keep the erasure entry while it may still hold data.
- Optional repository variables `AGENTS_TICK_URL` and `AGENTS_REFLECT_URL` are no longer read.
- Anything outside the repository that calls these routes on a schedule should be removed.
