# ADR 0092 — Multi-key BYOK vault, Auto model router, and open-standard `SKILL.md` system

- **Date:** 2026-12-09
- **Status:** Accepted
- **Issues / PRs:** Epic #492 (`#493` / PR #497, `#494` / PR #498, `#495` / PR #499, `#496` / PR #500)

## Context

MarketMitra previously stored a single encrypted AI key per user on `userSettings` (`aiProvider`, `aiKeyEnc`, `aiModel`). Users holding multiple credentials across providers or backup keys for the same provider could not manage priorities, track per-key daily usage, or fail over automatically on HTTP `429` rate limits. Mitra Chat also lacked a task-aware `Auto` model router and an extensible, portable user-facing workflow format (`agentskills.io` `SKILL.md`) with `/` slash commands.

## Decision

1. **Multi-Key Vault (`userAiKeys`, reusing `SETTINGS_ENC_KEY`):**
   - Store named credentials (`label`, `provider`, `encryptedKey`, `maskedKey`, `model`, `priority`, `isEnabled`, `cooldownUntil`, `lastError`, `requestCountToday`, `requestDateUtc`, `lastUsedAt`) in MongoDB `userAiKeys` across all 11 providers in `AI_PROVIDER_IDS` (ADR 0079), reusing `SETTINGS_ENC_KEY` AES-256-GCM (`src/lib/crypto.ts`) rather than introducing a second encryption key.
   - Atomically migrate any legacy `userSettings` key once (`source: 'legacy_migration'`) and keep `/api/settings/ai` backward-compatible for onboarding.
   - Render reusable inline SVG `<ProviderLogo />` marks across Settings and Mitra Chat.

2. **Capability-Aware `Auto` Router & Pre-Content Failover:**
   - Default Mitra Chat to `Auto`, classifying each turn (`quick_lookup`, `deep_research`, `portfolio_math`, `skill_authoring`), filtering for attachment support (`PROVIDERS[provider].files`) and key health, and allowing manual provider/model overrides via `ModelSelectorPill`.
   - Wrap streaming (`createFailoverUIMessageStream`) across both `/api/mitra/conversations/[id]/messages` and `/api/ai/chat`: if a candidate returns `429`, `401`/`403`, or `404` before any visible chunk is emitted, mark `cooldownUntil` (`15m`) or `invalid_key` on that credential and retry the next candidate transparently, attaching `message.metadata.routed` so replies show `Routed to <Model> · <Intent>`.
   - Reuse MarketMitra's existing keyless `web_search` / `fetch_page` tools (ADR 0082) across all providers rather than adding paid external search API keys (ADR 0011).

3. **Open-Standard `SKILL.md` Runtime & Confirmation-Gated Authoring:**
   - Adopt `agentskills.io` `SKILL.md` YAML frontmatter + Markdown instructions (`src/lib/mitra-skills/`), seeding 10 built-in financial skills under `skills/*/SKILL.md` (traced in `next.config.ts`).
   - Use progressive disclosure in `composeMitraPrompt`: inject only a compact index (`name`, `/slashCommand`, `description`) up front; load full instructions on demand via `load_skill` or immediately on a matching `/command` prefix, always anchored before trailing immutable `H_inv` `GUARDRAIL` / `UNRESTRICTED_RULES`.
   - Store user-created/customized skills in MongoDB `agentSkills` with a 15-version `versions[]` history for 1-click rollback.
   - Stage conversational `create_skill` / `update_skill` tool calls through a `[ Save Skill ]` confirmation card (`SkillProposalCard`, matching `propose_holding_change` in ADR 0080) and enforce `validateSkillSafety` against guardrail bypasses, secret access, and SEBI buy/sell target mandates.

4. **Slash-Command Palette & Skill Vault Drawer:**
   - Provide a keyboard-navigable `/` command palette in the Mitra composer, up to 4 customizable pinned `/command` chips on empty chats, and a slide-over `SkillVaultDrawer` (`Skills` header button or `/skills`) supporting edit, toggle, pin, `.md` import/export, and rollback.

## Consequences

- Existing single-key users migrate seamlessly with zero action required; all background insight surfaces (`getUserAiConfig`) continue using the highest-priority active key.
- Portable `.md` skills can be exchanged with external `agentskills.io`-compatible tools while remaining fenced behind `validateSkillSafety` and `H_inv` guardrails at runtime.
