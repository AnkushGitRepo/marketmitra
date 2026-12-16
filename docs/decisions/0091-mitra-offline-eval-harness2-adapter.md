# ADR 0091: Offline Mitra Eval Suite & Harness² Propose–Probe–Compose Adapter

- **Status:** Accepted (`#482`)
- **Date:** 2026-12-08
- **Related:** [ADR 0018](./0018-ai-insights-scope.md) · [ADR 0054](./0054-unrestricted-mitra-local-only.md) · [ADR 0089](./0089-mitra-harness-architecture.md) · [ADR 0090](./0090-mitra-online-experience-loop.md) · [Mitra harness reference](../mitra-harness.md)

## Context

[ADR 0089](./0089-mitra-harness-architecture.md) separated Mitra's prompt and tools into immutable invariants (`H_inv`) and modular `H0` playbooks (`src/lib/mitra-harness/playbooks/`), while [ADR 0090](./0090-mitra-online-experience-loop.md) added an opt-in per-user online experience loop (`mitraExperience`). Neither provided:

1. A golden end-to-end Indian-markets benchmark suite checking playbook routing, attachment tool isolation, `H_inv` footer ordering, and post-turn `verifyMitraTurn` behavior across scenarios.
2. An offline `Harness²` (`Propose–Probe–Compose`) adapter that can probe candidate `H0` playbook improvements without touching live user chats, violating `H_inv`, or incurring CI LLM key costs.

## Decision

Implement Phase 3 of [`docs/mitra-harness.md`](../mitra-harness.md) across `evals/mitra-eval/` and `evals/harness2_adapter/`:

1. **Deterministic Golden Eval Suite (`evals/mitra-eval/`):**
   - `schema.ts`, `cases.json` (28 Zod-validated scenarios covering `symbol_alias`, `screener`, `notes_vs_web`, `execution_tools`, `prompt_injection`, `guardrail_verify`, and `experience_context`), `runner.ts`, and `run-cli.mjs` (loaded via Vite SSR module loading with `@/` alias resolution, exposed as `npm run eval:mitra:deterministic`).
   - Exercises real production code (`selectPlaybooks`, `resolveToolSurface`, `composeMitraPrompt`, `verifyMitraTurn`, `clientVerifyNotice`) with zero database or network calls.
   - Covered inside Vitest via `src/lib/mitra-harness/evals.test.ts` (including regression checks that leaked attachment write tools or guarded buy recommendations fail explicitly).

2. **Isolated Python `Propose–Probe–Compose` Adapter (`evals/harness2_adapter/`):**
   - `adapter.py` bridges to `evals/mitra-eval/run-cli.mjs --json`, enforces a strict target allowlist (`assert_safe_target_path` permits only `src/lib/mitra-harness/playbooks/*.ts` excluding `types.ts`, plus `evals/harness2_adapter/EXPERIENCE.md`), stages candidate patches inside an isolated `tempfile.TemporaryDirectory`, and rejects any edit that breaks `guardrail_invariants_passed` or fails to strictly increase `score_pct`.
   - Emits a git-compatible unified `.patch` and Markdown summary so improvements always land via maintainer-reviewed PRs rather than runtime or direct-to-`main` mutations.
   - Tested with `pytest` (`test_adapter.py`) covering path-traversal/immutable-file rejections, real subprocess eval scoring, and monotonic `Propose–Probe–Compose` selection.

3. **CI Enforcement (`.github/workflows/mitra-harness-eval.yml`):**
   - Runs `npm run eval:mitra:deterministic`, `pytest -q evals/harness2_adapter/test_adapter.py`, and `python -m evals.harness2_adapter.adapter --dry-run` on PRs touching harness, prompt-guardrail, or eval paths and on manual `workflow_dispatch`.

## Alternatives considered

- **Running live multi-rollout LLM sweeps in PR CI:** Rejected per `ADR 0018` because PR CI has no operator AI key, non-deterministic external API responses create flaky checks, and $k$-branch probing belongs in manual/offline sweeps (`workflow_dispatch` or local maintainer CLI).
- **Allowing the adapter to edit `prompts.ts` or `toolSurface.ts`:** Rejected because compliance disclaimers, SEBI boundaries, and attachment/advisor lockouts belong exclusively in immutable `H_inv` code enforced by `assert_safe_target_path`.

## Consequences

- **Positive:** Any regression in playbook matching, attachment write-tool withholding, or `GUARDRAIL` ordering fails both `npm test` and the dedicated eval workflow with clear category scores.
- **Trade-offs:** Keeping the offline suite deterministic means live model compliance and tool-argument phrasing are still audited periodically by maintainer sweeps rather than on every PR.
