# 0097 — Account deactivation and deletion

Date: 2026-12-12 · Status: accepted · Issue #535

## Context

A hosted user could export their data but not leave: no way to pause an account, delete it, or erase what we hold. Hosted
sign-up is open to anyone, and the privacy page said to contact us. The maintainer asked for deactivate, delete (with a
grace period) and delete-now in Settings > Data & Privacy.

## Decision

- **Three actions**, in `POST /api/settings/account`: `deactivate`, `schedule_deletion` (30-day grace) and `delete_now`,
  plus `reactivate`, which ends a deactivation or cancels a scheduled deletion. The user is always the signed-in session
  user: the body never names one (the schema rejects extra fields), a personal access token is refused, and both
  deletions need the typed phrase `DELETE` (the same word the other Danger Zone actions use).
- **State** is one record per paused user in `accountLifecycle` (`_id` = user id): `deactivated` or `pending_deletion` with
  a `deleteAfter` date. No record means active. The rules are pure and tested (`src/lib/account/lifecycle.ts`): a repeated
  request never moves a deletion date; a deactivation never expires.
- **Paused means paused.** Background jobs leave the user out at the query (alert evaluation, analyst sweeps and
  dispatch, agent reflection), a paused user's personal access tokens stop resolving, and the app shows a gate page
  (Reactivate / Delete now / Sign out) instead of the app. A failed lookup shows the app (the jobs and tokens enforce the
  pause separately).
- **Erasure is a registry.** `ERASABLE_COLLECTIONS` lists every per-user collection (all keyed by `userId`); a test scans
  the source for collection names and fails when a new one is in neither that list nor `NOT_PER_USER_COLLECTIONS` (with a
  reason), so a future feature cannot leave data behind. The erase refuses an empty user id, attempts every collection
  even if one fails, and reports failures by name.
- **Order of a deletion:** data, then the Clerk user. If either step fails, a *forced* pending-deletion record already due
  is written, and the daily purge job (`account-purge` workflow, `POST /api/cron/account-purge`) finishes it; a partial
  failure never deletes the sign-in with data behind. A forced record cannot be cancelled (a half-erased account must not
  be reactivated), and the user sees "being deleted" instead of Reactivate.
- **After a completed hosted deletion** the record stays for an hour as a forced marker: a Clerk session token can outlive
  the user for about a minute, and a page loaded in that window would recreate preferences or send a welcome email. The
  layout gate closes the app to it and the purge job sweeps the account once more, then removes the marker. The purge
  re-reads each account right before erasing it, so one who just reactivated is left alone.
- **Self-hosted** has one local user and no sign-in provider: only "Erase all my data" (delete now) is offered.
- Operator events carry counts only, never a user id or content.

## Consequences

- **What "paused" covers:** background jobs (alert evaluation, analyst sweeps and dispatch, queued agent runs, the advisor
  review), personal access tokens, and the app's screens (replaced by the gate). It does **not** block a live browser
  session from calling `/api/*` directly, so a paused user could still use the API from their own signed-in browser; the
  copy says what is paused rather than "everything". Anything created that way during the grace period is erased with the
  account.
- A job's pause filter reads the lifecycle collection each run; if that read fails the job fails with it (it shares the
  database, so it would fail anyway). The excluded-id list grows with paused users, which is small.
- A manual per-user run (`onlyUserId`) bypasses the pause filter on purpose; only the user's own signed-in action starts one.
- Shared rows stay: the shared insight cache (`userId: null`), the system event log and uptime history.
- The 30-day window and the typed phrase are constants, not settings. Backups held outside the app are not touched.
- Deleting is irreversible by design. Tested with unit tests, a fake database and a local server; it was not run against
  a real account (see `docs/POST-PAUSE-CHECKS.md` 4aq).
