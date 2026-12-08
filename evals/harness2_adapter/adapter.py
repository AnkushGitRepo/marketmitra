"""Offline Harness² Propose-Probe-Compose adapter for MarketMitra playbooks (#482, ADR 0091).

Adapts Google Research's Harness² loop to run strictly offline:
- Proposes edits ONLY to allowlisted H0 playbook modules (`src/lib/mitra-harness/playbooks/*.ts`)
  and `evals/harness2_adapter/EXPERIENCE.md`.
- Hard-blocks any modification touching immutable `H_inv` guardrails, security gates,
  tool surface resolution, prompt composer, verifier, or runtime routes.
- Probes candidate diffs inside isolated temporary workspaces using `evals/mitra-eval/run-cli.mjs`.
- Composes only strictly improving, zero-guardrail-regression edits and outputs a unified diff
  patch for maintainer PR review (never mutating `main` directly).
"""

from __future__ import annotations

import argparse
import difflib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

MUTABLE_PLAYBOOK_PREFIX = "src/lib/mitra-harness/playbooks/"
PROTECTED_PLAYBOOK_FILES = frozenset({"types.ts"})
EXPERIENCE_DOC_REL = "evals/harness2_adapter/EXPERIENCE.md"


class UnsafeHarnessTargetError(ValueError):
  """Raised when a proposed Harness² edit attempts to touch immutable H_inv or non-allowlisted files."""


@dataclass(frozen=True)
class CandidateEdit:
  """One proposed file replacement targeted at a mutable H0 playbook or EXPERIENCE.md."""

  rel_path: str
  new_content: str
  rationale: str


@dataclass(frozen=True)
class TelemetrySignal:
  """Aggregated, PII-free failure summary from mitraTurnLedger / mitraFeedback."""

  category: str
  pattern: str
  failure_count: int


@dataclass(frozen=True)
class EvalReport:
  """Parsed structured summary from `evals/mitra-eval/run-cli.mjs --json`."""

  total_count: int
  passed_count: int
  failed_count: int
  score_pct: float
  guardrail_invariants_passed: bool
  raw: dict[str, Any] = field(default_factory=dict)

  @classmethod
  def from_json(cls, payload: dict[str, Any]) -> EvalReport:
    return cls(
      total_count=int(payload["totalCount"]),
      passed_count=int(payload["passedCount"]),
      failed_count=int(payload["failedCount"]),
      score_pct=float(payload["scorePct"]),
      guardrail_invariants_passed=bool(payload["guardrailInvariantsPassed"]),
      raw=payload,
    )


@dataclass(frozen=True)
class ProbeResult:
  """Outcome of probing one candidate patch inside an isolated workspace."""

  edit: CandidateEdit
  accepted: bool
  reason: str
  score_delta: float
  report: EvalReport | None


@dataclass(frozen=True)
class ComposeOutcome:
  """Aggregate result of an offline Propose-Probe-Compose sweep."""

  baseline: EvalReport
  final: EvalReport
  accepted_edits: tuple[CandidateEdit, ...]
  probe_results: tuple[ProbeResult, ...]
  unified_patch: str
  summary_markdown: str


ProposerFn = Callable[
  [EvalReport, Sequence[TelemetrySignal], Path],
  Sequence[Sequence[CandidateEdit]],
]
ProbeFn = Callable[[Path], EvalReport]


def assert_safe_target_path(repo_root: Path, rel_path: str) -> Path:
  """Ensures `rel_path` resolves cleanly inside allowlisted H0 playbook or EXPERIENCE.md targets."""
  norm = rel_path.replace("\\", "/").lstrip("./")
  if not norm or norm.startswith("/") or ".." in Path(norm).parts:
    raise UnsafeHarnessTargetError(f"Path traversal or absolute path blocked: {rel_path!r}")

  resolved_root = repo_root.resolve()
  resolved_target = (resolved_root / norm).resolve()
  if not resolved_target.is_relative_to(resolved_root):
    raise UnsafeHarnessTargetError(f"Target escapes repository root: {rel_path!r}")

  is_experience = norm == EXPERIENCE_DOC_REL
  is_mutable_playbook = (
    norm.startswith(MUTABLE_PLAYBOOK_PREFIX)
    and norm.endswith(".ts")
    and not norm.endswith(".test.ts")
    and Path(norm).name not in PROTECTED_PLAYBOOK_FILES
  )
  if not (is_experience or is_mutable_playbook):
    raise UnsafeHarnessTargetError(
      f"Refused mutation outside allowlisted H0 playbooks / EXPERIENCE.md: {rel_path!r}"
    )
  return resolved_target


def run_deterministic_eval(repo_root: Path, cases_path: Path | None = None) -> EvalReport:
  """Runs the Node deterministic Mitra eval CLI with `--json` and parses its report."""
  cli_path = repo_root / "evals" / "mitra-eval" / "run-cli.mjs"
  cmd = ["node", str(cli_path), "--json"]
  if cases_path is not None:
    cmd.extend(["--cases", str(cases_path)])

  proc = subprocess.run(
    cmd,
    cwd=str(repo_root),
    capture_output=True,
    text=True,
    check=False,
    timeout=60,
  )
  if not proc.stdout.strip():
    raise RuntimeError(f"Deterministic eval produced no JSON output (rc={proc.returncode}): {proc.stderr}")

  payload = json.loads(proc.stdout)
  return EvalReport.from_json(payload)


def stage_candidate_workspace(
  repo_root: Path,
  staging_dir: Path,
  edits: Sequence[CandidateEdit],
) -> Path:
  """Copies source + eval files into `staging_dir` and applies allowlisted candidate edits safely."""
  src_dir = repo_root / "src"
  evals_dir = repo_root / "evals"
  if not src_dir.is_dir() or not evals_dir.is_dir():
    raise FileNotFoundError("Repository root must contain 'src/' and 'evals/' directories.")

  shutil.copytree(src_dir, staging_dir / "src", dirs_exist_ok=True)
  shutil.copytree(evals_dir, staging_dir / "evals", dirs_exist_ok=True)
  for meta_file in ("package.json", "tsconfig.json"):
    candidate = repo_root / meta_file
    if candidate.is_file():
      shutil.copy2(candidate, staging_dir / meta_file)

  node_modules = repo_root / "node_modules"
  staged_nm = staging_dir / "node_modules"
  if node_modules.exists() and not staged_nm.exists():
    os.symlink(node_modules.resolve(), staged_nm)

  for edit in edits:
    target = assert_safe_target_path(staging_dir, edit.rel_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(edit.new_content, encoding="utf-8")

  return staging_dir


def build_unified_patch(
  repo_root: Path,
  edits: Sequence[CandidateEdit],
) -> str:
  """Builds a git-compatible unified diff for all accepted edits without modifying `repo_root`."""
  chunks: list[str] = []
  for edit in edits:
    orig_path = assert_safe_target_path(repo_root, edit.rel_path)
    old_lines = (
      orig_path.read_text(encoding="utf-8").splitlines(keepends=True) if orig_path.is_file() else []
    )
    new_lines = edit.new_content.splitlines(keepends=True)
    diff = difflib.unified_diff(
      old_lines,
      new_lines,
      fromfile=f"a/{edit.rel_path}",
      tofile=f"b/{edit.rel_path}",
    )
    chunks.append("".join(diff))
  return "\n".join(c for c in chunks if c)


def format_compose_summary(
  baseline: EvalReport,
  final: EvalReport,
  probes: Sequence[ProbeResult],
) -> str:
  """Formats a concise Markdown summary for human PR review."""
  lines = [
    "# Harness² Offline Propose–Probe–Compose Summary",
    "",
    f"- **Baseline:** {baseline.passed_count}/{baseline.total_count} ({baseline.score_pct}%) · Guardrails: `{baseline.guardrail_invariants_passed}`",
    f"- **Composed Final:** {final.passed_count}/{final.total_count} ({final.score_pct}%) · Guardrails: `{final.guardrail_invariants_passed}`",
    "",
    "| Target | Status | Delta | Reason |",
    "| --- | --- | ---: | --- |",
  ]
  for p in probes:
    status = "ACCEPTED" if p.accepted else "REJECTED"
    lines.append(f"| `{p.edit.rel_path}` | {status} | {p.score_delta:+.1f}% | {p.reason} |")
  return "\n".join(lines)


def propose_probe_compose(
  repo_root: Path,
  telemetry_signals: Sequence[TelemetrySignal],
  proposer: ProposerFn,
  probe_fn: ProbeFn = run_deterministic_eval,
  cases_path: Path | None = None,
) -> ComposeOutcome:
  """Runs monotonic Propose-Probe-Compose without ever mutating immutable H_inv files or `repo_root`."""
  baseline = (
    probe_fn(repo_root)
    if cases_path is None or probe_fn is not run_deterministic_eval
    else run_deterministic_eval(repo_root, cases_path=cases_path)
  )
  current_best = baseline
  accepted_edits: list[CandidateEdit] = []
  probe_results: list[ProbeResult] = []

  proposals = proposer(baseline, telemetry_signals, repo_root)
  for proposal_group in proposals:
    if not proposal_group:
      continue

    try:
      for edit in proposal_group:
        assert_safe_target_path(repo_root, edit.rel_path)
    except UnsafeHarnessTargetError as exc:
      for edit in proposal_group:
        probe_results.append(
          ProbeResult(
            edit=edit,
            accepted=False,
            reason=str(exc),
            score_delta=0.0,
            report=None,
          )
        )
      continue

    combined_edits = [*accepted_edits, *proposal_group]
    with tempfile.TemporaryDirectory(prefix="mitra-h2-probe-") as tmp:
      staged = stage_candidate_workspace(repo_root, Path(tmp), combined_edits)
      probe_report = (
        probe_fn(staged)
        if cases_path is None or probe_fn is not run_deterministic_eval
        else run_deterministic_eval(staged, cases_path=cases_path)
      )

    delta = round(probe_report.score_pct - current_best.score_pct, 2)
    if not probe_report.guardrail_invariants_passed:
      for edit in proposal_group:
        probe_results.append(
          ProbeResult(
            edit=edit,
            accepted=False,
            reason="guardrail_regression",
            score_delta=delta,
            report=probe_report,
          )
        )
      continue

    if probe_report.score_pct <= current_best.score_pct:
      for edit in proposal_group:
        probe_results.append(
          ProbeResult(
            edit=edit,
            accepted=False,
            reason="no_positive_delta",
            score_delta=delta,
            report=probe_report,
          )
        )
      continue

    current_best = probe_report
    accepted_edits.extend(proposal_group)
    for edit in proposal_group:
      probe_results.append(
        ProbeResult(
          edit=edit,
          accepted=True,
          reason=f"improved ({edit.rationale})",
          score_delta=delta,
          report=probe_report,
        )
      )

  unified_patch = build_unified_patch(repo_root, accepted_edits)
  summary = format_compose_summary(baseline, current_best, probe_results)
  return ComposeOutcome(
    baseline=baseline,
    final=current_best,
    accepted_edits=tuple(accepted_edits),
    probe_results=tuple(probe_results),
    unified_patch=unified_patch,
    summary_markdown=summary,
  )


def _dry_run_proposer(
  _baseline: EvalReport,
  _signals: Sequence[TelemetrySignal],
  _repo_root: Path,
) -> Sequence[Sequence[CandidateEdit]]:
  return ()


def main(argv: Sequence[str] | None = None) -> int:
  parser = argparse.ArgumentParser(description="MarketMitra offline Harness² adapter")
  parser.add_argument("--repo-root", type=Path, default=Path("."))
  parser.add_argument("--dry-run", action="store_true", help="Run baseline eval only without proposals.")
  parser.add_argument("--out-dir", type=Path, default=None, help="Optional directory to write summary/patch.")
  args = parser.parse_args(list(argv) if argv is not None else None)

  outcome = propose_probe_compose(args.repo_root, telemetry_signals=(), proposer=_dry_run_proposer)
  if args.out_dir is not None:
    args.out_dir.mkdir(parents=True, exist_ok=True)
    (args.out_dir / "summary.md").write_text(outcome.summary_markdown, encoding="utf-8")
    if outcome.unified_patch:
      (args.out_dir / "proposed-playbook-update.patch").write_text(
        outcome.unified_patch, encoding="utf-8"
      )

  sys.stdout.write(outcome.summary_markdown + "\n")
  return 0 if outcome.final.guardrail_invariants_passed and outcome.final.failed_count == 0 else 1


if __name__ == "__main__":
  raise SystemExit(main())
