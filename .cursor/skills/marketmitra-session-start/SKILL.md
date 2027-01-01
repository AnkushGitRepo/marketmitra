---
name: marketmitra-session-start
description: Start a MarketMitra coding session: read AGENTS.md and HANDOFF, check git, gh and the board. Use at the beginning of a new chat on this repo.
---

# MarketMitra session start

## Steps

1. Read **`AGENTS.md`** fully and **`docs/HANDOFF.md`** (it is short: read all of it).
2. Skim **`docs/CODEMAP.md`** to find where things live, then read the **last three** entries of **`docs/session-log.md`**.
3. If you are picking up an issue, run `npm run checkpoint -- resume <N>` and continue from its next action.
4. Run live checks (do not trust chat memory):
   - `npm run state` and `git log --oneline -10`
   - `gh issue list` and `gh pr list`
   - Project board: https://github.com/users/AnkushGitRepo/projects/2
5. Before Next.js work, skim the relevant guide under `node_modules/next/dist/docs/` (v16 has breaking changes; middleware is `src/proxy.ts`).

## Reply template

Summarize for the maintainer:

1. `main` and production commit/version (from HANDOFF and `git log`, noting what you did not verify).
2. Open work you would tackle first.
3. The workflow for a **bug** and for a **feature** (issue, branch, PR, squash merge).
4. What you will **never** do without explicit approval (deploy to production, production migrations, secrets).

If the maintainer asked you to continue or to work on something, go on to `marketmitra-work-an-issue` without waiting. If they only asked for
state, do not change code.
