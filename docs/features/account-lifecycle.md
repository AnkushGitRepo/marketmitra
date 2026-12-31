# Account lifecycle

## 1. Summary and status table

The account lifecycle lets a user pause their account, schedule its deletion with a grace period, or erase it at once. It lives on the Data and Privacy tab of Settings (`/settings`, Data panel, `AccountPanel`), and on the gate page that replaces the app for a paused account. The rules are decided in ADR 0097 (issue #535).

Three things on this surface need special care, and this page covers them:

- **Three actions, one record.** `POST /api/settings/account` takes `deactivate`, `reactivate`, `schedule_deletion` (30-day grace) and `delete_now`. A paused account has one record in `accountLifecycle`. No record means active.
- **Erasure is a registry.** Every per-user collection is listed once, with what the data export does with it, in `userDataRegistry.ts` (48 collections, plus the `mitraFiles` GridFS bucket, [0123](../decisions/0123-data-export-derived-from-the-erasure-registry.md)). `ERASABLE_COLLECTIONS` is derived from it. A test fails when the source opens a collection that is in neither the registry nor `NOT_PER_USER_COLLECTIONS`. Erasure runs every collection, reports failures by name, and a failed hosted deletion is finished by a daily purge job.
- **Paused means paused, for some surfaces only.** Alert evaluation, analyst sweeps, queued agent runs, the advisor journal and personal access tokens skip a paused user. The app screens show a gate instead. The scheduled email digests do not skip a paused user (section 12).

| Item | Value |
| --- | --- |
| Owner area | Domain: `src/lib/account/` (`lifecycle.ts` pure rules, `lifecycleStore.ts` MongoDB record and pause helpers, `userDataRegistry.ts` collection registry, `erasure.ts` erase, `service.ts` action and purge orchestration, `deps.ts` real dependencies, five `*.test.ts` files). Routes: `src/app/api/settings/account/route.ts`, `src/app/api/settings/export/route.ts`, `src/app/api/cron/account-purge/route.ts`. Job: `.github/workflows/account-purge.yml`. UI: `src/components/account/` (`AccountPanel.tsx`, `AccountGate.tsx`, `useAccountActions.ts`, `copy.ts`, two CSS modules). Mounted by `src/components/settings/DataPanel.tsx:107`, and by the `(app)` layout guard `src/app/(app)/layout.tsx:21-31`. Pause check for tokens: `src/lib/currentUserId.ts:26-38`. Privacy wording: `src/app/privacy/page.tsx:72-78`. |
| ADRs | [0097](../decisions/0097-account-deactivation-and-deletion.md) (deactivation and deletion). Related: [0010](../decisions/0010-deployment-mode-gate.md) (deployment mode, self-host `local` user), [0053](../decisions/0053-personal-access-tokens.md) (tokens), [0115](../decisions/0115-opt-in-mailings.md) (opt-in mailings, the audience this page flags). Full list in section 14. |
| Issue | [#737](https://github.com/AnkushGitRepo/marketmitra/issues/737) (documentation). Earlier build issue #535. |
| Last reviewed | 2026-12-25, read from code. No tests were run, no database or network calls were made, and no `.env` file was read. `public/openapi.json` was compared by path and method, and by the response codes and description text. The test files were identified by name and by the registry test's scan logic, but their bodies were not read in full. Production data, Clerk dashboard settings and the live cron runs were not inspected. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Deactivate and reactivate (hosted) | Built. Deactivation never expires. |
| Delete in 30 days (hosted), cancel by reactivating | Built. Grace is 30 days (`GRACE_PERIOD_DAYS`, `lifecycle.ts:9`). |
| Forced (locked) deletion after an erasure has started | Built. Cannot be cancelled. |
| Delete now (hosted, typed `DELETE`) | Built. Needs a sign-in verified in the last 10 minutes (ADR 0121). |
| Erase all data (self-host, delete now) | Built. The only action on a self-host install. |
| Daily purge of due accounts (`account-purge` workflow) | Built. 25 accounts per run, no new erasure after 80 s of the 120 s run (#771). A failed account backs off (one hour, doubling, at most a day) and is never given up. |
| One-hour "being deleted" marker after a hosted deletion | Built. Removed by the next daily purge run, not after one hour (section 12). |
| Pause for background jobs (alerts, analysts, agents, advisor journal, tokens) | Built. |
| Pause for scheduled email digests and mailings | **Not built.** Paused users still receive them (section 12). |
| Pause for API calls from a live browser session | **Not built** (by design, ADR 0097 consequences). Only personal access tokens are refused. |
| Deletion emails (hosted): scheduled, cancelled, reminder, completed | Built (ADR 0128). |
| Audit record of who deleted what and when | **Not built.** Only counts go to the operator event log (section 11). |
| Data export of every user collection | Built. Secrets, the derived search index and bookkeeping are left out by design (section 13). |

## 2. Goals and non-goals

Goals (as implemented):

- A user can stop using the app without losing data, and come back with one press (deactivate, reactivate).
- A user can delete everything with a 30-day window to change their mind (`schedule_deletion`), or at once (`delete_now`).
- A deletion that fails part way is finished, never abandoned with data behind a sign-in, and never recreated by a lingering session (`service.ts:122-147`).
- No user id is taken from the request body. The owner is the session user, or `local` on self-host (`route.ts:19`, `currentUserId.ts:19-22`).
- Operator logs carry counts and collection names only, never a user id or content (`service.ts:83`, `service.ts:126-130`).

Non-goals (as implemented today):

- No export or erase of backups held outside the app (ADR 0097).
- No email for deactivating or for reactivating a deactivated account.
- No restore after a completed erasure.
- No per-user audit log (section 11).
- No removal of shared rows: the shared insight cache (`userId: null`), the system event log and uptime history (ADR 0097 consequences).

## 3. User flows

**Deactivate (hosted).** Settings, Data and Privacy, "Deactivate my account", then "Yes, deactivate" (`AccountPanel.tsx:88-92`). The server writes the record with `status: deactivated` and no `deleteAfter`. The page reloads into the gate (`AccountPanel.tsx:41`, `layout.tsx:25-31`). Copy: "Nothing is deleted" (`copy.ts:7`).

**Reactivate.** On the gate page, "Reactivate my account" or "Cancel deletion and reactivate" (`AccountGate.tsx:60-61`). The record is removed, and the app renders again. Reactivating a forced record is refused with 409 (`lifecycle.ts:52-54`).

**Schedule deletion in 30 days.** Settings, "Delete in 30 days", then the dialog and the typed word `DELETE` (`AccountPanel.tsx:120-130`). Clerk then asks the user to verify it is them, if they have not in the last 10 minutes. The account is paused now. The record gets `deleteAfter` = now plus 30 days. A repeated request is refused with 409, so the date never moves (`lifecycle.ts:63`).

**Delete now (hosted).** Settings, "Delete my account now", or the same button on the gate page, then the typed `DELETE`, then a final "Are you sure?" screen that lists what is erased (`DeleteNowDialogs.tsx`, #783), then Clerk's verification. The erasure runs in the request (section 11). On success the browser goes to the public page `/account-deleted`. On failure the user sees the "we will retry" message.

**Erase all data (self-host).** Settings, "Erase all data on this install?" (`copy.ts:23-29`). There is no sign-in and no gate. Any other action returns 400 (`service.ts:97-99`).

**Export before leaving.** Settings, Data and Privacy, Export. The export link is `/api/settings/export` (section 5). The panel text says "Export your data first if you might want it" (`AccountPanel.tsx:50`).

## 4. Architecture

Component view. Solid lines are code paths. Dashed lines are calls from the browser.

```mermaid
flowchart LR
  Browser["Browser"]

  subgraph UI["Settings and gate UI"]
    DataPanel["DataPanel (Data and Privacy tab)"]
    AccPanel["AccountPanel"]
    Gate["AccountGate (replaces the app)"]
    Hook["useAccountActions"]
    Copy["copy.ts (wording)"]
  end

  subgraph Guards["Pause guards"]
    Layout["(app) layout.tsx (reads lifecycle, shows gate)"]
    Pat["currentUserId.ts (PAT path only)"]
    Jobs["Background queries (pausedUsersExcluded)"]
  end

  subgraph Routes["API routes"]
    RAcc["/api/settings/account GET, POST"]
    RExp["/api/settings/export GET"]
    RCron["/api/cron/account-purge GET, POST"]
  end

  subgraph Domain["src/lib/account"]
    Svc["service.ts (applyAccountAction, purgeDueAccounts)"]
    Life["lifecycle.ts (nextState, schema, pure rules)"]
    Store["lifecycleStore.ts (accountLifecycle)"]
    Eras["erasure.ts (eraseUserData)"]
    Reg["userDataRegistry.ts (collections and export disposition)"]
    Exp["settings/exportSources.ts, exportData.ts (loaders, streamed JSON)"]
    Deps["deps.ts (real dependencies)"]
  end

  Clerk["Clerk user (hosted only)"]
  Events["logEvent (system event log)"]
  Cron["GitHub Actions account-purge (daily 02:17 UTC)"]
  Mailings["Mailing jobs (digest, whats-new, Mitra summary)"]
  DB[("MongoDB, per-user collections")]

  Browser --> DataPanel
  DataPanel --> AccPanel
  AccPanel --> Hook
  Gate --> Hook
  AccPanel --> Copy
  Gate --> Copy
  Hook -.->|"GET, POST"| RAcc
  DataPanel -.->|"link"| RExp
  Browser --> Layout
  Layout --> Store
  Layout --> Gate

  RAcc --> Svc
  RExp --> Exp
  Exp --> Reg
  Exp --> DB
  Eras --> Reg
  Svc --> Life
  Svc --> Store
  Svc --> Eras
  Svc --> Deps
  Deps --> Store
  Deps --> Eras
  Deps --> Clerk
  Deps --> Events
  Eras --> DB
  Store --> DB

  Cron -->|"POST with bearer"| RCron
  RCron --> Svc

  Pat --> Store
  Jobs --> Store
  Mailings -.->|"not filtered (section 12)"| DB
```

Main-request sequence: deactivate, then reactivate.

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as POST api settings account
  participant S as applyAccountAction
  participant L as accountLifecycle
  participant G as App layout

  U->>A: action deactivate
  A->>S: userId from session, body validated
  S->>L: read current record
  L-->>S: none (active)
  S->>L: write status deactivated, no deleteAfter
  S-->>A: ok, status deactivated
  A-->>U: 200 JSON, page reloads
  U->>G: load any app page
  G->>L: read record
  L-->>G: deactivated
  G-->>U: gate page (no app)
  U->>A: action reactivate
  S->>L: read current record
  S->>L: delete record
  A-->>U: 200 status active
  U->>G: reload, app renders
```

Sequence: schedule a deletion, then the daily purge.

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as POST api settings account
  participant S as applyAccountAction
  participant L as accountLifecycle
  participant C as GitHub Actions cron
  participant P as POST api cron account-purge
  participant E as eraseEverything
  participant K as Clerk

  U->>A: schedule_deletion, confirm DELETE
  Note over U,A: hosted, unless verified in the last 10 minutes: 403, Clerk modal, same request again (ADR 0121)
  A->>S: validated body
  S->>L: write pending_deletion, deleteAfter = now plus 30 days
  A-->>U: 200 days left, deleteAfter
  Note over L: Grace period, 30 days, user may reactivate
  C->>P: daily 02:17 UTC, bearer CRON_SECRET
  P->>S: purgeDueAccounts, limit 25
  S->>L: list pending records with deleteAfter at or before now
  loop each due record, not past the 80 second budget
    S->>L: claimForPurge, atomic, marks the record forced if still due
    S->>E: erase data (every registered collection)
    E-->>S: counts, or failed collection names
    S->>K: delete sign-in (hosted, 404 counts as done)
    S->>L: clear record, or record attempts and next attempt time on failure
  end
  P-->>C: 200 counts only
```

Sequence: delete now (hosted), with the partial-failure path.

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as POST api settings account
  participant S as applyAccountAction
  participant L as accountLifecycle
  participant E as eraseEverything
  participant K as Clerk
  participant O as Event log

  U->>A: delete_now, confirm DELETE
  Note over U,A: hosted, unless verified in the last 10 minutes: 403, Clerk modal, same request again (ADR 0121)
  A->>S: validated body, session user
  S->>L: read current record
  S->>E: erase data (Promise.allSettled over all collections)
  alt every collection erased
    E->>K: delete sign-in
    alt sign-in deleted
      S->>L: write tombstone, forced, deleteAfter = now plus 1 hour
      S->>O: info, documents erased count
      A-->>U: 200 status deleted, erased count
    else sign-in failed
      S->>L: write forced retry, deleteAfter = now
      S->>O: warn, sign-in account
      A-->>U: 500 "we will retry automatically"
    end
  else a collection failed
    S->>L: write forced retry, deleteAfter = now
    S->>O: warn, names of failed collections
    A-->>U: 500 "we will retry automatically"
  end
```

State diagram of the account states. The record is absent for an active account.

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Deactivated : deactivate
  Deactivated --> Active : reactivate (clears record)
  Active --> PendingDeletion : schedule_deletion (deleteAfter = now plus 30 days)
  PendingDeletion --> Active : reactivate (not forced)
  PendingDeletion --> Forced : erasure started or failed (deleteAfter = now)
  Deactivated --> Forced : delete_now
  Active --> Forced : delete_now (fails part way)
  PendingDeletion --> Forced : delete_now or purge starts
  PendingDeletion --> Erased : purge due, data and sign-in erased
  Forced --> Tombstone : hosted delete completed (deleteAfter = now plus 1 hour)
  Forced --> Erased : purge finishes the retry
  Tombstone --> Erased : next daily purge after the hour (record cleared)
  Erased --> [*]
  Active --> Erased : delete_now completes (self-host, record cleared)
```

**Emails (ADR 0128, hosted only).** Scheduling and cancelling a deletion email the user from the request (`service.ts`). The daily job sends one reminder 7 days or fewer before the date (`reminders.ts`). After an erasure and sign-in removal complete, one confirmation goes to the address read beforehand. Wording is in `notices.ts`, delivery in `mailer.ts`. A failed send never changes the outcome of the action.

## 5. Domain rules

Constants (`src/lib/account/lifecycle.ts`):

| Name | Value | Meaning |
| --- | --- | --- |
| `GRACE_PERIOD_DAYS` | 30 | Days between `schedule_deletion` and the purge being due (`:9`). |
| `TOMBSTONE_MS` | 1 hour | How long the forced marker outlives a completed hosted deletion (`:14`). |
| `CONFIRM_PHRASE` | `DELETE` | Imported from `src/lib/settings/confirm.ts:3`. Same word as the other Danger Zone actions. |
| Reminder | 7 days or fewer before the date, once; up to 100 per run; none started after 90 seconds | `src/lib/account/reminders.ts` |
| Account email limit | 6 per user per hour (`accountEmail`); the completion email is exempt | `src/lib/rateLimit.ts`, `mailer.ts` |
| Purge batch | 25 accounts per run | `src/app/api/cron/account-purge/route.ts:13`. |
| Purge retry | First retry after one hour, doubling per failure, at most one day (`retryDelayMs`). Never-tried accounts run first (#771) | `src/lib/account/lifecycle.ts`, `lifecycleStore.ts` |
| Purge time budget | No new erasure starts after 80 seconds of the 120-second route limit (`PURGE_BUDGET_MS`) | `src/lib/account/service.ts` |

Transition rules (`nextState`, `lifecycle.ts:51-70`):

- A forced record refuses every action except `delete_now` with 409 (`:52-54`).
- `deactivate` is refused when already deactivated, or when a deletion is scheduled (409, with the reason text).
- `schedule_deletion` is refused when a deletion is already scheduled (409). A repeated request never moves the date.
- `reactivate` clears any record. With no record it is refused with 409 ("already active").
- `delete_now` has no stored state. It always erases (`service.ts:122`).

Other pure helpers:

- `isPurgeDue` is true only for `pending_deletion` with `deleteAfter` at or before now (`:78-80`). A deactivation is never due.
- `daysUntilDeletion` rounds up, so the last day still reads 1 (`:83-86`).
- `excludePausedFilter` returns `{ userId: { $nin: [...] } }`, or an empty object when nobody is paused (`:92-94`).

Schema (`accountActionSchema`, `lifecycle.ts:96-107`): a strict discriminated union. `deactivate` and `reactivate` take no other field. `schedule_deletion` and `delete_now` require `confirm` after trimming, equal to `DELETE` (the error text is `type DELETE to confirm`). Any extra field is rejected, so no user id can be passed in.

Account status view (`getAccountStatus`, `service.ts:50-59`): returns `status` (`active`, `deactivated` or `pending_deletion`), `hosted`, `locked` (forced), `daysUntilDeletion` and `deleteAfter`. The browser uses it to pick the panel text.

Erasure rules (`eraseUserData`): refuses an empty user id; runs every collection with `deleteMany({ userId })` in parallel through `Promise.allSettled`; GridFS files are found by `metadata.userId`, and chunks are removed before their file records; a failure is collected and thrown as `ErasureIncompleteError` with the names; the report carries counts per collection and a total.

Registry: 48 collections in `USER_DATA` (`userDataRegistry.ts`), grouped as portfolio and money, watching and alerting, analysts, notes and research, Mitra, advisor, settings and keys, mailing log, and usage. `NOT_PER_USER_COLLECTIONS` (`erasure.ts`) lists five with a reason: `costControls`, `systemEvents`, `systemUptimeDays`, `web_provider_state`, `accountLifecycle`. `agentRuns` is marked `retired`: no code writes it since [ADR 0122](../decisions/0122-remove-multi-agent-runs.md), and stored documents are still erased and exported.

## 6. API reference (checked against `public/openapi.json`)

| Method and path | Auth | Purpose | Responses in code | OpenAPI |
| --- | --- | --- | --- | --- |
| GET `/api/settings/account` | Session cookie (`allowPat: false`) | Account status view | 200, 401 (no 500 path: a store read failure is not caught, `route.ts:22-27`) | 200, 401. Agrees. |
| POST `/api/settings/account` | Session cookie; deletions also need a recent sign-in on hosted (ADR 0121) | Run one action | 200, 400 (bad JSON or schema), 401, 403 (verify again, `clerk_error`), 409 (state), 500 (erase incomplete) | 200, 400, 401, 403, 409, 500. |
| GET `/api/settings/export` | Session cookie | One streamed JSON download of the user's data | 200 attachment, 401, 429, 500 | 200, 401, 429, 500. Agrees. |
| GET and POST `/api/cron/account-purge` | Bearer `CRON_SECRET` | Purge due accounts, counts only | 200, 401, 503 (secret unset) | **Only POST is listed.** The route exports `GET` as well (`route.ts:22-23`). Disagreement. |

Disagreements to fix in a follow-up (not changed here):

1. `openapi.json` omits the `GET` method on `/api/cron/account-purge` (section 6 table).
2. `GET /api/settings/account` can return 500 when the lifecycle read fails, but the spec lists only 200 and 401.

Export (`GET /api/settings/export`, [0123](../decisions/0123-data-export-derived-from-the-erasure-registry.md)): session check, then the `export` rate limit (5 per user per hour), then the plain sections are loaded together (a failure is a 500). The response is compact JSON written in pieces: conversations with their messages (read 20 conversations per query), then uploaded files (base64, one at a time). A failure at that stage breaks the download. The top-level fields are `app`, `version` (1), `exportedAt`, `note`, one field per `exported` registry entry, and `files`. No field name matches `key|secret|token|hash|webhook` and no `userId` is written. The file name is `marketmitra-export-YYYY-MM-DD.json`. The response is `no-store`.

```mermaid
sequenceDiagram
  participant B as Browser
  participant R as /api/settings/export
  participant S as exportSources
  participant DB as MongoDB
  B->>R: GET
  R->>R: session, then rate limit
  R->>S: load sections, list conversations and files
  S->>DB: find by userId, once per exported collection
  R-->>B: 200, header and sections
  loop 20 conversations per query
    S->>DB: find messages by userId and conversation ids
    R-->>B: conversations
  end
  loop each file
    S->>DB: read bytes
    R-->>B: file as base64
  end
```

## 7. Data model

**`accountLifecycle`** (`lifecycleStore.ts:8-17`). One document per paused user, with `_id` equal to the user id.

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | string | The user id. Gives one record per user. |
| `status` | `deactivated` or `pending_deletion` | |
| `requestedAt` | Date | Set on every write, including forced retries and tombstones. |
| `deleteAfter` | Date or null | Null for a deactivation. Set for a pending deletion and a tombstone. |
| `forced` | boolean | Written as `true` or `false`. Read back as `forced: true` only when true. |
| `reminderSentAt` | Date, optional | Set when the reminder is claimed; removed if the send fails. |

Queries in code: lookup by `_id` (`get`, `isUserPaused`), `find({ status: 'pending_deletion', deleteAfter: { $lte: now }, nextAttemptAt not set or at or before now })`, sorted by `nextAttemptAt` then `deleteAfter`, with a limit (`listPurgeDue`, `lifecycleStore.ts`; changed in #771), and a projection of every `_id` for the paused-user list (`listPausedUserIds`, `:58-61`). **Indexes are not declared in these files. Whether a `status` and `deleteAfter` index exists was not verified.**

**Per-user data.** All 48 registry collections, the GridFS bucket and their fields are described in `docs/features/*.md` and the ADRs for each feature. This page does not repeat them. The list of what erasure removes is section 5.

## 8. External dependencies and channels

- **Clerk** (hosted only). `deleteClerkUser` loads `@clerk/nextjs/server` and calls `users.deleteUser`. A 404 counts as done (`deps.ts:10-20`). The Clerk secret key is read by the Clerk SDK; its variable name is not in the files read for this page.
- **Resend**, through `sendHtmlEmail`: the account emails, subject to the email kill switch and daily cap. The address comes from Clerk (`lookupClerkRecipient`).
- **MongoDB** (`getDb`). Every erasure, record write and pause query. Names: `MONGODB_URI`, `MONGODB_DB`.
- **System event log** (`logEvent`, source `account`). Best effort; a failure is swallowed so it cannot turn a finished deletion into an error (`deps.ts:30-36`).
- **GitHub Actions** (`account-purge.yml`). Daily at 02:17 UTC, and by hand. It calls the purge endpoint over HTTPS with a bearer token and does not touch the repository (`permissions: {}`).
- **Mailings** (`src/lib/mailings/job.ts`, digest, what's-new, Mitra summary and promo). Since #737 the audience comes from `mailingAudience`, which removes every paused user (`audienceQuery.ts`, `audience.ts`).

## 9. Configuration (variable names only)

| Name | Where | Used for |
| --- | --- | --- |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | App, `isHosted()` | Hosted or self-host. Decides whether deactivation exists and whether Clerk is called. |
| `CRON_SECRET` | App (Vercel) and the GitHub repo secret of the same name | Bearer for `POST` and `GET /api/cron/account-purge`. Unset gives 503. The workflow fails early if the repo secret is empty. |
| `ACCOUNT_PURGE_URL` | GitHub repo variable (optional) | Overrides the purge URL. Default is the production URL in the workflow (`account-purge.yml:32`). |
| `MONGODB_URI`, `MONGODB_DB` | App | Database. |
| `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO`, `RESEND_API_KEY` | App | Mailings and the self-host recipient (`src/lib/mailings/job.ts:31-33`). Not otherwise traced here. |

The 30-day window, the one-hour marker, the batch size of 25 and the `DELETE` word are constants, not settings (ADR 0097 consequences).

## 10. Hosted vs self-host behaviour

| Behaviour | Hosted | Self-host |
| --- | --- | --- |
| Owner | Clerk session user (or a PAT for reads, which cannot reach this route) | Always `local` (`currentUserId.ts:19-22`) |
| Deactivate, schedule deletion | Allowed | Refused, 400 (`service.ts:97-99`) |
| Delete now | Erases data, then deletes the Clerk user, then writes a one-hour tombstone | Erases data and clears the record. No Clerk call (`service.ts:86`, `:142-143`). Button text "Erase all data on this install?" |
| App gate for a paused account | Shown (`layout.tsx:21-31`) | Never (the layout check requires `isHosted()`) |
| Settings panel | Deactivate, schedule and delete options (`AccountPanel.tsx:82-115`) | Erase-all option only |
| Purge cron | Runs, and removes due hosted accounts and their sign-ins | Runs, but no self-host account is ever scheduled |

## 11. Security and privacy

**Authorisation.** The account owner comes from the session. The body cannot name a user, and extra fields are rejected (`lifecycle.ts:96-107`). A personal access token is refused by the route (`getCurrentUserId({ allowPat: false })`, `route.ts:19`), and `/api/settings` is also on the proxy deny list (`src/proxy.ts:24`). The export route and the account route both refuse a token.

**Re-verification before a deletion (ADR 0121).** On hosted, `delete_now` and `schedule_deletion` need `has({ reverification: 'strict' })` (10 minutes, second factor when the user has one). Otherwise the route answers 403 with Clerk's `clerk_error` and changes nothing; `useReverification` in the browser shows Clerk's modal and repeats the request. The typed word only guards against a mis-click. Self-host has no sign-in, so it is unchanged.

**Partial failure and idempotency.**

- Data is erased first, then the Clerk user (`service.ts:78-94`). The sign-in is never deleted while data is left behind.
- Every collection is attempted even if one fails. The failed names go to the caller and to the event log (`erasure.ts` `eraseUserData`).
- A failed deletion writes a forced record already due (`service.ts:68-74`). The purge job finishes it. A forced record cannot be reactivated, and the user is told "being deleted".
- If even the retry record cannot be written, the request still answers cleanly. The user is asked to press delete again (`service.ts:68-74`).
- Running the erase twice is safe: `deleteMany` on an empty set deletes nothing, and a Clerk 404 counts as done.
- Two concurrent `delete_now` requests are not locked. Both run the same idempotent erase. A purge that reads a record as due and then erases it is not atomic with a reactivation (`service.ts:163`). The window is small, and it was not exercised. Since #771 every state change is a conditional write on the record as read (`replaceIfUnchanged`), so a lost race answers 409 and a forced record is never changed by a normal action. Since #737 a purge claims the record atomically first (`claimForPurge`) and `delete_now` writes its forced marker before erasing, so a reactivation can no longer cancel an erase in progress; two concurrent `delete_now` requests are still unlocked but idempotent.

**Audit trail.** There is no per-user audit record. A deletion leaves only (a) the operator event log, which holds the source `account`, a level and a message with counts or collection names, and never a user id (`service.ts:126-130`, `:173-176`), and (b) for a pending deletion, the `requestedAt` and `deleteAfter` fields on the record until the purge clears it.

**What a deletion does not remove.** Backups outside the app. The shared insight cache (`userId: null`). The system event log and uptime history. Data a user shared with another user, if any exists (not checked). Clerk data other than the user record (not checked).

**Export contents and secrets.** Stored AI keys, notification channel secrets and token hashes are never exported. Documents that sit beside credentials are read through an allow-list, and a last filter drops any field named like a credential ([0123](../decisions/0123-data-export-derived-from-the-erasure-registry.md)).

## 12. Failure modes and degradation (and open questions)

**Paused users used to receive scheduled emails (fixed in #737).** The mailing audience was built from the opt-in flag alone, so a deactivated account or one waiting for deletion kept getting the digest, what's-new, Mitra summary and promo mails although the gate copy says they are paused. `mailingAudience` now drops every paused user, with a test on the pure filter. ADR 0097's list of paused jobs should name mailings (note in this section).

**Pending notifications and alerts.** Alerts are not evaluated while paused, because `listActiveAlerts` excludes paused users (`src/lib/alerts/store.ts:114`). Notifications already written stay in the database until erased.

**Background jobs that skip a paused user** (all with `pausedUsersExcluded`): alert evaluation (`alerts/store.ts:114`), analyst sweeps and dispatch (`analysts/store.ts:163`, `:239`, `:258`, `:264`), and the advisor journal (`advisor/journal/store.ts:63`). Each job call adds an extra query, and the list of paused users is read in full every time (`lifecycleStore.ts:58-61`). The ADR says the list stays small. The advisor review cron and the stock and IPO crons were not traced.

**Live browser session (changed in #771, ADR 0120).** A paused user's signed-in browser can still read `/api/*` routes, but the proxy answers API writes and the AI routes with 423 (`src/proxy.ts`, `src/lib/account/pausedGate.ts`). `getCurrentUserId` checks the pause for tokens only (`currentUserId.ts`). Tested by unit tests, not in a browser. The privacy page says "everything is paused and kept" (`src/app/privacy/page.tsx:73`), which says more than the code does.

**The one-hour marker lasts longer than an hour.** After a hosted deletion the tombstone waits one hour (`lifecycle.ts:14`), but only the daily purge removes it (`account-purge.yml:14`). It can remain for up to about a day. The gate text stays "being deleted" for that time, which is accurate. The ADR and `service.ts:134-139` say the record "stays for an hour", which is not the full picture.

**A failed lookup fails open.** If `getLifecycle` throws, the layout shows the app (`layout.tsx:22`). The jobs and tokens still enforce the pause.

**Panel banners may never show.** For a hosted user who is paused, the layout shows the gate and not the Settings page, so the deactivated and pending banners in `AccountPanel.tsx:55-79` are reached only when the lifecycle read fails and the status read succeeds. **Read from code; not confirmed in a browser.**

**Purge backlog (fixed in #771).** `listPurgeDue` sorts by `nextAttemptAt` then `deleteAfter`, skips accounts still backing off, and a failure records `attempts` and `nextAttemptAt`. A run that keeps failing on one account no longer blocks the others. Whether a `status` and `deleteAfter` index exists is still not verified (see the next paragraph).

**Unhandled errors.** `POST` calls `applyAccountAction` without a try around it, so a store failure gives a generic 500 with no JSON body (`route.ts:45`). `GET` has the same gap (`route.ts:25`). The export route catches every error and answers 500 without logging anything (`export/route.ts:60-61`). The guideline in this repo is to log server-side context, so this is a gap.

**Open questions.**
- Resolved in #737: paused accounts are excluded from the mailing audience.
- If the verification modal offers no factor (social sign-in only), signing out and in again and deleting within 10 minutes should work (ADR 0121). Not tried against a real Clerk instance.
- Should the tombstone be removed by its own timer rather than the daily purge?
- Is the 60-second export limit enough for the largest account? Not measured.

## 13. What the export leaves out

| Collection | Disposition | Why |
| --- | --- | --- |
| `userAiKeys` | secret | Stored AI provider credentials. |
| `chunks` | derived | Search index built from notes, holdings and chat, which are exported. |
| `analystRemovals` | operational | Markers that stop a removed analyst being recreated. |
| `mitraChatMigrations` | operational | Marker that old widget chat was carried over. |
| `mitraReflectionUsage` | operational | Short-lived daily counter. |
| `web_provider_user_usage` | operational | Daily quota counter, expires after 3 days. |

Within exported collections, secrets, token hashes and prefixes, provider error text, internal locks and de-duplication fields are left out. Shared rows (`userId: null`) are not the user's and are not exported.

Not checked: `services/fundamentals-api` (Postgres, out of scope for this page). Whether it holds any per-user rows was not verified.

## 14. Related ADRs and archive

- [0097 account deactivation and deletion](../decisions/0097-account-deactivation-and-deletion.md): the decisions on this page.
- [0121 deleting needs a recent sign-in](../decisions/0121-deleting-an-account-needs-a-recent-sign-in.md): Clerk reverification on both deletions.
- [0128 account deletion emails](../decisions/0128-account-deletion-emails.md): which emails, and when.
- [0010 deployment mode gate](../decisions/0010-deployment-mode-gate.md): self-host `local` user and `isHosted()`.
- [0053 personal access tokens](../decisions/0053-personal-access-tokens.md): why a paused user's tokens stop resolving.
- [0115 opt-in mailings](../decisions/0115-opt-in-mailings.md): the mailing audience (section 12).
- [0116 admin user stats](../decisions/0116-admin-user-stats.md): the admin view counts per-user rows in the same collections (ADR not read for this page).

No archive page exists for this feature yet. Shipped detail lives in the ADR and in the commit history for #535.

## 15. Review log

Reviewed on 2026-12-25 under issue #737 by five read-only agents (code, security, design, senior developer, performance) plus the page author's findings. Each finding was checked in the code before a decision. No cross-user access, PAT access, enumeration or early-purge path was found; the erasure registry covers every collection name in `src` (the registry test enforces it). **Fix now** = fixed in this PR. **Issue** = filed: #738 (re-authentication, emails, API pause, purge resilience, hardening), #739 (export completeness and scale), #740 (design, copy, indexes, tests).

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Optional emails (digest, what's-new, Mitra summary, promo) went to paused users while the UI says they are paused | code, security, senior dev, design, writer | High | Fix now | `mailings/audience.ts`, `audienceQuery.ts`; test |
| 2 | Purge was read-then-erase: a reactivation mid-erase succeeded and left an empty account; a failed purge stayed cancellable | code, security, senior dev | High | Fix now (atomic `claimForPurge`) | `service.ts`, `lifecycleStore.ts`; tests |
| 3 | `delete_now` wrote nothing before erasing, so a killed function left a half-erased account looking active | senior dev, code | High | Fix now (forced marker first) | `service.ts`; test |
| 4 | A first scheduled purge left no one-hour "being deleted" marker, so a lingering session could recreate data | code | Medium | Fix now | `service.ts`; test |
| 5 | Admin users page read `userId` from `accountLifecycle` (documents keep it in `_id`): deactivated and pending counts always 0 | senior dev | Medium | Fix now | `admin/userStatsLoad.ts`; test |
| 6 | A failed export was swallowed with no log | writer | Low | Fix now | `settings/export/route.ts` |
| 7 | `delete_now` and `schedule_deletion` need no re-authentication; the user is never emailed; no reminder | security, design, senior dev | High | Issue (ADR 0117) | #738 |
| 8 | Paused user's signed-in browser still calls `/api/*`; no Clerk `user.deleted` webhook; purge starvation and no attempt counter; non-atomic state transitions; no erasure receipt; self-host exposure; GitHub-cron-only schedule | security, senior dev, code | Medium | **Partly fixed** in #771: paused browser writes and AI routes refused (423), purge attempt counter and back-off, conditional state writes. Still open in #738: the Clerk `user.deleted` webhook, an erasure receipt, self-host exposure and the GitHub-cron-only schedule | #771, #738 |
| 9 | Export omits about 30 erased collections and is a second hand-kept list; built in memory, can exceed the response limit | security, code, senior dev, perf | Medium | Issue | #739 |
| 10 | Dialog ids and busy label, no success announcement, gate lacks export link and sign-out, copy omits backups, kit drift, privacy page date and contact channel | design | High / Medium | Issue | #740; dialog ids fixed, busy label now "Working…" here |
| 11 | About 25 collections lack a `userId` index (unverified in Atlas), 50 parallel deletes, registry test blind spots, opt-in integration test | perf, senior dev | Medium | Issue | #740 |
| 12 | `systemEvents` holds an admin id (`by`) added in #730 | security, senior dev | Low | Issue (reword the reason or log a role) | #738 |
| 13 | State machine, UTC grace maths, strict body schema, PAT block, CSRF, cron bearer comparison, erase-before-Clerk ordering, registry and its test | all | n/a | Reject: checked and sound | `lifecycle.ts`, `erasure.ts`, `route.ts` |

**Verified after the fixes:** `npm run lint`, `npx tsc --noEmit`, `npx vitest run` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,724 tests pass, 679 Python tests pass. Not run: `npm run build` (CI), the opt-in integration test against a real MongoDB, a browser, anything in production.

**Production checks for the maintainer after deploy:** (1) with a test account, deactivate it and confirm the next digest or what's-new run does not email it; (2) schedule deletion, press Reactivate, confirm it cancels; (3) after the first purge run with a due test account, confirm a "being deleted" record remains for about an hour and is then swept; (4) the admin Users page now counts deactivated and pending accounts; (5) in Atlas, `db.<collection>.getIndexes()` for the holdings, notes, userSettings and costDaily collections to see which lack a `userId` index (#740); (6) in the Clerk dashboard, check whether users can delete themselves from the profile UI (#738).

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#771 (part of #738):** conditional state writes (a lost race answers 409), purge back-off and budget, paused-browser refusal for writes and AI routes (see finding 8 above). Also records purge failures without a migration: the fields are added as failures happen.
- **#773 and #775:** `mitraChatMigrations` (chat carry-over closed for a user) and `analystRemovals` (removed analysts) are in the erasure registry.
- Not verified: production behaviour, a browser, and any real MongoDB index.

**2026-12-25, #777:** the multi-agent run system was removed (ADR 0122). `agentRuns` moved to `RETIRED_COLLECTIONS` (since #739 a `retired` entry in the registry) and is still erased, and the job that skipped paused users for queued runs and reflection no longer exists. No production check is needed for erasure; line references to `erasure.ts` were updated.

**Update for #739 (2026-12-25).** Finding 9 is addressed: the export is derived from the erasure registry, streamed and rate limited ([0123](../decisions/0123-data-export-derived-from-the-erasure-registry.md)). Verified with lint, typecheck and Vitest against an in-memory database, including a heavy-account case over 4.5 MB. Not verified: a real MongoDB, a browser, the streamed response on Vercel.

**Production check:** download the export from a real account, confirm the file opens as JSON and holds analysts, notifications and uploaded files.

**Update, 2026-12-25 (#738):** the re-authentication part of row 7 is built ([ADR 0121](../decisions/0121-deleting-an-account-needs-a-recent-sign-in.md)); emails are not. Route tests cover the refusal; the Clerk modal has not been exercised against a real instance.

**Update, 2026-12-27 (#740, design & a11y pass):** focused the `AccountGate` `<h1>` on mount (`tabIndex={-1}`), replaced `(0 days left)` when `daysLeft` is unknown with honest `"on or after <date>"` copy noting that backups expire on their own schedule, clarified which background features are paused, added a `"Download my data"` link to `/api/settings/export` while unlocked, added `100dvh` on `AccountGate`, switched buttons on `AccountGate` and `AccountPanel` to pill radius with `44px` coarse-pointer targets, and replaced hardcoded hex values with defined theme tokens.

**Update, 2026-12-31 (#738):** the emails and the reminder of row 7 are built ([ADR 0128](../decisions/0128-account-deletion-emails.md)). Verified with lint, typecheck and Vitest using fake storage and mail. Not verified: a real Resend send, a real MongoDB, anything in production. Still open: the Clerk `user.deleted` webhook (needs a signing secret), an erasure receipt (needs a retention decision), self-host exposure and the GitHub-cron-only schedule.

**Production check:** with a test account, schedule a deletion and confirm the email arrives, press Reactivate and confirm the second one.
