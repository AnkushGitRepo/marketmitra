# 0129 — One pull request per issue, and no routine approvals

Date: 2027-01-01. Status: accepted (maintainer).

## Context

An agent delivered large issues as a series of small `Part of #N` pull requests (#1148 to #1163). Hours of work closed nothing, and the
maintainer had to confirm each pull request.

## Decision

- One branch and one pull request per issue, which closes it. Items that cannot be done without a decision move to a follow-up issue.
- Agents run the whole loop, including the squash merge on green checks, without asking. They stop only for the maintainer's decisions and for
  deploys, production migrations, releases, secrets and destructive steps.

## Consequences

Pull requests for large issues are bigger and harder to review, so they keep one logical change per commit. This replaces the narrower merge
approval (fixes to issues the maintainer reported). The safety rules do not change.
