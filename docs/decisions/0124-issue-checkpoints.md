# 0124 — Issue checkpoints let any coding agent resume half-finished work

**Status:** accepted (2026-12-31, issue #1019)

## Context
Several coding agents work on this repository, each with its own usage limit. A limit ends a session without warning, so a handoff written
"at the end" is often never written. `HANDOFF.md` and the session log describe the project, not the middle of one issue.

## Decision
One checkpoint per issue, updated before and after each step, written by `scripts/checkpoint.mjs`: phases with status, the next action,
decisions, open questions and failed attempts. It is **one comment on the GitHub issue**, mirrored under the git common directory. A change that cannot be sent is kept and replayed onto the shared copy
later, so an offline agent never replaces it. Text added by hand is preserved. Facts git
can give (branch, uncommitted files, commits, pull request) are read at resume time and never stored as notes. The rule is in `AGENTS.md`.

The repository is public, so only comments by the owner, members and collaborators are read, text that looks like a secret is refused,
`@names` are quoted, and an approval recorded in a checkpoint grants nothing.

## Alternatives
- **A file per issue in the repository:** clutter, stale on every other branch, and it must be committed to be seen.
- **A local file only:** invisible to cloud agents and lost with a worktree.
- **Vendor session memory:** not readable by another provider.
- **Hooks that write automatically:** each tool's hooks differ, and they can record activity but not intent.

## Consequences
Nothing forces an agent to keep it current; the git section still shows what was actually done. Two agents writing within the same seconds can lose one change.
A cloud agent that comments as a bot or app is not trusted, so its checkpoint is ignored. Checkpoints are public and stay on closed issues.
