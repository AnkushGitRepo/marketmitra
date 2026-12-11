# 0089 — Mitra harness foundation: ledger, feedback, modular playbooks, and post-turn verification

Status: accepted (2026-12-08, issue #478).

## Context

Mitra chat had two narrow persistence mechanisms — user-stated facts in `mitraMemories` ([ADR 0083](./0083-mitra-memory.md)) and hindsight price-move essays for the `/agents` panel ([ADR 0021](./0021-phase-11-multi-agent-analysis.md)) — while the interactive chat harness itself remained static:

1. **No turn trajectory ledger:** Tool calls older than two turns were stripped from prompt preparation (`src/lib/mitra-chat/prepareMessages.ts`), leaving zero record of tool failure rates, `MAX_TOOL_STEPS = 9` cutoffs, stream aborts, or provider/model latency.
2. **No user feedback signals:** `MessageView` had no rating or issue-tag controls, and retries (`isRetryOfLast`) were not recorded as contrastive failure signals.
3. **Monolithic prompt & tool surface:** `MITRA_WORKSPACE_SYSTEM` and `CHAT_SYSTEM_AGENTIC` combined non-negotiable compliance rules (`GUARDRAIL`) with task-specific instructions (`SCREENER_PLAYBOOK`, notes, web search, attachments), while write/attachment/advisor tool gating was duplicated inline across `src/app/api/mitra/conversations/[id]/messages/route.ts` and `src/app/api/ai/chat/route.ts`.
4. **No post-turn verification on chat:** Multi-agent synthesis (`src/lib/agents/orchestrator.ts`) checked `scanForTradeActions`, whereas Mitra chat streamed straight to persistence without auditing trade-action language, disclaimers, or web-search citations.

Google Research's `harness2` (`arXiv:2610.14224`) demonstrates recursive harness improvement (`Propose–Probe–Compose` + an experience library), but running multi-rollout speculative probing inside live chat violates MarketMitra's BYO-key economics ([ADR 0018](./0018-per-user-ai-key.md)), Vercel serverless timeouts (`maxDuration = 120`s), and SEBI guardrail invariants ([ADR 0054](./0054-unrestricted-mitra-local-only.md), [ADR 0070](./0070-admin-users-get-unrestricted-and-advisor-on-hosted.md)).

## Decisions

1. **Two-Loop Hybrid Architecture (`docs/mitra-harness.md`), built foundations-first:**
   - Establish observability, modular harness boundaries, and deterministic verification first (`#478`), before introducing any automated prompt/experience mutation or offline `Harness²` sweeps.
2. **Immutable Core (`H_inv`) vs. Modular Playbooks (`H0`):**
   - `GUARDRAIL`, `UNRESTRICTED_RULES`, `selectPromptMode`, `WRITE_TOOLS` attachment gating, `quoteIsFromUser`, and `checkMitraBounds` remain code-enforced invariants (`H_inv`) that self-improvement can never edit.
   - Task-specific guidance moves into versioned modules under `src/lib/mitra-harness/playbooks/` selected deterministically via `selectPlaybooks()` and assembled by `composeMitraPrompt()`, preserving backwards-compatible exports in `src/lib/ai/prompts.ts`.
3. **Declarative Tool Surface Registry (`src/lib/mitra-harness/toolSurface.ts`):**
   - Both `/api/mitra/conversations/[id]/messages` and `/api/ai/chat` resolve active tools through `resolveToolSurface()`, recording which tool groups were enabled or withheld (attachment isolation, advisor-only mode, user preferences) in one shared, testable module.
4. **PII-Free Trajectory Ledger (`mitraTurnLedger`, 90-day TTL):**
   - Record structural turn telemetry (`stepsCount`, `maxStepsReached`, per-tool `{ name, ok, failed, count }`, `latencyMs`, `finishReason`, `retried`, `aborted`, `matchedPlaybooks`, `verification`) without ever storing user messages, assistant prose, portfolio figures, or tool arguments/results.
5. **Explicit User Feedback (`POST /api/mitra/conversations/{id}/feedback`, `mitraFeedback`):**
   - Persist per-message `up`/`down` ratings and structured tags (`wrong_data`, `missed_notes`, `tool_error`, `too_verbose`, `off_topic`, `helpful`) linked by stable `generateId()` message IDs on `/mitra`.
   - Documented in `public/openapi.json` and excluded from `call_platform_api` via the existing `/api/mitra/` deny-list (`src/lib/ai/platformApi.ts`).
6. **Deterministic, Zero-Cost Post-Turn Verification (`verifyMitraTurn`):**
   - Runs synchronously in `onEnd`/`onFinish` across all 11 AI providers using zero extra LLM tokens: checks `scanForTradeActions` (`guarded` mode), required closing disclaimer, web-search `Sources:` attribution when web tools ran, unclosed `<follow_ups>` tags, tool-error counts, and step-budget exhaustion.
   - Records findings on `mitraTurnLedger`, logs guarded trade-action flags safely to `systemEvents` (`mitra:verify`), and surfaces a subtle UI caution only when tool failures or step-budget cutoffs occur.

## Consequences

- Every Mitra chat turn across both the workspace and floating drawer now produces measurable reliability, latency, and verification telemetry without increasing BYO-key spend or breaking streaming.
- Future online contrastive learning (`mitraExperience`) and offline `Harness²` `Propose–Probe–Compose` evaluation (`evals/mitra-eval/`) have a clean modular playbook surface and baseline metrics to optimize against.
- `mitraTurnLedger` and `mitraFeedback` add two lightweight MongoDB collections (`mitraTurnLedger` auto-prunes at 90 days via TTL index; `mitraFeedback` stays per-user and should be included when conversation/account deletion flows expand).
