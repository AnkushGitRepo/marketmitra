---
name: marketmitra-work-an-issue
description: Take a MarketMitra issue from start to closed without stopping for routine approvals, in one pull request. Use when asked to continue, work on issues, fix a bug or build a feature.
---

# Work an issue to closed (MarketMitra)

The rules are in `AGENTS.md` (rule 0 and the Working agreement); this is the procedure. If they differ, `AGENTS.md` wins.

1. **Pick one issue.** The one named, or an open one without `needs-decision`. Finish it before starting another.
2. `npm run checkpoint -- resume N`; if there is none, `start N`. No issue yet: use `marketmitra-new-issue`.
3. **Read the whole issue and its comments**, and list every item. Check each claim in the code; some review claims are wrong.
4. **Sort the items:** can do now, or needs the maintainer. Put the second group in one comment with options and your recommendation.
5. **Do every item in the first group** on the one branch: test first, one commit per logical change, push as you go. No pull request yet.
6. **Review** the whole diff once, fix what is real, and review fixes around auth, stored data, migrations or rate limits again.
7. **Checks, then one pull request** (`marketmitra-pr-checks`) with `Closes #N`. Items left over go to a new follow-up issue first.
8. `gh pr checks <PR> --watch`, fix failures on the same branch, squash merge when green. Do not ask first.
9. Confirm the issue shows closed, delete the local branch, update `main`, and take the next one.

## When to stop and ask

Only for the cases in `AGENTS.md` rule 0. Ask once, with the options and a recommendation, and keep working on what it does not block.

## Report at the end

Issues closed, what is waiting on the maintainer, and what was not verified. Short.
