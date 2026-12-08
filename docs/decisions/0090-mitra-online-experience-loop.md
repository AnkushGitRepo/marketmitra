# ADR 0090: Mitra Online Contrastive Experience Loop (Opt-In Adaptive Learning)

- **Status:** Accepted (`#480`)
- **Date:** 2026-12-08
- **Related:** [ADR 0018](./0018-ai-insights-scope.md) · [ADR 0038](./0038-settings-and-preferences.md) · [ADR 0083](./0083-mitra-memory.md) · [ADR 0089](./0089-mitra-harness-architecture.md) · [Mitra harness reference](../mitra-harness.md)

## Context

[ADR 0089](./0089-mitra-harness-architecture.md) established the foundational Mitra harness: a PII-free `mitraTurnLedger`, user feedback controls (`mitraFeedback`), modular `H0` playbooks (`selectPlaybooks`), immutable `H_inv` safety framing (`composeMitraPrompt`), and deterministic post-turn verification (`verifyMitraTurn`).

In Google Research's [`google-research/harness2`](https://github.com/google-research/harness2) (*Harness²: Recursive Agent Harnessing for an Open World*), the inner loop improves across failures by pairing **contrastive trajectories** (comparing what failed vs. what changed or how tools errored) and distilling compact, reusable workflow lessons.

In MarketMitra v2 (`ADR 0018`), users supply their own AI keys (Gemini, Anthropic, or OpenRouter). Unconditional background LLM reflection on every chat turn would silently consume a user's API quota/credits and risk ingesting sensitive portfolio figures, trade orders, or untrusted web/attachment content into future prompts.

## Decision

Implement Phase 2 of [`docs/mitra-harness.md`](../mitra-harness.md) as an **opt-in, quota-capped online contrastive experience loop**:

1. **Opt-in preference (`chat.adaptiveLearning: false` by default):**
   - Added `adaptiveLearning` (boolean, default `false`) to `chat` preferences in `src/lib/preferences/schema.ts` and exposed the `Adaptive workflow learning` toggle in Settings > AI & Models (`AiPanel`).
   - Adaptive reflection never runs silently for users who have not enabled this setting, and never runs inside `advisorToolsOnly` turns.

2. **BYO-key cost protection & atomic daily cap:**
   - Enforced a hard ceiling of **5 reflections per user per UTC day** (`MAX_REFLECTIONS_PER_DAY = 5`) via `mitraReflectionUsage` (`claimDailySlot`, 7-day TTL) before invoking `reflectContrastiveTurn`.
   - When the user has no configured AI key, reflection is skipped cleanly without failing the chat or feedback request.

3. **Contrastive triggers & prompt-injection / privacy fences:**
   - Reflection runs only on three failure/correction signals:
     - Explicit thumbs-down (`rating === 'down'`) in `POST /api/mitra/conversations/[id]/feedback`, executed non-blockingly via Next.js 16 `after()` (with safe fire-and-forget fallback outside request scope).
     - User retry contrast (`'retry_contrast'`) in `POST /api/mitra/conversations/[id]/messages`.
     - Structural tool error or step-limit exhaustion (`toolErrorCount > 0` or `stepsUsed >= MAX_TOOL_STEPS`, `'tool_failure'`) in both `POST /api/mitra/conversations/[id]/messages` and `POST /api/ai/chat`.
   - **Privacy & injection fences:** Turns with user attachments are fenced out of automatic reflection, and turns containing untrusted web-fetch prose are skipped unless a structural tool failure occurred.

4. **Bounded, safety-screened rule store (`mitraExperience`):**
   - Each user can hold at most **25 active/paused experience rules** (`MAX_EXPERIENCE_RULES = 25`), each bounded to `MAX_TRIGGER_CHARS = 80` and `MAX_EXPERIENCE_CHARS = 240`, with semantic/token deduplication (`checkNewExperienceRule` at `overlap >= 0.75`).
   - Every generated or user-created rule passes `violatesRuleSafety` (reusing `looksSensitive`, `scanForTradeActions`, and guardrail-override pattern checks) so secrets, personal holdings/balances, trade-execution instructions, or `H_inv` bypasses cannot be persisted.
   - At prompt-composition time, `buildExperienceContext(userId, queryText)` selects at most `PROMPT_EXPERIENCE_RULES = 8` relevant active rules and injects them into `composeMitraPrompt` (`experienceContext`) **before** `portfolioContext` and **before** the trailing immutable `H_inv` block (`GUARDRAIL` / `UNRESTRICTED_RULES`).

5. **User visibility, control, and data portability:**
   - Added `/api/mitra/experience` (`GET`, `POST`, `DELETE`) and `/api/mitra/experience/[id]` (`PATCH`, `DELETE`), documented in `public/openapi.json` and blocked from `call_platform_api` under `/api/mitra/*`.
   - Added `ExperiencePanel` inside Settings > AI & Models to view daily reflection usage (`0/5`–`5/5`), pause/resume individual rules, add rules manually, delete rules, or reset all learned rules behind `ConfirmDialog`.
   - Included `experience` (`liveExperienceStore.list(userId)`) in `GET /api/settings/export` (`exportData.ts`).

## Alternatives considered

- **Enabled by default (`adaptiveLearning: true`):** Rejected because every reflection costs an extra LLM call against the user's BYO key and users should explicitly consent before workspace chats synthesize persistent behavioral rules.
- **Unbounded reflection or rewriting `H0` playbooks online:** Rejected — runtime self-editing of code playbooks introduces non-deterministic regressions and cost spikes; online learning is scoped to bounded workflow rules, leaving `H0` playbook evolution to future offline PR-gated evaluation (Phase 3).

## Consequences

- **Positive:** Opt-in users get measurable cross-session workflow adaptation after thumbs-down, retries, or tool errors without weakening SEBI/security `H_inv` boundaries or leaking attachment/web payloads into stored rules.
- **Trade-offs:** Users who do not toggle `Adaptive workflow learning` on in Settings receive Phase 1 static harness behavior only; high-volume failure sessions stop learning after 5 reflections/day until the next UTC day.
- **Maintainability:** Pure selection/safety logic stays isolated in `src/lib/mitra-harness/experience/rules.ts` (testable without MongoDB) from persistence (`store.ts`) and LLM orchestration (`reflector.ts`).
