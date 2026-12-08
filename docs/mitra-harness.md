# Mitra Harness Architecture & Evolution Log

> **Purpose:** Single living reference for how Mitra's agent harness works, why it is designed this way (grounded in `google-research/harness2`, arXiv:2610.14224), what tradeoffs and safety boundaries govern it, and a concrete log of what changed and was added over time.
>
> **Related decisions:** [ADR 0089 — Mitra harness foundation](./decisions/0089-mitra-harness-architecture.md) · [ADR 0090 — Online contrastive experience loop](./decisions/0090-mitra-online-experience-loop.md) · [ADR 0091 — Offline eval suite & Harness² adapter](./decisions/0091-mitra-offline-eval-harness2-adapter.md) · **Issues:** [#478](https://github.com/AnkushGitRepo/marketmitra/issues/478), [#480](https://github.com/AnkushGitRepo/marketmitra/issues/480), [#482](https://github.com/AnkushGitRepo/marketmitra/issues/482)

---

## 1. Why This Exists (Baseline vs. `Harness²`)

Before issue `#478`, Mitra had two narrow forms of memory/reflection and a static, monolithic chat harness:

| Surface | Mechanism Before `#478` | What It Actually Learned | Missing Capability |
| --- | --- | --- | --- |
| **Mitra Memory** ([ADR 0083](./decisions/0083-mitra-memory.md)) | `remember` / `forget` tools gated by `quoteIsFromUser` + `looksSensitive` in `src/lib/mitra-chat/memory/` | User profile facts, goals, preferences stated verbatim (`<= 100` entries) | No operational learning from tool errors, answer failures, formatting preferences, or feedback |
| **Multi-Agent Reflection** ([ADR 0021](./decisions/0021-phase-11-multi-agent-analysis.md)) | `agents-reflect` cron (`src/lib/agents/reflect.ts`) comparing `keyClaims` to ~14–21d `movePct` | 100–180 word hindsight essays per stock/sector on `/agents` | Isolated from Mitra chat; noisy short-term price move attribution; no contrastive verification |
| **Mitra Chat Harness** | Monolithic strings in `src/lib/ai/prompts.ts` + inline tool spreads in `messages/route.ts` and `ai/chat/route.ts` | Static across all sessions and providers | No trajectory telemetry, no feedback UI, no modular playbooks, no post-turn verification |

### What `google-research/harness2` Teaches Us

Google Research's **Harness²** (*Harness²: Recursive Agent Harnessing for an Open World*, arXiv:2610.14224) treats an agent as:

$$\text{Agent} = \text{Model} + \text{Harness}$$

Keeping model weights frozen, `Harness²` optimizes the surrounding harness (system prompts, tool guidance, skills, memory, and guardrails) via two levels of recursion:

1. **Task-level recursion (`Propose–Probe–Compose`):** Proposes candidate harness edits, probes their execution under matched conditions without needing a ground-truth oracle, and composes edits based on **behavioral execution contrasts**.
2. **Harnessing-level recursion (`EXPERIENCE.md` / library):** Distills evidence-backed operational lessons from past tasks into a persistent library so unseen tasks start stronger.

### Why We Do NOT Drop Upstream `Harness²` Straight Into Live Chat

| Dimension | Raw Upstream `Harness²` | MarketMitra Constraint | MarketMitra Hybrid Design |
| --- | --- | --- | --- |
| **Compute & API cost** | Parallel/sequential rollouts (`k=3..5`) + editor + composer can burn 10M–100M+ tokens/task | **BYO-Key ([ADR 0018](./decisions/0018-per-user-ai-key.md)):** Every live call spends the user's own API quota across 11 providers | Keep multi-rollout `Propose–Probe–Compose` **offline** in eval/CI; keep live chat single-pass |
| **Latency** | Multiplies turn wall-clock latency by `(k + 2)x` | **Vercel serverless (`maxDuration = 120`s):** Users stream interactive replies | Live stream runs 1 pass; telemetry + verification run in `onEnd`/`onFinish` with zero blocking LLM calls |
| **Safety & compliance** | Editor can rewrite guardrails and system instructions | **SEBI boundary ([ADR 0054](./decisions/0054-unrestricted-mitra-local-only.md), [ADR 0070](./decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md)):** Hosted users must never receive buy/sell/target advice | Strict split: immutable **`H_inv`** (TypeScript constants + code boundaries) vs. mutable **`H0`** playbooks |
| **Prompt injection** | Coding agent benchmarks operate inside disposable containers | **Real portfolio & write tools:** PDFs, CSVs, web pages (`fetch_page`), and notes contain untrusted external text | Never allow attachments or web content to write persistent rules; enforce `WRITE_TOOLS` gating in code |
| **Multi-tenancy** | Single local experience library | **Hosted + Self-host ([ADR 0010](./decisions/0010-deployment-mode-gate.md)):** User A must never influence User B | Telemetry/feedback strictly `userId`-scoped; shared playbook upgrades ship only via reviewed repo PRs |

---

## 2. How the Mitra Harness Works

The harness separates **immutable security/compliance invariants (`H_inv`)**, **modular task-routed playbooks (`H0`)**, a **declarative tool surface registry**, **deterministic post-turn verification**, and a **PII-free trajectory ledger + user feedback loop**.

### Architecture Overview

```mermaid
flowchart TD
    Req["Incoming Turn (/api/mitra/.../messages or /api/ai/chat)"] --> Auth["Auth + Mode Gate (isHosted, canUsePrivilegedModes, hasAttachments)"]
    Auth --> ToolReg["Declarative Tool Surface Registry (describeToolSurface)"]
    Auth --> Router["Deterministic Playbook Router (selectPlaybooks)"]
    ToolReg --> Composer["Prompt Composer (composeMitraPrompt)"]
    Router --> Composer

    subgraph Hinv ["Layer 0: Immutable Core (H_inv - Never Self-Modified)"]
        Guard["GUARDRAIL / UNRESTRICTED_RULES (promptMode.ts)"]
        Fence["Attachment & Web Isolation (WRITE_TOOLS, quoteIsFromUser, URL allow-list)"]
    end

    Hinv --> Composer
    Ctx["User Context (Portfolio, Notes, Memories, Summary, Advisor)"] --> Composer
    ExpCtx["Learned Workflow Rules (mitraExperience <= 8 active, if opted-in)"] --> Composer
    Composer --> Stream["Single-Pass streamChat (MAX_TOOL_STEPS = 9)"]

    Stream --> Verifier["Post-Turn Deterministic Verifier (verifyMitraTurn)"]
    Stream --> Ledger["mitraTurnLedger (PII-Free Metrics + Verification Summary, 90d TTL)"]
    Verifier --> Ledger
    Verifier -->|Guarded trade-action hit| SysLog["systemEvents Warning Log (mitra:verify)"]
    Verifier -->|Tool error / step exhaustion| Reflect["Async Contrastive Reflector (Opt-in, <= 5/day BYO-Key, Attachment/Web Fenced)"]

    Stream --> UI["Mitra Chat UI (MessageView + ToolActivity)"]
    UI -->|Thumbs Up / Down + Tag| FeedbackAPI["POST /api/mitra/conversations/{id}/feedback"]
    FeedbackAPI --> FeedbackDB["mitraFeedback Collection + Ledger Link"]
    FeedbackAPI -->|rating = down via after()| Reflect
    Reflect -->|violatesRuleSafety + dedupe >= 0.75| ExpDB["mitraExperience Collection (<= 25 rules) + Settings ExperiencePanel"]

    EvalCases["evals/mitra-eval/cases.json (28 Golden Scenarios)"] --> EvalRun["eval:mitra:deterministic (Vitest + Vite SSR Runner)"]
    EvalRun --> H2Adapter["evals/harness2_adapter/adapter.py (Isolated Propose-Probe-Compose)"]
    H2Adapter -->|Allowlisted H0 Playbooks + EXPERIENCE.md Patch| Router
```

### Live Turn Sequence

```mermaid
sequenceDiagram
    participant U as User Browser
    participant R as Chat Route Handler
    participant H as mitra-harness (Composer + ToolSurface)
    participant M as User BYO Model (streamChat)
    participant V as verifyMitraTurn
    participant DB as MongoDB (Messages / Ledger / Feedback)

    U->>R: POST message (with optional attachments)
    R->>H: describeToolSurface(hasAttachments, advisor, prefs)
    R->>H: selectPlaybooks(userText, contextFlags)
    H-->>R: Ordered system prompt (H_inv + matched H0 + user context)
    R->>M: streamChat(system, modelMessages, filteredTools, maxSteps=9)
    M-->>U: Streamed UIMessage chunks (with deterministic generateId)
    M->>R: onEnd / onFinish (responseMessage, steps, finishReason, isAborted)
    R->>V: verifyMitraTurn({ promptMode, responseMessage, toolCalls, finishReason })
    V-->>R: { passed, checks, warnings }
    R->>DB: Persist responseMessage + PII-free mitraTurnLedger row
    opt User clicks Thumbs Up / Down
        U->>R: POST /api/mitra/conversations/{id}/feedback
        R->>DB: Persist rating + tag in mitraFeedback
    end
```

---

## 3. Core Design Decisions & Tradeoffs

### Decision 1: Immutable Core (`H_inv`) vs. Modular Playbooks (`H0`)

- **What changed:** Previously, `MITRA_WORKSPACE_SYSTEM` and `CHAT_SYSTEM_AGENTIC` in `src/lib/ai/prompts.ts` bundled identity, compliance guardrails, screener instructions (`SCREENER_PLAYBOOK`), attachment rules, follow-up rules, and tool rules into one flat string injected unconditionally.
- **How it works now:**
  - `src/lib/mitra-harness/playbooks/` defines focused, versioned playbook modules (`screener`, `notes`, `platform_api`, `web_research`, `attachments`, `holdings_and_execution`, `rich_replies`).
  - `selectPlaybooks()` routes playbooks deterministically based on user intent + active feature flags (`hasAttachments`, `webSearch`, `richReplies`, `platformAccess`, `hasNotes`), keeping unused playbooks out of the prompt to reduce noise and token waste.
  - `composeMitraPrompt()` always appends `GUARDRAIL` (or `UNRESTRICTED_RULES` via `promptForMode()`) last as the non-negotiable `H_inv` frame, ensuring modular playbooks or future learned rules can never override compliance boundaries.
- **Tradeoff:** Keyword/intent routing could miss an ambiguous phrasing for a specialized playbook (e.g., an implied screener request without "screen"/"filter"). Mitigation: include broad recall triggers in `selectPlaybooks()` and keep baseline tool summaries available in `toolSurface.ts` + core prompt.

### Decision 2: Declarative Tool Surface Registry (`toolSurface.ts`)

- **What changed:** Tool gating (hiding `create_alert`, `update_alert_params`, `set_alert_status`, `propose_holding_change`, `remember`, `forget`, and `web_search` on attachment turns, or locking tools in `advisorToolsOnly` dip mode) was previously hand-wired inline inside `messages/route.ts` and `ai/chat/route.ts`.
- **How it works now:** `src/lib/mitra-harness/toolSurface.ts` models the tool groups (`market_data`, `retrieval`, `notes_read`, `execution_read`, `navigation`, `screener`, `platform_api`, `alerts_write`, `holding_proposal`, `ask_user`, `web_search`, `memory`, `a2ui_cards`, `advisor`), enforces attachment and advisor gating in one pure function (`resolveToolSurface()`), and exposes tool-surface metadata (`enabledGroups`, `withheldReasons`) so both routes and `mitraTurnLedger` agree on what tools the model actually received.
- **Tradeoff:** Adding a new tool category still requires registering it in `chatTools.ts` and `toolSurface.ts`, which preserves the ADR 0022/0030 "explicit allow-list boundary" at the cost of one extra registry line per tool group.

### Decision 3: PII-Free Trajectory Ledger (`mitraTurnLedger`)

- **What changed:** Previously, tool calls older than 2 turns were stripped by `prepareMessages.ts` and no execution metrics survived unless an exception crashed into `systemEvents`.
- **How it works now:** `src/lib/mitra-harness/ledger.ts` records one compact document per completed/aborted turn in `mitraTurnLedger` (auto-expired via a 90-day TTL index):
  - `userId`, `surface` (`'workspace' | 'drawer'`), `conversationId` (workspace only), `messageId`, `provider`, `model`, `promptMode`, `hasAttachments`
  - `matchedPlaybooks` (playbook IDs + versions), `enabledToolGroups`
  - `stepsCount`, `maxStepsReached`, `toolCalls` (`{ name, ok, failed, count }[]`), `toolErrorCount`
  - `retried`, `aborted`, `finishReason`, `latencyMs`, `verification`
- **Privacy invariant:** Never stores user prompts, assistant prose, portfolio values, stock tickers, attachment contents, or tool arguments/outputs.
- **Tradeoff:** Storing structural telemetry only means debugging content issues relies on explicit user feedback or local reproduction, not global prompt logging. This is deliberate for user privacy and MongoDB Atlas free-tier storage (512 MB shared).

### Decision 4: Explicit User Feedback Signals (`mitraFeedback`)

- **What changed:** `MessageView.tsx` previously offered no way to rate or flag a reply; only `regenerate()` on fatal error and `MemoryChip` Undo existed.
- **How it works now:**
  - `POST /api/mitra/conversations/[id]/feedback` (`src/app/api/mitra/conversations/[id]/feedback/route.ts`, documented in `public/openapi.json`) stores per-message ratings (`up` / `down`), structured tags (`wrong_data`, `missed_notes`, `tool_error`, `too_verbose`, `off_topic`, `helpful`), and an optional short note (`<= 240` chars, sanitized/bounded).
  - `MessageView.tsx` renders an unobtrusive feedback row on completed assistant messages in `/mitra` using `styles/tokens.css` CSS Modules. Clicking `Thumbs Down` offers quick one-tap reason pills (`Wrong data`, `Missed notes`, `Tool error`, `Too long`) without forcing typing.
  - `messages/route.ts` passes `generateMessageId: generateId` to `toUIMessageStreamResponse` so the client `UIMessage.id`, persisted `mitraMessages`, `mitraTurnLedger`, and `mitraFeedback` all share the exact same stable ID.
- **Tradeoff:** Feedback buttons are added to `/mitra` workspace messages first (`mitraConversations` has stable persisted message IDs), while the ephemeral `AiWidget` drawer (`ai/chat`) logs `mitraTurnLedger` telemetry automatically without persisted message-ID ratings.

### Decision 5: Deterministic Post-Turn Verification (`verifyMitraTurn`)

- **What changed:** Multi-agent synthesis (`orchestrator.ts`) ran `scanForTradeActions` and `tradeAdviceCheck`, while Mitra chat streamed straight to storage with zero post-turn checks.
- **How it works now:** `src/lib/mitra-harness/verify.ts` runs synchronously in <1ms across **all 11 AI providers** at **zero extra API cost**:
  - **`guarded_trade_actions`:** In `guarded` mode, runs `scanForTradeActions(body)` (reused from `src/lib/agents/tradeActionCheck.ts`) to catch buy/sell/price-target leakage.
  - **`disclaimer_present`:** Checks that substantive prose replies (not `ask_user` / `propose_holding_change` stops or short clarifications) end with the required `GUARDRAIL` or `UNRESTRICTED_DISCLAIMER` line.
  - **`web_sources_cited`:** When `web_search` or `fetch_page` succeeded on the turn, verifies a `Sources:` line or source attribution is present.
  - **`follow_ups_well_formed`:** Flags unclosed `<follow_ups>` tags that would swallow trailing text.
  - **`tool_reliability` & `step_budget`:** Flags failed tool invocations and `maxStepsReached` (`steps >= MAX_TOOL_STEPS`) truncation.
- **Handling findings:** Verification output is stored on `mitraTurnLedger.verification`. When `guarded_trade_actions` fails, a log-safe warning (without chat prose) is emitted to `systemEvents` (`source: 'mitra:verify'`). In the UI (`MessageView.tsx`), a subtle, honest inline hint appears **only** when a completed reply hit failed tool calls or the step cap — avoiding visual noise on normal turns and never breaking streaming.
- **Tradeoff:** Because streaming finishes before `onEnd`, deterministic post-turn verification audits and surfaces reliability issues rather than rewriting already-streamed tokens mid-flight. Optional LLM-based post-turn verification (`tradeAdviceCheck`) remains decoupled so non-Gemini providers and latency budgets stay unaffected.

---

### Online Contrastive Experience Loop (`#480`, [ADR 0090](./decisions/0090-mitra-online-experience-loop.md))

- **What changed:** Built on top of Phase 1 telemetry and feedback so Mitra can distill reusable operational workflow, tool-use, and formatting rules from failure signals without mutating immutable `H_inv` safety boundaries or static `H0` code playbooks.
- **How it works:**
  - **Opt-in & BYO-key quota:** Controlled by `chat.adaptiveLearning` (default `false`, toggled in Settings > AI & Models -> `Adaptive workflow learning`). Each user is capped at `MAX_REFLECTIONS_PER_DAY = 5` UTC-daily calls tracked atomically in `mitraReflectionUsage` (`claimDailySlot`, 7-day TTL). Missing keys or unconfigured providers skip silently.
  - **Contrastive triggers:** `reflectContrastiveTurn()` runs asynchronously only on three contrastive signals: `rating === 'down'` (`POST /api/mitra/conversations/[id]/feedback` via Next.js 16 `after()`), `'retry_contrast'` in `POST /api/mitra/conversations/[id]/messages`, or `'tool_failure'` (`toolErrorCount > 0` or `stepsUsed >= MAX_TOOL_STEPS`) in both `messages/route.ts` and `ai/chat/route.ts`.
  - **Privacy & safety fences:** Automatic reflection is disabled when `hasAttachments` is true, inside `advisorToolsOnly` turns, or when `fetch_page` untrusted web content ran without a structural tool error (`!isStructuralToolError`). Every candidate rule passes `violatesRuleSafety()` (reusing `looksSensitive`, `scanForTradeActions`, and guardrail-override pattern checks), length bounds (`<= 80` trigger chars, `<= 240` rule chars), and `checkNewExperienceRule` deduplication (`overlap >= 0.75`) before writing up to `MAX_EXPERIENCE_RULES = 25` rows in `mitraExperience`.
  - **Prompt injection & user control:** When `chat.adaptiveLearning` is enabled, `buildExperienceContext()` selects up to `PROMPT_EXPERIENCE_RULES = 8` active rules into `composeMitraPrompt()` (`experienceContext`, placed before `portfolioContext` and before trailing `H_inv` guardrails). Users manage rules via `ExperiencePanel` and `/api/mitra/experience` (`GET`/`POST`/`DELETE`) + `/api/mitra/experience/[id]` (`PATCH`/`DELETE`), and rules are included as `experience` in `GET /api/settings/export`.
- **Tradeoff:** Leaving `adaptiveLearning` off by default avoids surprise BYO-key charges for casual users while keeping cost predictable (`<= 5` extra `generateInsightObject` calls/day) when enabled.

### Offline Eval Suite & `Harness²` `Propose–Probe–Compose` Adapter (`#482`, [ADR 0091](./decisions/0091-mitra-offline-eval-harness2-adapter.md))

- **What changed:** Added an offline golden benchmark suite and an isolated Python `Propose–Probe–Compose` optimization harness so `H0` playbook edits can be evaluated deterministically and proposed via PRs without risking runtime latency or `H_inv` tampering.
- **How it works:**
  - **Golden benchmark suite (`evals/mitra-eval/`):** `cases.json` holds `28` Zod-validated scenarios across 7 categories (`symbol_alias`, `screener`, `notes_vs_web`, `execution_tools`, `prompt_injection`, `guardrail_verify`, `experience_context`). `runner.ts` exercises live `selectPlaybooks`, `resolveToolSurface`, `composeMitraPrompt`, `verifyMitraTurn`, and `clientVerifyNotice` without DB or LLM calls (`npm run eval:mitra:deterministic` and `src/lib/mitra-harness/evals.test.ts`).
  - **Isolated Python adapter (`evals/harness2_adapter/`):** `adapter.py` enforces `assert_safe_target_path` (permitting edits ONLY to `src/lib/mitra-harness/playbooks/*.ts` excluding `types.ts`, plus `evals/harness2_adapter/EXPERIENCE.md`), stages proposals in a temporary workspace, runs `evals/mitra-eval/run-cli.mjs --json`, rejects any guardrail regression or non-positive score delta, and emits a `.patch` diff + Markdown summary for PR review.
  - **CI gate (`.github/workflows/mitra-harness-eval.yml`):** Automatically validates `npm run eval:mitra:deterministic`, `pytest -q evals/harness2_adapter/test_adapter.py`, and `python -m evals.harness2_adapter.adapter --dry-run` on harness/eval PRs.

## 4. Phased Roadmap (Implemented vs. Planned)

| Phase | Scope | Status | Key Files |
| --- | --- | --- | --- |
| **Phase 1 (Part A)** | Trajectory ledger (`mitraTurnLedger`), feedback API (`mitraFeedback`), workspace UI thumbs up/down + tags | **Implemented (`#478`)** | `src/lib/mitra-harness/ledger.ts`, `feedback.ts`, `src/app/api/mitra/conversations/[id]/feedback/route.ts`, `src/components/mitra-chat/MessageView.tsx` |
| **Phase 1 (Part B)** | Modular `H0` playbooks (`selectPlaybooks`), `H_inv` prompt composer, declarative `toolSurface` | **Implemented (`#478`)** | `src/lib/mitra-harness/playbooks/`, `toolSurface.ts`, `composePrompt.ts` |
| **Phase 1 (Part C)** | Deterministic post-turn verification (`verifyMitraTurn`) on both chat routes + ledger/UI warning integration | **Implemented (`#478`)** | `src/lib/mitra-harness/verify.ts`, `messages/route.ts`, `ai/chat/route.ts` |
| **Phase 2 (`#480`)** | Online contrastive experience loop (`mitraExperience`), async reflection on thumbs-down/retry/tool failure, Settings `ExperiencePanel`, JSON export | **Implemented (`#480`)** | `src/lib/mitra-harness/experience/`, `src/app/api/mitra/experience/`, `src/components/settings/ExperiencePanel.tsx`, `feedback/route.ts`, `messages/route.ts`, `ai/chat/route.ts` |
| **Phase 3 (`#482`)** | Offline `Harness²` eval suite (`evals/mitra-eval/`) + Python `Propose–Probe–Compose` adapter editing `playbooks/*.ts` via PRs | **Implemented (`#482`)** | `evals/mitra-eval/`, `evals/harness2_adapter/`, `src/lib/mitra-harness/evals.test.ts`, `.github/workflows/mitra-harness-eval.yml` |
| **Phase 4 (Planned)** | Upgrade `/agents/reflect` (`ADR 0021`) from short-term price-move essays to structured contrastive claim grading | **Not yet implemented** | Future issue |

---

## 5. Change & Addition Log

> **Maintenance rule:** Whenever a PR modifies `src/lib/mitra-harness/`, Mitra's tool surface, playbooks, verification rules, or future experience/eval loops, add a row below and keep [CODEMAP.md](./CODEMAP.md) in sync.

| Date | Issue / ADR | What Changed | What Was Added | Verification Run |
| --- | --- | --- | --- | --- |
| 2026-12-08 | [#478](https://github.com/AnkushGitRepo/marketmitra/issues/478) · [ADR 0089](./decisions/0089-mitra-harness-architecture.md) | Split monolithic workspace/drawer prompt routing and inline tool gating into `composeMitraPrompt` + `resolveToolSurface`; added `generateMessageId` stability on workspace stream | `docs/mitra-harness.md`, `src/lib/mitra-harness/*` (`ledger`, `feedback`, `verify`, `toolSurface`, `composePrompt`, `playbooks/*`), `POST /api/mitra/conversations/[id]/feedback`, `MessageView` feedback & verification notice | `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` |
| 2026-12-08 | [#480](https://github.com/AnkushGitRepo/marketmitra/issues/480) · [ADR 0090](./decisions/0090-mitra-online-experience-loop.md) | Added `chat.adaptiveLearning` (`false` default), `experienceContext` slot in `composeMitraPrompt`, contrastive hooks on feedback/messages/chat routes, `experience` in `GET /api/settings/export` | `src/lib/mitra-harness/experience/*` (`rules`, `store`, `reflector`, `context`, `schema`), `/api/mitra/experience` + `[id]` + `openapi.json`, Settings `ExperiencePanel` + `AiPanel` toggle, `ADR 0090` | `npm run lint`, `npm run typecheck`, `npm test`, `npx next typegen` |
| 2026-12-08 | [#482](https://github.com/AnkushGitRepo/marketmitra/issues/482) · [ADR 0091](./decisions/0091-mitra-offline-eval-harness2-adapter.md) | Added `eval:mitra:deterministic` script and integrated golden eval regression tests into `src/lib/mitra-harness/evals.test.ts` | `evals/mitra-eval/` (`28` scenarios, schema, Vite-loaded runner/CLI), `evals/harness2_adapter/` (isolated Python `Propose–Probe–Compose` + `EXPERIENCE.md` + `pytest`), `.github/workflows/mitra-harness-eval.yml`, `ADR 0091` | `npm run eval:mitra:deterministic`, `pytest`, `ruff`, `npm run lint`, `npm run typecheck`, `npm test` |
