# ADR 0113: Analyst memory, activity log and web-search grounding

- **Status:** Accepted (#612)
- **Date:** 2026-12-21
- **Related:** [ADR 0058](./0058-analyst-desk.md) · [ADR 0082](./0082-mitra-web-search.md) · [ADR 0083](./0083-mitra-memory.md) · [ADR 0111](./0111-web-access-provider-chain.md) · [ADR 0112](./0112-analyst-desk-one-status-rule.md)

## Context

Analysts and the CIO answered "not in our data" for anything newer than the dossier, although Mitra chat reads the web. An analyst kept nothing between checks except a dossier and a journal, so nothing showed what it had checked or what it had learned. ("Harness²" in this repository is Mitra's offline eval tooling, ADRs 0089 to 0091, not a per-stock memory.)

## Decision

1. **Chat grounding.** The analyst and CIO chat get `web_search` and `fetch_page` from `buildChatWebTools`, so they use the ADR 0111 chain, the per-user daily share, the address allow-list and the BSE/NSE exclusion. The existing Settings > Web search switch controls it (no second switch). With it on, `DESK_WEB_PROMPT` replaces "only the context" for fresh public facts (search before saying unknown, cite source and date, one company per query, never the user's holdings or amounts). With it off the old wording stays. Budget is 4 searches, 3 pages, 10 steps per reply.
2. **Heartbeat.** Detection stays free and deterministic. Only a detected event that is news, a filing or results (or a price, volume or range event rated medium or high), under the daily cap, with a key and the Web search switch on, triggers one search-grounded call (`research` dep, up to 3 searches and 2 pages). It uses our own tools with `preferKeyless`, not the provider's built-in search: the built-in one skips the chain and the BSE/NSE rule and bills the user's key per search. If the search fails or is off, the check falls back to the old plain journal call; the event is always recorded. A quiet day is one `no_change` activity record and no AI or search call. A sweep stops starting checks after 200 s (`SWEEP_CHECK_DEADLINE_MS`) so the 300 s route limit holds.
3. **Memory** (`analystMemory`, one document per user and symbol): facts with source and date, open questions, and was/now changes. It is written only by the heartbeat, never from chat, and only through `applyFindings`: a fact or change must cite an address that really came back from a search or page read in that run (`collectingWebDeps` also refuses to open any other address); every string is clipped and stripped of markup and role prefixes; the prompt shows memory wrapped as untrusted data. This is stricter than Mitra memory (ADR 0083) because the text comes from the web, not from the user. A fact the user edits becomes theirs and is never overwritten; the user can add, edit, remove and dismiss through `PATCH /api/analysts/{symbol}`.
4. **Activity** (`analystActivity`, 30-day TTL): `web_search`, `filing_check`, `memory_updated`, `no_change`, each with a one-line summary and calls used. The desk's activity list reads it.
5. Journal entries gain an optional `sourceUrl`; the memo shows the source and the was/now line of the same check.
6. Both new collections are in the erasure registry and are removed with the analyst.

## Privacy

A search query leaves the app. Queries name a public company and an event only (the prompts forbid holdings, amounts and weights). The CIO can still run one query per holding in a long answer, which together hint at what the user holds; Mitra chat has the same property. TinyFish may use inputs and outputs to improve its own models (see `data-sources.md`). The switch turns all of it off.

## Alternatives considered

- *Provider-native search for checks:* simpler, but bypasses the chain, the host rule and the per-user share, and bills per search.
- *A chat tool that writes memory:* rejected; a page could steer what the analyst "remembers".
- *Searching on every check:* rejected; a quiet day must stay free.

## Consequences

Checks that find an event now cost one call plus searches instead of one call, still under the same daily cap. The chat does not count against the analyst cap (it never did); search in chat counts toward the provider chain's per-user share. Not verified live at merge time: a real heartbeat search on production data.
