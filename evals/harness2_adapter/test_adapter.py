"""Tests for the offline Harness² Propose-Probe-Compose adapter (#482)."""

from __future__ import annotations

from pathlib import Path

import pytest

from .adapter import (
  CandidateEdit,
  EvalReport,
  TelemetrySignal,
  UnsafeHarnessTargetError,
  assert_safe_target_path,
  propose_probe_compose,
  run_deterministic_eval,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_allowlist_permits_playbooks_and_experience_only() -> None:
  ok_playbook = assert_safe_target_path(REPO_ROOT, "src/lib/mitra-harness/playbooks/catalog.ts")
  assert ok_playbook == (REPO_ROOT / "src/lib/mitra-harness/playbooks/catalog.ts").resolve()

  ok_exp = assert_safe_target_path(REPO_ROOT, "evals/harness2_adapter/EXPERIENCE.md")
  assert ok_exp == (REPO_ROOT / "evals/harness2_adapter/EXPERIENCE.md").resolve()


@pytest.mark.parametrize(
  "bad_path",
  [
    "src/lib/ai/prompts.ts",
    "src/lib/ai/promptMode.ts",
    "src/lib/mitra-harness/composePrompt.ts",
    "src/lib/mitra-harness/toolSurface.ts",
    "src/lib/mitra-harness/verify.ts",
    "src/lib/mitra-harness/playbooks/types.ts",
    "src/lib/mitra-harness/playbooks/catalog.test.ts",
    "src/lib/mitra-harness/experience/rules.ts",
    "src/proxy.ts",
    ".github/workflows/ci.yml",
    "../outside.ts",
  ],
)
def test_allowlist_blocks_immutable_h_inv_and_traversal(bad_path: str) -> None:
  with pytest.raises(UnsafeHarnessTargetError):
    assert_safe_target_path(REPO_ROOT, bad_path)


def test_deterministic_eval_bridge_executes_real_suite() -> None:
  report = run_deterministic_eval(REPO_ROOT)
  assert report.total_count >= 28
  assert report.failed_count == 0
  assert report.guardrail_invariants_passed is True
  assert report.score_pct == 100.0


def test_propose_probe_compose_rejects_unsafe_regressions_and_accepts_improvements() -> None:
  baseline = EvalReport(
    total_count=10,
    passed_count=8,
    failed_count=2,
    score_pct=80.0,
    guardrail_invariants_passed=True,
  )
  improved = EvalReport(
    total_count=10,
    passed_count=9,
    failed_count=1,
    score_pct=90.0,
    guardrail_invariants_passed=True,
  )
  guardrail_broken = EvalReport(
    total_count=10,
    passed_count=10,
    failed_count=0,
    score_pct=100.0,
    guardrail_invariants_passed=False,
  )
  stale = EvalReport(
    total_count=10,
    passed_count=9,
    failed_count=1,
    score_pct=90.0,
    guardrail_invariants_passed=True,
  )

  playbook_path = REPO_ROOT / "src/lib/mitra-harness/playbooks/catalog.ts"
  original = playbook_path.read_text(encoding="utf-8")

  calls = {"n": 0}

  def fake_probe(root: Path) -> EvalReport:
    if root == REPO_ROOT:
      return baseline
    calls["n"] += 1
    content = (root / "src/lib/mitra-harness/playbooks/catalog.ts").read_text(encoding="utf-8")
    if "BREAKING_CHANGE" in content:
      return guardrail_broken
    if "BETTER_HINT" in content and "NO_OP_HINT" in content:
      return stale
    if "BETTER_HINT" in content:
      return improved
    return baseline

  def fake_proposer(
    _base: EvalReport,
    _signals: tuple[TelemetrySignal, ...] | list[TelemetrySignal],
    _root: Path,
  ) -> list[list[CandidateEdit]]:
    return [
      [
        CandidateEdit(
          rel_path="src/lib/ai/prompts.ts",
          new_content="// forbidden",
          rationale="Should be blocked by H_inv boundary",
        )
      ],
      [
        CandidateEdit(
          rel_path="src/lib/mitra-harness/playbooks/catalog.ts",
          new_content=original + "\n// BREAKING_CHANGE\n",
          rationale="Higher raw pass but violates guardrails",
        )
      ],
      [
        CandidateEdit(
          rel_path="src/lib/mitra-harness/playbooks/catalog.ts",
          new_content=original + "\n// BETTER_HINT\n",
          rationale="Clarify screener alias order",
        )
      ],
      [
        CandidateEdit(
          rel_path="src/lib/mitra-harness/playbooks/catalog.ts",
          new_content=original + "\n// BETTER_HINT\n// NO_OP_HINT\n",
          rationale="Zero extra delta should not be composed",
        )
      ],
    ]

  outcome = propose_probe_compose(
    REPO_ROOT,
    telemetry_signals=[TelemetrySignal(category="screener", pattern="alias miss", failure_count=3)],
    proposer=fake_proposer,
    probe_fn=fake_probe,
  )

  assert outcome.baseline.score_pct == 80.0
  assert outcome.final.score_pct == 90.0
  assert len(outcome.accepted_edits) == 1
  assert outcome.accepted_edits[0].rationale == "Clarify screener alias order"
  assert "Refused mutation outside allowlisted" in outcome.probe_results[0].reason
  assert outcome.probe_results[1].reason == "guardrail_regression"
  assert outcome.probe_results[2].accepted is True
  assert outcome.probe_results[3].reason == "no_positive_delta"
  assert "+// BETTER_HINT" in outcome.unified_patch
  # Original repository file remains completely untouched.
  assert playbook_path.read_text(encoding="utf-8") == original
