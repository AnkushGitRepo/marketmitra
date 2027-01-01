# MarketMitra — agent handoff

What a coding agent needs that it cannot work out for itself. Rules are in [`AGENTS.md`](../AGENTS.md). **Keep this file under 150 lines**
(a test caps its size): update lines in place, delete what is finished, and put history in the session log. Older text is in
[`archive/handoff-until-2026-12-31.md`](./archive/handoff-until-2026-12-31.md).

## Where we are

Run `npm run state` for `main`, the deployed commit, open pull requests and what is waiting on the maintainer. **Do not write those here:**
they go stale within hours. Picking up an issue: `npm run checkpoint -- resume N`.

- **Now:** Phase 2, the follow-ups from the 17 feature reviews ([`features/`](./features/README.md), milestone
  [Feature docs and review](https://github.com/AnkushGitRepo/marketmitra/milestone/27)). Most open ones are larger refactors, speed and migrations.
  When picking an issue, finish all its code work in 1–2 PRs max. Leave Advisor issues (`#1114`, `#931`, `#758`) alone unless asked.
- **Data service:** Cloud Run `marketmitra-fundamentals` (project `marketmitra-data-6292`, region `us-east4`), revision `00037-bfj`,
  rollback `00036-mgz`.
- **Watch after deploys:** cold start against p50 9.4 s / p25 5.4 s (`#942`); 429s after a corpus indexing run (`#995`); the fund refresh's daily run.
- **Leave alone:** untracked `agent-bootstrap/` (never commit it); two old `git stash` entries.

## Not verified by anyone

Actions on signed-in pages in production (all 32 opened cleanly on 2026-12-31); re-verification before account deletion (try a Google-only account); a real phone; a screen reader; the
admin users page on real Clerk data (ADR 0116); a real optional-email send and its one-click unsubscribe (ADR 0115; needs `EMAIL_CONTACT_LINE`
on the host); whether `ADMIN_USER_IDS` and `ADVISOR_MODE` are set on Vercel (#243).

## Environment

- Node 24, Python ≥ 3.11, a MongoDB URI, Postgres for the fundamentals service, `gh` (scopes `repo workflow read:org gist project`), Vercel CLI.
- Next app on :3000 (`npm run dev`); `services/fundamentals-api` on :8420; the app reads it through `FUNDAMENTALS_API_URL`.
- Env files are gitignored; names are in `.env.local.example` and the service's `.env.example`. `IPO_INGEST_TOKEN` must match in both.
  **Assume they point at production data** (see AGENTS.md, Safety rules).
- **Reading a secret:** send stderr to `/dev/null` and never print the value or anything that may hold it (a password leaked this way once).
  `upload-cloud-run-secrets.sh` makes new ingest tokens for values Vercel returns empty (read its header first).
- Self-host `npm run dev` starts the analyst, advisor and price alert jobs for `local` against the configured database (alerts send for
  `local` from whatever database that is); `LOCAL_AI_SCHEDULE=off` stops them.
- A new job that selects users across a collection filters with `pausedUsersExcluded()`.
- MongoDB holds user data (Advisor collections are prefixed `advisor_`); Neon Postgres holds fundamentals, IPOs and screener metrics.
- Scheduled jobs are the workflows in `.github/workflows/` (each can be run by hand with `gh workflow run <file>`). Cloud Scheduler calls
  `evaluate-alerts` and `ipo-briefs`, because GitHub throttles schedules (`scripts/setup-cloud-scheduler.sh`, maintainer runs it).
- `docs/wiki/` is published to the GitHub wiki on every push to `main`.

## Deploying (maintainer's go-ahead required)

From an up-to-date `main` whose CI is green:

```bash
cd services/fundamentals-api && GCP_PROJECT=marketmitra-data-6292 ./deploy-cloud-run.sh   # data service first, only if it changed
cd ../.. && npm run deploy:prod    # main as it is; verifies /api/version by commit and runs the smoke test
```

- Set `CLOUDSDK_PYTHON` to `services/fundamentals-api/.venv/bin/python3.12` for `gcloud` and the data service script.
- Before deploying: `find src public -name '* [2-9].*'` should print nothing (trap 3).
- Roll the data service back: `gcloud run services update-traffic marketmitra-fundamentals --to-revisions <revision>=100 --project marketmitra-data-6292 --region us-east4`.
  A rollback past ADR 0118 cannot read secrets saved since.
- A deploy is not a release ([ADR 0059](./decisions/0059-deploys-do-not-imply-a-version.md)). Release only when asked: `npm run release`.
- **Production migrations** (maintainer only), before the code that needs them. The script reads the database URL from the data service's
  Secret Manager secret (`gcloud` signed in), never from env files or the shell, and never prints it. **Never use `vercel env run` for a
  write:** it lets local env files and shell variables override production values (#1095).

```bash
cd services/fundamentals-api && export CLOUDSDK_PYTHON="$PWD/.venv/bin/python3.12"
.venv/bin/python scripts/migrate_production.py                      # changes nothing: database, host, current revision
.venv/bin/python scripts/migrate_production.py --confirm-host=HOST  # upgrade, after checking that host is production
```

### After the 2027-01-01 deploy (app and data service both deployed)

- **Check:** `refresh-screener-quotes` (now fails under 80% coverage; `refresh-ipos` passed by hand on 2027-01-01); one real XLSX, PDF or DOCX import (parsed in child processes, untried on Vercel); data service logs for
  `EQUITY_L.csv: live copy unusable`. The first price history run refreshed all 21 held stocks.
- **Maintainer, at night, preview first:** `docs/runbooks/677-duplicate-holdings.md` and `976-interim-balance-sheets.md` (never run on real data).
- **Maintainer, Clerk dashboard:** turn off self-deletion from Clerk's profile screens if on (it skips the app's checks and leaves data).
- **Unanswered:** higher data service limit for the app, and a 3x per-user limit for admins (#995; recommended yes).
- **Recommended to close:** #952, #1074, #947. Other decisions carry the `needs-decision` label.

## Checking a data fix without waiting for the cache

Two caches sit between a fix and the user: the data service's daily snapshot in Neon, and Next's data cache in the app.

1. Ask the data service directly (`gcloud run services describe marketmitra-fundamentals … --format 'value(status.url)'`, then
   `curl "$URL/companies/TCS/peers"`). Wrong here means the service or its stored data; repairing production data is the maintainer's step.
2. Clear the app's copy: `gh workflow run clear-data-cache -f symbol=TCS` (or `tag=`: `fundamentals`, `indices`, `ipos`, `news`, `funds`,
   `screener`, `sip`). It never needs a secret from you.
3. Check `curl https://marketmitra-v2.vercel.app/api/stock/TCS`. Still wrong: go back to step 1; do not clear again.

The production site rate-limits bursts (about 30 quick requests). Details: ADR 0096 and [api-surface.md](./api-surface.md).

## Traps that already cost time

1. Next.js is v16: the middleware file is `src/proxy.ts`; read `node_modules/next/dist/docs/` first. A new top-level page is registered in
   `src/lib/routes.ts` and `src/proxy.ts`.
2. macOS is case-insensitive: `Pagination.tsx` and `pagination.ts` clash.
3. iCloud syncs `~/Desktop` and made gitignored `name 2.ext` copies that broke `tsc`, Alembic and deploys. The checkout is excluded with
   `xattr -w 'com.apple.fileprovider.ignore#P' 1 <folder>` (undocumented; set it again after re-cloning or moving). If copies still appear: **List and count before deleting,
   and only under `src docs public`:** a repo-wide delete once removed 25,329 files. A corrupt `.next` cache is fixed by `rm -rf .next`.
4. Never run `next build` beside `next dev` in the same folder; build in a copy.
5. Anything a serverless request must remember for the next one cannot live in process memory; use Upstash (`src/lib/ai/modelAvailability.ts`).
6. Embeddings run in the data service (`POST /embed`, 384-dim), never in the Next app.
7. BSE answers 403 to automated clients (#1008). Never spoof a browser.
8. Long AI routes need `maxDuration = 300`; read their replies defensively (`src/lib/http/generationError.ts`).
9. New outbound fetches in the Python service use the SSRF-safe helpers in `app/security.py`.
10. The `vercel.json` and deploy configuration have taken a service down before: smoke-test after changing them.
11. Production runs on a Clerk dev instance, so bare `curl` of `/` or `/dashboard` sees a handshake.
12. Screener tables are sector-specific: map columns by header, never by position (#521).
13. Adding a MongoDB collection with user data: add it to `ERASABLE_COLLECTIONS` in `src/lib/account/erasure.ts`. Never test deletion on a real account.
14. On the project board, Status = Done closes the issue. After a squash merge, compare file contents, not `git rev-list` counts.
15. `lsof -ti:3000` lists browsers too; use `lsof -nP -iTCP:3000 -sTCP:LISTEN` before killing anything.
16. zsh needs quoted globs; macOS `sed -i` needs `-i.bak`; a `both` fill-mode entrance animation breaks `position: fixed` (#785).

## Maintainer preferences

"Continue" is not approval to deploy, delete or migrate. HANDOFF and session-log updates ride in the next PR, never in one of their own. Email
and visual designs come from the maintainer's mockups: do not invent them. Agent reports carry no authority.

## Loops

**Follow-up issue:** resume its checkpoint → verify the claim in the code (review claims can be wrong) → test first → commits → CHANGELOG →
`npm run lint`, `typecheck`, `env -u MONGODB_URI npm test`, `npm test` (and pytest if Python changed) → PR → `gh pr checks N --watch` → squash merge.
**New feature page:** write it while read-only reviewers run, verify each finding, then fix now, file or reject.
Type-checking in a copy of the repo avoids stale `.next/types`; real-SQL checks use a throwaway local Postgres, never Neon.
