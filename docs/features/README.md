# Feature documentation and review programme

> **Purpose.** One professional page per feature, with architecture diagrams, plus a recorded
> five-agent review and the decisions taken on it. Tracked by milestone
> [Feature docs and review](https://github.com/AnkushGitRepo/marketmitra/milestone/27); first issue
> [#656](https://github.com/AnkushGitRepo/marketmitra/issues/656).
> Pages here describe **what the code does today**. Why a thing was decided stays in
> [`../decisions/`](../decisions/); how a shipped feature was built stays in
> [`../archive/`](../archive/). Pages link to both and never copy them.

## The loop (one feature at a time)

1. **Issue and branch.** One issue per feature (`documentation` + `area: …`, milestone above),
   branch `docs/<issue#>-<slug>`.
2. **Write the page** from the code, using the template below.
3. **Review in parallel**, six read-only reviewers, each given the feature's file list:

   | Reviewer | Looks for |
   | --- | --- |
   | Code review | correctness, races, swallowed errors, validation, standards, test gaps |
   | Security | authz and IDOR, SSRF, secrets, injection, rate limits, cron and webhook auth |
   | Design | [`design-kit.md`](../design-kit.md) conformance, states, accessibility, copy |
   | Senior developer | module boundaries, idempotency, scalability, schema and index design, debt |
   | Optimizer | queries and indexes, fan-out, caching, bundle weight, render cost |
   | First-time user | unclear next step, jargon, dead ends, text read as advice (its findings are guesses, not research) |

4. **Decide.** The project manager and senior developer (the maintainer with the lead agent)
   check every finding against the code and sort it: **Fix now** (small, verified, in this PR),
   **New issue** (real but larger), or **Reject** (with the reason). Reviewers produce false
   positives, so nothing is accepted unverified.
5. **Change and record.** Apply the *Fix now* items with tests, put the decision table in the
   page's *Review log*, open follow-up issues, and update the status table below.
6. **Production checks.** List what to confirm after the maintainer deploys (in the page's *Review log*
   and the PR). The agent never deploys and never runs production migrations.

## Page template

Every page uses these headings in this order, so a reader always knows where to look:

1. Summary and status table
2. Goals and non-goals, starting with who it is for and why (seen, maintainer's view or guess; [ADR 0125](../decisions/0125-start-from-the-user.md))
3. User flows
4. Architecture (component flowchart, main-request sequence diagram, state diagram if there is a lifecycle)
5. Domain rules (types, triggers, calculations)
6. API reference (checked against `public/openapi.json`)
7. Data model
8. External dependencies and channels
9. Configuration (variable names only)
10. Hosted vs self-host behaviour
11. Security and privacy
12. Failure modes and degradation (and open questions)
13. Testing
14. Related ADRs and archive
15. Review log (findings, decision table, follow-up issues)

Diagrams are Mermaid, as in [`../mitra-harness.md`](../mitra-harness.md) and
[`../wiki/Architecture.md`](../wiki/Architecture.md), so GitHub renders them.

**Mermaid rule:** in a `sequenceDiagram`, never put a `;` or an `<angle>` placeholder in a message or note (the parser ends the statement or strips the tag); use a comma and round brackets. `src/lib/docs/featurePages.test.ts` enforces it.

## Status

| # | Feature (from [`CODEMAP`](../CODEMAP.md)) | Page | Issue | Reviewed |
| --- | --- | --- | --- | --- |
| 1 | Alerts + notifications | [alerts-and-notifications.md](./alerts-and-notifications.md) | [#656](https://github.com/AnkushGitRepo/marketmitra/issues/656) | 2026-12-24 (merged; follow-ups #657 to #662) |
| 2 | Auth and hosted gate | [auth-and-hosted-gate.md](./auth-and-hosted-gate.md) | [#664](https://github.com/AnkushGitRepo/marketmitra/issues/664) | 2026-12-24 (merged; follow-ups #665 to #672) |
| 3 | Portfolio and import | [portfolio-and-import.md](./portfolio-and-import.md) | [#676](https://github.com/AnkushGitRepo/marketmitra/issues/676) | 2026-12-24 (merged; follow-ups #677 to #681) |
| 4 | Screener | [screener.md](./screener.md) | [#683](https://github.com/AnkushGitRepo/marketmitra/issues/683) | 2026-12-24 (merged; follow-ups #684 to #687) |
| 5 | Mutual funds | [mutual-funds.md](./mutual-funds.md) | [#689](https://github.com/AnkushGitRepo/marketmitra/issues/689) | 2026-12-24 (merged; follow-ups #690 to #693) |
| 6 | IPO tracker | [ipo-tracker.md](./ipo-tracker.md) | [#695](https://github.com/AnkushGitRepo/marketmitra/issues/695) | 2026-12-24 (merged; follow-ups #696 to #699) |
| 7 | News and sentiment | [news-and-sentiment.md](./news-and-sentiment.md) | [#701](https://github.com/AnkushGitRepo/marketmitra/issues/701) | 2026-12-24 (merged; follow-ups #702 to #705) |
| 8 | Stock page and brief | [stock-page-and-brief.md](./stock-page-and-brief.md) | [#707](https://github.com/AnkushGitRepo/marketmitra/issues/707) | 2026-12-24 (merged; follow-ups #708 to #712) |
| 9 | Dashboard home | [dashboard-home.md](./dashboard-home.md) | [#714](https://github.com/AnkushGitRepo/marketmitra/issues/714) | 2026-12-25 (merged; follow-ups #715 to #718) |
| 10 | Settings, tokens and AI key | [settings-tokens-and-ai-key.md](./settings-tokens-and-ai-key.md) | [#720](https://github.com/AnkushGitRepo/marketmitra/issues/720) | 2026-12-25 (merged; follow-ups #721 to #723) |
| 11 | Public API and MCP | [public-api-and-mcp.md](./public-api-and-mcp.md) | [#725](https://github.com/AnkushGitRepo/marketmitra/issues/725) | 2026-12-25 (merged; follow-ups #726 to #728) |
| 12 | System status | [system-status.md](./system-status.md) | [#730](https://github.com/AnkushGitRepo/marketmitra/issues/730) | 2026-12-25 (merged; follow-ups #733 to #735) |
| 13 | Account lifecycle | [account-lifecycle.md](./account-lifecycle.md) | [#737](https://github.com/AnkushGitRepo/marketmitra/issues/737) | 2026-12-25 (merged; follow-ups #738 to #740) |
| 14 | Research | [research.md](./research.md) | [#742](https://github.com/AnkushGitRepo/marketmitra/issues/742) | 2026-12-25 (merged; follow-ups #743 to #745) |
| 15 | Analyst desk | [analyst-desk.md](./analyst-desk.md) | [#747](https://github.com/AnkushGitRepo/marketmitra/issues/747) | 2026-12-25 (merged; follow-ups #748 to #750) |
| 16 | Mitra chat (three pages) | [mitra-chat.md](./mitra-chat.md), [tools](./mitra-chat-tools.md), [memory and harness](./mitra-chat-memory-and-harness.md) | [#752](https://github.com/AnkushGitRepo/marketmitra/issues/752) | 2026-12-25 (merged; follow-ups #753 to #755) |
| 17 | Mitra Advisor | [mitra-advisor.md](./mitra-advisor.md) | [#757](https://github.com/AnkushGitRepo/marketmitra/issues/757) | 2026-12-25 (in PR; follow-ups #758 to #760) |

Planned order: all 17 features are done. Next: work through the follow-up issues the reviews filed, security first.
