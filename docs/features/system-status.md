# System status and operator console

## 1. Summary and status table

Two surfaces, one data source. The public status page at `/status` and its JSON twin `GET /api/status` show live component checks, cron health and a 30-day history. The operator console at `/system` (and its `/system/*` sub-pages) is for the operator only: the event log, cache revalidation, the cost dashboard with kill switches, email tests and, on hosted, user figures. Three things on this surface need care:

- **Only the scheduled probe writes history.** Page loads and `/api/status` polls read it. A read that fails or hangs is reported as unavailable (`availability`), never as an empty history (section 5).
- **Kill switches fail in different directions.** Operator-paid AI fails closed (off when controls cannot be read). Email and scheduled jobs fail open (section 4, flow 3). The status probe and the account purge are never stopped by the job switch.
- **The public page is not silent.** Raw error text and hostnames are hidden, but some static detail text is shown (section 11).

Code is read-only here. The page runs no database or network calls of its own: all checks are made by `src/lib/system/health.ts` when the page or route renders.

| Item | Value |
| --- | --- |
| Owner area | Public page: `src/app/status/` (`page.tsx`, `StatusPageClient.tsx`, `page.module.css`). Public route: `src/app/api/status/route.ts`. Operator console: `src/app/(app)/system/` (`page.tsx`, `SystemPageClient.tsx`, `CacheControl.tsx`, `costs/`, `emails/`, `users/`). Operator routes: `src/app/api/system/` (logs, users, costs, emails status, emails test, emails promo, revalidate). Health and history: `src/lib/system/` (`health.ts`, `eventLog.ts`, `uptime.ts`, `uptimeStore.ts`, `sharedData.ts`). Card: `src/components/status/UptimeCard.tsx`. Probe route: `src/app/api/cron/status-check/route.ts`. Probe workflow: `.github/workflows/status-check.yml`. Cost code: `src/lib/costs/` (`controls.ts`, `gate.ts`, `ledger.ts`, `meter.ts`, `pausedJob.ts`, `report.ts`). Operator gate: `src/lib/auth/admin.ts`. Cron auth: `src/lib/security/cronAuth.ts`. |
| ADRs | [0029](../decisions/0029-system-status-and-event-log.md) (status page and event log), [0106](../decisions/0106-cost-dashboard-and-kill-switches.md) (cost dashboard, kill switches, limits). ADR 0040 is about email design and is only indirectly related (the email test and promo routes). Full list in section 14. |
| Issue | [#730](https://github.com/AnkushGitRepo/marketmitra/issues/730) |
| Last reviewed | 2026-12-25, read from code. No database, network, test or environment calls were made. No `.env` file was read. Claims about history writes, the probe and code locations were re-checked against the code on 2026-12-31 (#906). `public/openapi.json` was compared by path, method, security scheme and response codes. Production data, the live status page, the GitHub Actions run history and the Atlas indexes were not inspected. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Public status page, server-rendered on each request | Built (`page.tsx`, `force-dynamic`). |
| Public JSON `GET /api/status` | Built. Same data as the page. |
| Five component checks (MongoDB, fundamentals API, MCP registry, rate limiter, auth config) | Built (`health.ts`). Every check, history read and snapshot write has a time limit. |
| Daily snapshots and half-hour slots in `systemUptimeDays` | Built (`uptimeStore.ts`, `uptime.ts`). Written only by the scheduled probe (#730), under the recording gate (section 5). |
| Cron run history from `systemEvents` | Built (`eventLog.ts`). Three sources are shown publicly. |
| 30-day retention of `systemEvents` by TTL index | Built since #730: the accessor creates the indexes once per process (`eventLog.ts`). Whether production already had them is unverified. |
| Scheduled probe every 30 minutes | Built (`status-check.yml` and the cron route). Whether the GitHub schedule is enabled was not checked. |
| Operator console: event log, cache revalidation, users, cost dashboard, email test | Built (section 3). |
| Kill switches (AI, email, scheduled jobs), daily limits, token rates | Built (`controls.ts`, `gate.ts`, `pausedJob.ts`, `meter.ts`). |
| Cost headroom panel: allowances for Resend and Atlas | Built as constants (`report.ts`). Other services show "not measured". |
| Automatic alerts when a component goes down | **Not built.** The probe writes an event and returns; nothing pages anyone. |
| Per-user or per-tenant status | **Not built.** Status is global. |

## 2. Goals and non-goals

Goals (as implemented):

- A visitor can see whether the product is up, how fast its dependencies answer, and what the recent history looks like, without signing in.
- The public surface reveals no secrets, hostnames, driver errors or per-user data. Failure detail is replaced by the fixed text `Not responding` (`PUBLIC_FAILURE_DETAIL` in `health.ts`).
- A status check that fails never breaks the page. Each check returns a status instead of throwing, and history writes are best-effort (`uptimeStore.ts`, `eventLog.ts`).
- The operator can see and change spend without a redeploy. Controls are stored in MongoDB and read where the money is spent (`controls.ts`).
- Operator-only data is reachable only by an operator: a hosted user needs their id in `ADMIN_USER_IDS`, and non-operators get 404 on pages and 403 on routes.

Non-goals (as implemented today):

- No alerting or paging on failure. The probe records an event and answers 503 when the overall state is down (since #730), so the workflow run fails, but nobody is notified beyond GitHub's own failed-run mail (#733).
- No incident management. The history shows incident notes from the snapshot, not a ticket.
- No history older than 30 days. Retention is stated as 30 days on the page (`StatusPageClient.tsx`, footnote) and set in `RETENTION_DAYS` (`eventLog.ts`).
- No cost hard-stop for the provider itself. The app stops its own calls. The Cloud Run and Vercel spend are not measured (`report.ts`, the "unmeasured" rows).

## 3. User flows

**Visitor reads the status page.** `/status` renders on the server with the current status (`page.tsx`). The page shows an overall line, the five components with status, detail and latency, a 24-hour or 30-day view (`resolution` state), and two history tabs: Components and Scheduled jobs. Each cron row shows the last run time, its level and its duration. The page links to `/changelog` through the version string and to `/api/status` (`StatusPageClient.tsx`).

**Visitor refreshes.** `StatusPageClient` calls `fetch('/api/status', { cache: 'no-store' })` (`StatusPageClient.tsx`). The file has no timer; the call is made by the refresh button.

**Operator opens the console.** `/system` is a server page that answers 404 to anyone who is not an operator (`system/page.tsx`). `SystemPageClient` shows the status summary and scheduled jobs, and it reads `GET /api/status` (`SystemPageClient.tsx`) and the event log `GET /api/system/logs` (`SystemPageClient.tsx`), with level and source filters. Pagination uses the `before` cursor (documented in `openapi.json`, not traced in the client).

**Operator revalidates cache** (`CacheControl.tsx`, Sections "Symbol" and "Tag"). `POST /api/system/revalidate` with `{"symbol":"TCS"}` or `{"tag":"ipos"}` (`CacheControl.tsx`). The route expires the tag and logs `system:revalidate`. It also accepts the cron bearer, so a script can call it.

**Operator changes spend controls** (`system/costs/CostsClient.tsx`). Sections: Kill switches, Daily limits and token rates, Free-tier room, By day. A change is sent as a partial `PATCH /api/system/costs` (`CostsClient.tsx`), then the page re-reads `GET /api/system/costs` (`CostsClient.tsx`). Each change is logged as `costs` with the new values in `meta` (`costs/route.ts`).

**Operator sends a test email** (`system/emails/EmailTestControls.tsx`). `POST /api/system/emails/test` sends one or all test messages and lists the results. Test sends are rate-limited per user: 10 for `all`, 1 otherwise (`emails/test/route.ts`).

**Operator views users** (`system/users/`). `GET /api/system/users?refresh=1` (`UsersClient.tsx`). Hosted only; self-host answers 404. `?format=csv` downloads the same people table as CSV (`users/route.ts`). Sections: Growth, Activity, AI keys (counts only, key text is never read), What people use, Milestones reached, Preferences and accounts.

**Operator sends an announcement.** `POST /api/system/emails/promo` (route exists, `openapi.json` lists it with cookie auth). Which page calls it was not traced.

**Operator checks email health.** `GET /api/system/emails/status` returns the email diagnosis from `getEmailDiagnosis()` (`src/lib/email/status.ts`, not read). Which page calls it was not traced.

**Operator sees a failure** (#1026). Errors arrive in the same log without anyone reporting them: `error:server` (any uncaught server error, from `onRequestError` in `src/instrumentation.ts`) and `error:client` (what an error screen caught, sent to `POST /api/system/client-errors` by `src/app/(app)/error.tsx` and `global-error.tsx`). A repeat within the hour shows as a count on the same row.

## 4. Architecture

Component view. Solid arrows are code calls. Dotted arrows are calls made by the browser or by GitHub Actions.

```mermaid
flowchart LR
  Visitor["Visitor browser"]
  Operator["Operator browser (signed in)"]
  GHA["GitHub Actions: status-check.yml (every 30 min)"]

  subgraph Public["Public"]
    PPage["/status page.tsx (server render)"]
    PClient["StatusPageClient + UptimeCard"]
    PApi["GET /api/status"]
  end

  subgraph Probe["Scheduled probe"]
    CronRoute["POST or GET /api/cron/status-check"]
    CronAuth["security/cronAuth.ts (CRON_SECRET bearer)"]
  end

  subgraph Core["src/lib/system"]
    Health["health.ts getSystemStatus()"]
    Uptime["uptime.ts (pure aggregation)"]
    UStore["uptimeStore.ts (daily snapshots)"]
    Events["eventLog.ts (systemEvents)"]
    Shared["sharedData.ts statusHistoryWriter"]
  end

  subgraph Console["Operator console"]
    SysPage["/system pages (notFound for non-operators)"]
    RLogs["GET /api/system/logs"]
    RCosts["GET, PATCH /api/system/costs"]
    RUsers["GET /api/system/users"]
    REmails["emails status, test, promo"]
    RReval["POST /api/system/revalidate"]
  end

  Admin["lib/auth/admin.ts isAdminUser"]
  CurUser["lib/currentUserId.ts (allowPat false)"]

  subgraph Costs["src/lib/costs"]
    Controls["controls.ts (costControls)"]
    Gate["gate.ts claimOperatorAiCall, claimEmail"]
    Ledger["ledger.ts (costDaily)"]
    Meter["meter.ts meteredModel"]
    PausedJob["pausedJob.ts"]
    Report["report.ts buildCostReport"]
  end

  DB[("MongoDB")]
  Redis["Upstash Redis (optional)"]
  FundApi["fundamentals-api /health"]

  Visitor --> PPage
  PPage --> PClient
  Visitor -.->|"client fetch"| PApi
  Operator --> SysPage
  Operator -.-> RLogs
  Operator -.-> RCosts
  Operator -.-> RUsers
  Operator -.-> REmails
  Operator -.-> RReval
  GHA -.->|"Bearer CRON_SECRET"| CronRoute
  CronRoute --> CronAuth
  CronRoute --> Health
  CronRoute --> Events

  PPage --> Health
  PApi --> Health
  Health --> Uptime
  Health --> UStore
  Health --> Events
  Health --> Shared
  Health --> DB
  Health --> FundApi
  Health --> Redis
  UStore --> DB
  Events --> DB

  RLogs --> Admin
  RCosts --> Admin
  RUsers --> Admin
  REmails --> Admin
  SysPage --> Admin
  RLogs --> CurUser
  RCosts --> CurUser
  RUsers --> CurUser
  REmails --> CurUser
  RCosts --> Controls
  RCosts --> Report
  RCosts --> Events
  RReval --> Events
  Report --> Ledger
  Report --> Controls
  Controls --> DB
  Ledger --> DB
  Gate --> Controls
  Gate --> Ledger
  Meter --> Gate
  Meter --> Ledger
  PausedJob --> Gate
  PausedJob --> Ledger
  PausedJob --> Events
```

Flow 1: the public status page load. Each visitor render runs the full check set and reads the history. It writes nothing: only the scheduled probe calls `getSystemStatus({ persist: true })` (#730).

```mermaid
sequenceDiagram
  autonumber
  participant B as Visitor browser
  participant P as status/page.tsx
  participant H as health.ts getSystemStatus
  participant M as MongoDB
  participant F as fundamentals-api
  participant R as Upstash Redis
  participant S as uptimeStore
  participant E as eventLog
  participant C as StatusPageClient and UptimeCard

  B->>P: GET /status
  P->>H: getSystemStatus()
  par five checks in parallel
    H->>M: ping (getDb, command ping)
    H->>F: GET /health (15 s box)
    H->>R: GET mm:health:ping (only if Upstash set)
    H->>H: MCP tool count, Clerk key presence (no I/O)
  end
  alt MongoDB operational
    H->>E: latestEventPerSource (3 cron sources)
    H->>E: listEventsForSourcesSince (30 days, no message)
    H->>S: listComponentSnapshotsSince (30 days)
  else MongoDB down
    H->>H: crons and history left empty
  end
  H->>H: aggregate history (uptime.ts), overall = worst of mongo, fundamentals, mcp
  H-->>P: SystemStatus (detail strings are fixed text)
  P-->>B: HTML with initialStatus
  B->>C: render cards and tabs
  Note over B,H: Client fetch of GET /api/status runs the same getSystemStatus() path
```

Flow 2: the scheduled probe. The probe is the only caller that writes an event on every run.

```mermaid
sequenceDiagram
  autonumber
  participant G as GitHub Actions status-check.yml
  participant R as POST /api/cron/status-check
  participant A as cronAuth.authorizeCron
  participant H as health.ts getSystemStatus
  participant S as uptimeStore (systemUptimeDays)
  participant E as eventLog (systemEvents)

  G->>G: fail if CRON_SECRET secret is empty (exit 1)
  G->>R: curl --fail-with-body POST, Bearer CRON_SECRET, max 35 s
  R->>A: check bearer
  alt CRON_SECRET not set on server
    A-->>R: 503
    R-->>G: 503, curl fails the job
  else bearer wrong
    A-->>R: 401
    R-->>G: 401, curl fails the job
  else bearer matches
    R->>H: getSystemStatus()
    H->>H: fundamentals check, retried once (6 s) after a timeout
    H->>S: snapshot for this half-hour slot (only where the history may be written)
    H-->>R: components, overall
    R->>E: logEvent source cron:status-check, level error, warn or info (only where the history may be written)
    R-->>G: 200 with overall and components, or 503 with the same body when overall is down
  end
  Note over G,R: curl --fail-with-body exits non-zero on 503, so an outage fails the workflow run
```

Flow 3: kill switches and cost gates. Stored controls are read where spend happens. Nothing is cached in memory.

```mermaid
flowchart TD
  Op["Operator PATCH /api/system/costs (partial, strict schema)"]
  Ctl[("costControls doc _id controls")]
  Op -->|"$set of the patched fields, updatedAt"| Ctl

  subgraph AI["Operator-paid AI call (meter.ts)"]
    A1["meteredModel wraps the model, owner operator"]
    A2{"controls readable? (gate.ts readControls)"}
    A3{"stopped.operatorAi?"}
    A4{"claimCall under operatorAiCalls limit? (conditional upsert)"}
    A5["SpendBlockedError, call not made"]
    A6["provider call, then add input and output tokens to costDaily"]
    A1 --> A2
    A2 -- "no, read failed" --> A5
    A2 -- yes --> A3
    A3 -- "yes, stopped" --> A5
    A3 -- no --> A4
    A4 -- "limit reached" --> A5
    A4 -- "counter error" --> A5
    A4 -- "under limit" --> A6
  end

  subgraph Email["Email send (email/send.ts, notifications/channels.ts)"]
    E1{"stopped.emails?"}
    E2{"claimEmail under emails limit?"}
    E3["send"]
    E4["refuse, not sent"]
    E1 -- yes --> E4
    E1 -- no --> E2
    E2 -- "limit reached" --> E4
    E2 -- "under or limit unreadable" --> E3
    E2 -- "counter error (fail open)" --> E3
  end

  subgraph Job["Cron route (pausedJob.ts)"]
    J1{"stopped.scheduledJobs? (unreadable reads as not stopped)"}
    J2["logEvent warn Skipped, return 200 skipped"]
    J3["addUsage jobRun, run the job"]
    J1 -- yes --> J2
    J1 -- no --> J3
  end

  Ctl -.-> A2
  Ctl -.-> E1
  Ctl -.-> J1
```

Snapshots and the event log are written with best-effort catch blocks. A write error never fails a page or a cron run.

## 5. Domain rules

**Component checks** (the `check*` functions in `health.ts`). Each returns `operational`, `degraded`, `down` or `not_configured`.

| Id | Label | What it does | Degraded or down when |
| --- | --- | --- | --- |
| `mongodb` | MongoDB Atlas | `db.command({ ping: 1 })` through `getDb()` | Any error, or no answer in 5 s: `down`. |
| `fundamentals-api` | Fundamentals API | `GET ${FUNDAMENTALS_API_URL}/health`, 15 s timeout, `cache: no-store`. The scheduled probe retries once (6 s) after a timeout | Non-2xx: `degraded` with `HTTP nnn`. Probe retry answers: `degraded` with `Slow to respond`. Network error, or timeout (on the probe, two timeouts): `down`. |
| `mcp` | MCP server | In-process count of registered tools (`tools.length`) | Zero tools: `down`. No network call. |
| `rate-limit` | Rate limiting (Upstash) | Redis `GET mm:health:ping` | No Upstash variables: `not_configured` on self-host, `degraded` on hosted. Error or 5 s: `down`. |
| `auth` | Authentication (Clerk) | Environment presence only, no call to Clerk | Self-host: `not_configured`. Hosted with a missing key: `down`. |

The overall status is the worst of `mongodb`, `fundamentals-api` and `mcp` only (`worstOf` in `getSystemStatus`). Rate limiting and auth do not move the overall status. A hosted site with missing Clerk keys or an unreachable Redis still reads "All systems operational".

**Public detail text.** A failed check shows `Not responding`. The real error goes to `console.error` on the server (`failureDetail` in `health.ts`). Other detail is fixed text (section 11).

**Unavailable is not empty.** `getSystemStatus()` returns `availability: { history, jobs }`. `history` is false when the snapshot read failed or MongoDB is down; `jobs` is false when either cron event read did. `/status` then replaces the affected history card with a note (no uptime figure), shows a dash for the job count, and both `/status` and `/system` say the last run is unavailable instead of "No runs recorded yet". Each of the three reads and the probe's snapshot write is limited to 5 s (on the probe, less if a retry has used up its 23 s budget, never under 1 s). A failed write is logged to the server log.

**Event entries are bounded** (`eventLog.ts`). Messages are one line of at most 1000 characters; meta over 4000 characters, or not serialisable, is trimmed (lists to 5 items with a `<key>Count`, strings to 200 characters, then numbers and booleans only) and marked `truncated`. A write is given up after 5 s; a lost write goes to the server log.

**Error tracking** (`errorReport.ts`, #1026). Kept: error name, scrubbed message (200 characters), route pattern (`/stock/[ticker]`, never the address), method, digest, and for the browser which boundary. Never kept: user id, IP, headers, query strings, bodies, stack traces. The scrub removes URLs, query strings, email addresses, braced objects, quoted text (except a property name after "reading" or "setting"), server names and addresses, the word after "user", "username" or "role", lower-case underscore names, ids, tokens and long figures. A brace or quote still open after that (a message cut at its length limit) takes everything after it. A value written into a message without any of those marks would stay, so would a single-word host name in an unfamiliar message. Identical errors share one document per clock hour (`_id` of source, hash and hour, so it holds across serverless instances), with `meta.count`; one instance also writes the same error at most every 10 seconds, so the count is a floor. At most 40 distinct server errors and 10 distinct browser errors are kept per hour (approximate under concurrency). One signed-in caller can send 5 browser reports an hour where Upstash is set up (none of them is stored with a user id); without it only the hourly cap applies. Writes follow the recording gate below, so `next dev` and previews record nothing. They never throw. In a render the write runs after the response (`after`). Next calls `onRequestError` for a route handler outside its request scope, so there the write is handed to the platform's `waitUntil`; on Vercel without one the failing response is held for at most 4 seconds, and a long-running server does not wait. Not recorded: errors a route catches and answers itself (it logs those only if it calls `logEvent`), crashes outside an error boundary (event handlers, unhandled promise rejections), and errors in edge code.

**Daily snapshots** (`uptimeStore.ts`). One document per UTC day and component. Each call increments `checksCount` and one of `okCount`, `degradedCount` or `downCount`. `worstRank` is the day's worst status. `slotRanks` keeps the worst status per UTC half-hour slot (48 slots). `updates` keeps the last six incident entries (`$slice: -6`) with the time and a safe note.

**Safe incident notes** (`uptime.ts`). `down` becomes `Not responding`. `degraded` shows `HTTP nnn` only when the detail matches that pattern; anything else becomes `Degraded response`.

**Uptime percentage** (`uptime.ts`). For each monitored day (status other than `none`), the score is `(okCount + 0.5 * degradedCount) / checksCount`. When there are no counts for a day, `up` scores 1 and `degraded` scores 0.5. The result is the average over monitored days, times 100. Days with no data are excluded, not counted as 100%. `null` means no monitored day exists.

**Counts are per probe.** The score weights each persisted probe equally. Since #730 only the scheduled probe (`getSystemStatus({ persist: true })`) writes the history, so a visit to `/status` or `GET /api/status` no longer adds a check and the 48-checks-a-day claim holds when the workflow runs. Slots the probe missed are still dropped from the percentage (#733).

**Half-hour slots.** `utcHalfHourSlot` maps a time to one of 48 slots per UTC day. The 24-hour view uses these slots (`recent24h`).

**Cron history** (`uptime.ts`). Three sources are shown: `cron:status-check` (Infrastructure probe), `cron:evaluate-alerts` (Alert evaluation), `cron:index-corpus` (Corpus indexing) (`CRON_SOURCES` in `health.ts`). Other cron routes are not on the public list. Events are read without `message` and `meta` (`eventLog.ts`), and the public projection excludes them too (`toPublicCronRun`). Up to 2000 events per source are read.

**Recording gate** (`sharedData.ts` `statusHistoryWriter`, `uptimeStore.ts`). `next dev` and Vercel previews never write. In hosted mode only the Vercel production deployment (`VERCEL_ENV=production`) writes, and it marks the day documents `writtenBy: 'hosted'`. A self-hosted install writes without any Vercel variable, unless the database holds a marked document: then it is the public site's database and the install writes nothing (#895). The mark expires with the 30-day TTL, and history written before #895 has none, so both start to protect from the first hosted probe after it. The run events that feed the public cron history (the probe, alert evaluation and corpus indexing, including a run skipped by the kill switch) are logged under the same rule (`runHistory.ts`, #921, #998); elsewhere the routes still do their work and answer as usual.

**Event levels.** The probe writes `error` when overall is `down`, `warn` when `degraded`, `info` otherwise (`status-check/route.ts`). The message lists the failing component ids. Skipped jobs write `warn`. Control changes write `warn`.

**Operator gate** (`admin.ts`). Self-host: any non-null user id is an operator (the single `local` user). Hosted: only ids listed in `ADMIN_USER_IDS`, comma-separated and trimmed. An empty list means nobody.

**Cost controls** (`controls.ts`). Three switches (`operatorAi`, `emails`, `scheduledJobs`), two daily limits (`operatorAiCalls`, `emails`, per UTC day, `null` means no limit), and two token rates (rupees per million input or output tokens, typed by the operator, `null` means no estimate). Limits are capped at 1,000,000. Defaults: nothing stopped, no limits, no rates.

**Limit counting** (`ledger.ts`). With a limit, the increment is a conditional upsert: it matches only while `calls` is below the limit. At the limit the upsert collides on `_id` and the call is refused (error 11000). A limit of 0 refuses everything.

**Fail direction** (`gate.ts`):

- Operator AI: unreadable controls, a stop, a limit or a counter error all refuse the call. Fail closed.
- Email: a stop or a limit refuses. An unreadable control set means no stop and no limit. A counter error sends anyway. Fail open, by design (`gate.ts`).
- Scheduled jobs: an unreadable control set means not stopped, so the job runs. Fail open, by design.

**Metering** (`meter.ts`). Operator calls are counted when claimed, so the token record adds `calls: 0`. A user's own calls add one call each and are not gated. Token counts are recorded on the stream's `finish` part (`meter.ts`); a stream that ends early records no tokens.

**Estimate** (`report.ts`). Rupee estimate = input tokens times input rate, plus output tokens times output rate, per million. Shown only when a rate is set.

**Headroom panel** (`report.ts`). Resend: 100 emails per day and 3,000 per month, both hard-coded free-plan figures, with a note to confirm them. Atlas storage: 512 MB, hard-coded, measured through `mongoStorageMb()`. Vercel, Neon, Upstash and Cloud Run are marked not measured. Upstash and Cloud Run have no measurement at all.

## 6. API reference

Checked against `public/openapi.json`. The table lists every route in scope. Status: **match** means the path, method, security scheme and response codes agree; **mismatch** names the difference.

| Method and path | Auth (code) | Auth (spec) | Purpose | Response codes (code vs spec) | Status |
| --- | --- | --- | --- | --- | --- |
| GET `/api/status` | none | none | Public status snapshot (`SystemStatus`) | 200 in both | match |
| GET, POST `/api/cron/status-check` | Bearer `CRON_SECRET` (`cronAuth.ts`) | `cronBearer` | Probe, snapshot, event | 200, 401, 503 in both. 503 means `CRON_SECRET` is unset, or the probe found the system down. | match |
| GET `/api/system/logs` | session, `allowPat: false` | `cookieAuth` | Event log feed | 200, 401, 403, 503 in both | match |
| GET `/api/system/users` | session, operator | `cookieAuth` | User figures and CSV | 200, 401, 403, 404, 503 in both | match |
| GET, PATCH `/api/system/costs` | session, operator | `cookieAuth` | Read or patch controls | GET: 200, 401, 403, 503 in both. PATCH: 200, 401, 403, 422, 503 in both. | match |
| POST `/api/system/client-errors` | session (any signed-in user), `allowPat: false` | `cookieAuth` | Error screen report; strict Zod body up to 4 KB, rate limit tier `clientError` (5 an hour) | 202, 400, 401, 429; 403, 423, 503 from the proxy | match |
| POST `/api/system/revalidate` | session, operator, or `CRON_SECRET` | `cookieAuth` and `cronBearer` | Expire a symbol or tag | 200, 400, 401, 403, 503 in spec. Code shows 400, 401, 403 (`revalidate/route.ts`). 503 not traced. | match on the codes traced; the spec's 503 is unverified |
| GET `/api/system/emails/status` | session, operator | `cookieAuth` | Email diagnosis | 200, 401, 403 in both | Agrees since ADR 0119 removed `bearerAuth`. |
| POST `/api/system/emails/test` | session, operator, `allowPat: false` (since #730) | `cookieAuth` | One or all test emails | Code: 401, 403, 422, 409, 429. Spec: 200, 401, 403, 409, 422, 429. | match |
| POST `/api/system/emails/promo` | session, operator | `cookieAuth` | Announcement emails | Not traced beyond the auth lines | match on auth; codes unverified |

The spec's `/api/status` description, "Live system health snapshot and 30-day history", matches the code. Where the spec lists a code the code does not return, the cause was not found in the paths read.

## 7. Data model

Collections are named as in code. Nothing here is copied from a live database.

| Collection | Key | Fields | Indexes in code | Retention in code |
| --- | --- | --- | --- | --- |
| `systemEvents` | `_id` (ObjectId), `ts` | `level`, `source`, `message` (not public), `durationMs`, `meta` (not public) | `ensureEventLogIndexes` (`ts` desc, `source` and `ts`, TTL on `ts` at 30 days), run once per process on first use since #730. | 30 days once the TTL exists. |
| `systemUptimeDays` | `day` and `componentId` (unique) | `checksCount`, `okCount`, `degradedCount`, `downCount`, `worstRank`, `issueCount`, `slotRanks`, `updates` (max 6), `updatedAt`, `writtenBy` (hosted only) | Unique `day_component`, TTL on `updatedAt` at 30 days. Created on first write (`uptimeStore.ts`). | 30 days after the last write. |
| `costControls` | `_id: 'controls'` | `stopped`, `limits`, `rates`, `updatedAt` | None traced (single document). | Permanent (one document). |
| `costDaily` | `_id` = `day|userId|metric` | `day`, `userId` (`operator` or a user id), `metric` (`aiCall`, `email`, `jobRun`), `calls`, `inputTokens`, `outputTokens` | None traced (the `_id` is the key). | **No TTL and no pruning in code.** The row count grows with users and days (F7). |

Schema notes:

- `systemEvents` holds no user content by design (`erasure.ts`, `NOT_PER_USER_COLLECTIONS`); operator actions record the operator's user id in `meta.by`. The `costs` and `revalidate` routes put operator input into `meta` or `message`.
- `systemUptimeDays` holds only counts and sanitised notes, never raw errors (`uptimeStore.ts`).
- `costDaily` rows for a user (not `operator`) exist only when a user's own AI call is metered. The operator report reads `operator` rows only (`report.ts`).

## 8. External dependencies and channels

| Dependency | Used for | When | Notes |
| --- | --- | --- | --- |
| MongoDB Atlas (native driver, `getDb`) | Ping, snapshots, events, controls, usage | Every status render and every write | The ping is limited to 5 s. |
| fundamentals-api (`/health`) | Component check | Every status render | Default base URL is `http://localhost:8420` if the variable is unset. |
| Upstash Redis (REST) | Rate-limit check (`GET`) and limiter counters | Every status render when configured | Limiter behaviour on error is in `rateLimit.ts` (not traced here). |
| Clerk | Presence check only, no network call | Hosted status renders | No Clerk call is made by the status code. |
| GitHub Actions | Calls the probe every 30 minutes | Schedule, plus manual dispatch | Runs on GitHub's cron, which can start late. Not measured here. |
| Resend (free-plan figures) | Headroom panel only, hard-coded | Operator page render | No API call; the allowances are constants (`report.ts`). |
| Email, notifications | Test and announcement sends | Operator actions only | Covered in [alerts-and-notifications.md](./alerts-and-notifications.md). |

No other external service is called from this surface.

## 9. Configuration

Variable names only. No values are recorded here.

| Name | Read in | Effect |
| --- | --- | --- |
| `CRON_SECRET` | `cronAuth.ts`, `api/system/revalidate/route.ts`, GitHub repo secret | Bearer for the probe and for revalidate. Missing on the server: 503. Missing in the workflow: the job fails at once. |
| `STATUS_CHECK_URL` | `status-check.yml` (GitHub repo variable) | Overrides the probe target. A built-in default URL is used when unset. |
| `FUNDAMENTALS_API_URL` | `health.ts` (`checkFundamentalsApi`) | Base URL for the fundamentals check. Defaults to a local address (F3). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `rateLimit.ts` | Redis for the rate-limit check. Absent means `not_configured`. |
| `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `health.ts` (`checkAuth`) | Presence checked on hosted. Missing: `down`. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `isHosted()` in `deployment-mode.ts` | `hosted` on production. Controls the auth check, the admin gate and the users route. |
| `ADMIN_USER_IDS` | `auth/admin.ts` | Hosted operator ids. Empty means nobody. |
| `VERCEL_ENV`, `NODE_ENV`, `NEXT_PUBLIC_DEPLOYMENT_MODE` | `sharedData.ts` | Whether snapshots are written (section 5). |
| `NEXT_PUBLIC_APP_COMMIT` | `version.ts` | Build commit shown in the version info. Default `dev`. |
| `MONGODB_URI` | `getDb()` via `@/lib/mongodb` | Database for every check and write. |

`.env.local.example` documents these names for developers. It was not read for this page.

## 10. Hosted vs self-host behaviour

| Concern | Self-host | Hosted |
| --- | --- | --- |
| Operator | The single `local` user, any signed-in local request (`admin.ts`). | Only ids in `ADMIN_USER_IDS`. |
| Auth check | `not_configured`, "no login required". | Presence of Clerk keys (`down` if missing). |
| Rate-limit check | `not_configured` unless Upstash variables are set. Self-host runs unthrottled. | Expected to be configured. |
| Snapshot writes | Written by any build other than `next dev` or a preview, into its own database. Nothing is written to a database the hosted site records in (#895). | Written only on Vercel production. |
| Users route | 404 ("a self-hosted install has one user"). | Available to operators. |
| Probe | Self-hosters run their own scheduler against the route (workflow comment). | GitHub Actions. |
| Cost controls | Same. The `operatorAi` switch covers the deployment key. | Same. |

## 11. Security and privacy

**What the public page and `/api/status` show.** The status is returned to any visitor (`StatusPageClient.tsx`, `route.ts`). Visible by design:

- The five component labels and statuses, latencies in milliseconds, and the per-day history with sanitised incident notes.
- The cron labels, last run time, level and duration. Cron `message` and `meta` are not sent (`toPublicCronRun` in `health.ts`).
- The version string, the build commit (`version.ts`) and a link to `/changelog`.

Visible static detail (not error text, but more than "Not responding"):

- `HTTP nnn` for a degraded fundamentals response.
- Whether rate limiting is off (hosted) or unused (self-host). No vendor or variable names.
- Self-host auth note, "Self-host mode — no login required".
- On hosted with Clerk keys missing, the auth detail says only "Not configured".

Hidden: driver and network error text, hostnames, addresses and `message`/`meta` from events. The `console.error` line in `failureDetail` (`health.ts`) writes the driver message to the server log only.

**Probe authentication.** `authorizeCron` requires `CRON_SECRET`. There is no development bypass (`cronAuth.ts`). The probe response includes component details and is returned only to the bearer holder.

**Operator routes.** Every route calls `getCurrentUserId({ allowPat: false })` (the test-email route joined them in #730), so a personal access token never works. The proxy also refuses tokens there: neither is on the allow-list (`patPolicy.ts`). Pages answer 404 to non-operators, which hides that the console exists (`system/page.tsx`).

**Mutations.** Cost control changes go through a strict Zod schema (`controlsPatchSchema` is `.strict()`). Revalidate uses a strict request schema (`revalidateRequestSchema`). Cross-site writes to `/api/*` are refused at the proxy (section 4 of the settings page covers this).

**Abuse.** `/status` is a page, not under `/api`, so the proxy rate limit does not cover it (F8). Each render runs the full check set but writes nothing. On hosted, `GET /api/status` is covered by the default `/api` rate limit (`proxy.ts`), and its response may be cached for 30 s.

**Privacy.** The user figures route and the CSV contain per-person data for operators only. The AI keys section reports counts and never reads key text (`Sections.tsx`). Event `meta` on cost changes contains only control values.

**Secrets in the repo.** The workflow file contains no secret values; it reads `CRON_SECRET` from the repo secret store and uses `permissions: {}`.

## 12. Failure modes and degradation

| Situation | What happens | Where |
| --- | --- | --- |
| MongoDB ping fails | `mongodb` is `down`, overall is `down`. Snapshots, cron events and history are not read or written. The crons list is empty. The page still renders. | `checkMongo`, `getSystemStatus` |
| MongoDB hangs (no error) | The ping gives up after 5 s and reports `down`. A hung history read or snapshot write also gives up after 5 s; the history shows as unavailable. | `health.ts` `withTimeout` |
| Whole deployment down | The probe gets no 2xx and the workflow fails. No snapshot is written, so the history has a gap that is not shown as an outage. | `status-check.yml` |
| MongoDB down during a probe | The probe answers 503 with `overall` `down` (so the workflow run fails), but the event is not written (the insert fails silently) and no snapshot is stored, so the outage leaves no mark in the history (#733). | `eventLog.ts`, `status-check/route.ts` |
| Snapshot write fails | Returns `false` silently. The live status still merges into today's history (`todayAlreadyPersisted` is false). | `uptimeStore.ts`, `uptime.ts` |
| Missed half-hour slots | Stored as no data (`none`), not as down. They are excluded from the uptime average, so the percentage overstates availability (F9). | `uptime.ts` |
| fundamentals API slow | Page views: `down` after 15 seconds (#790). Scheduled probe: one more 6 s attempt, recorded as `degraded` if it answers, so the run stays green and the check counts as half in the uptime figure; `down` if both time out (#884). | `health.ts` |
| fundamentals API variable unset on hosted | The default `localhost` address is used. Shows `down` (F3). | `checkFundamentalsApi` |
| Redis down or not configured | Rate limit `down` or `not_configured`. The overall status does not change. | `checkRateLimiter` |
| Clerk keys missing on hosted | `down` for auth. The overall status does not change. | `checkAuth` |
| Event log insert fails | Dropped, with a line in the server log. The caller is not affected. | `eventLog.ts` |
| Event or snapshot read fails | The status still renders; `availability` marks the data unavailable. On `/system`, a failed log read answers 503 and the table says it is unavailable. | `health.ts`, `api/system/logs/route.ts` |
| Cost controls cannot be read | AI off, email on with no limit, jobs run. | `gate.ts` |
| Cost controls stored document is invalid | `getControls` throws, which is caught as "unreadable" (see the row above). | `controls.ts` |
| Counter write fails (AI) | AI refused. | `gate.ts` |
| Counter write fails (email) | Email sent with no count (fail open). | `gate.ts` |
| Concurrent control changes | Only the patched fields are written (`$set` on dotted paths, #730), so saves to different fields do not undo each other. For the same field the last write wins. | `updateControls` in `controls.ts` |
| Operator page refresh | The console re-reads `/api/status` and `/api/system/logs`. No live push. | `SystemPageClient.tsx` |

Open questions (not resolved in code, not verified here):

- Whether the production `systemEvents` already had a TTL index before #730 (created by hand or elsewhere).
- Whether the GitHub schedule for `status-check.yml` is enabled and succeeding on the repository.
- Whether the status page or the console is ever cached by the CDN. Both are `force-dynamic`; response headers were not checked.

## 13. Testing

Error tracking: `errorReport.test.ts` (scrubbing, route patterns, throttle), `eventLog.test.ts` (one entry per hour, hourly cap), `instrumentation.test.ts`, `client-errors/route.test.ts`, `reportClientError.test.ts`. `e2e/signed-in-pages.spec.ts` opens every signed-in page (sections from `src/lib/routes.ts`, pages from their folders) in self-host mode with the data service stubbed, and fails on a page 5xx, an API 500, an error or not-found screen, a skeleton or empty page, or an uncaught page error. The database is empty and the data service is a stub, so many pages are checked only in their empty or data-unavailable state: it shows that pages open, not that they are right with real data. It does not sign in through Clerk and does not check production.

Tests exist beside the code. None were run for this page (the brief forbids it).

- Probe and status route: `src/app/api/cron/status-check/cron.route.test.ts`, `src/app/api/status/status.route.test.ts`.
- Health and history: `src/lib/system/health.test.ts`, `uptime.test.ts`, `uptimeStore.test.ts`, `eventLog.test.ts`, `sharedData.test.ts`.
- Costs: `src/lib/costs/controls.test.ts`, `gate.test.ts`, `meter.test.ts`, `pausedJob.test.ts`, `report.test.ts`.
- Operator routes: `src/app/api/system/costs/route.test.ts`, `logs/logs.route.test.ts`, `users/route.test.ts`, `revalidate/revalidate.route.test.ts`.
- Operator gate: `src/lib/auth/admin.test.ts`.

Gaps visible from the file list (not measured):

- No test for the `emails/status` and `emails/test` routes (`emails/promo` has one) (#735).
- `controls.ts`, `gate.ts`, `meter.ts`, `pausedJob.ts` and `report.ts` have tests. No test for `ledger.ts`, so the conditional limit upsert is not covered (#735).
- No test for the components (`StatusPageClient`, `UptimeCard`, `SystemPageClient`, `CostsClient`, `UsersClient`).
- No end-to-end spec in `e2e/` covers the status page or the console.
- The spec and route mismatches in section 6 are not caught by any test found.
- `eventLog.test.ts` now checks that the indexes are created once.

Coverage was not measured. The 80% target in the project rules is not claimed.

## 14. Related ADRs and archive

| ADR | Why it matters here |
| --- | --- |
| [0029](../decisions/0029-system-status-and-event-log.md) | The status page, the event log, the probe, and the operator console. Read for why. |
| [0106](../decisions/0106-cost-dashboard-and-kill-switches.md) | The cost dashboard, kill switches, daily limits and fail directions. |
| [0010](../decisions/0010-deployment-mode-gate.md) | Deployment mode and the self-host `local` user. |
| [0040](../decisions/0040-email-design-system.md) | Email design. Related only through the email test and promo routes. |

Related pages: [auth-and-hosted-gate.md](./auth-and-hosted-gate.md) (sessions and the hosted gate), [alerts-and-notifications.md](./alerts-and-notifications.md) (email and channel delivery), [settings-tokens-and-ai-key.md](./settings-tokens-and-ai-key.md) (personal access tokens, which the proxy blocks from `/api/system`).

Archive: the build history of these features is under `docs/archive/`. It was not searched for this page.

## 15. Review log

Reviewed on 2026-12-25 under issue #730 by five read-only agents (code, security, design, senior developer, performance) plus the page author's findings F1 to F10. Each finding below was checked in the code before a decision. No critical finding and no hosted privilege-escalation path was found. **Fix now** = fixed in this PR. **Issue** = filed: #733 (history honesty, probe reliability, audit, hardening), #734 (design, accessibility, wording), #735 (performance, tests, stale docs).

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | `ensureEventLogIndexes` had no caller: no 30-day expiry and no source/time index on `systemEvents` (F1) | code, perf, senior dev, writer | High | Fix now | `eventLog.ts`; test |
| 2 | The probe answered 200 when the system was down, so the workflow stayed green; no failure signal | code, senior dev, writer | High | Fix now (503 with the body kept) | `status-check/route.ts`; test |
| 3 | Every anonymous page view wrote uptime history, so traffic weighted the percentage and could inflate counts; no cache | security, perf, code, senior dev | High | Fix now (`persist` only from the probe, 30 s shared cache on `/api/status`) | `health.ts`, route; tests |
| 4 | Mongo and Redis checks had no time limit despite the header comment (F2) | code, perf, senior dev | Medium | Fix now | `health.ts` `withTimeout`; test |
| 5 | Cost switches saved by read-merge-write (lost update), and a corrupt document could not be repaired from the console (F10) | code, senior dev | Medium | Fix now (dotted `$set`, defaults for missing groups) | `controls.ts`; tests |
| 6 | The cost-control audit event named no actor | security, code, senior dev | Medium | Fix now (`by`); a durable audit collection is #733 | `system/costs/route.ts` |
| 7 | `emails/test` accepted personal access tokens (the proxy was the only guard) (F6) | security, code, senior dev | Low | Fix now | `emails/test/route.ts` |
| 8 | A Mongo outage or missed slot never shows in history and raises the percentage (F9); probe runs on the platform it watches from GitHub cron; no alert when it stops | code, senior dev, writer | High | Issue (needs an ADR) | #733 |
| 9 | Public payload names env vars and build details; fail-open admin on a missing deployment-mode variable; open self-host console and DNS rebinding; no durable admin audit; dev-open cron auth on five routes; lost `void logEvent` writes; email cap fails open; per-user caps absent | security, code, senior dev | Medium | Issue | #733 |
| 10 | Stale data is not admitted, no "since when" or affected list, bars not accessible, colour contrast, confirm and switch semantics on destructive controls, vocabulary | design | High / Medium | Issue | #734 |
| 11 | Per-view cost of `/status` (about eight queries, serial reads, 2000-document history read), tool registry import, client bundle, `costDaily` index and retention, gate read per AI call | perf | Medium | Issue | #735 |
| 12 | Missing tests (ledger, meter, pausedJob, email routes, cron structure, e2e); `/api/system/logs` spec and ADR 0029 stale; `VERCEL_ENV` default writes local runs into production history (F4) | code, doc writer | Medium / Low | Issue | #735 |
| 13 | Cron comparison, admin gate default-closed on hosted, revalidate schema, CSV formula guard, public projection without message and meta, UTC maths | security, code, senior dev | n/a | Reject: checked and sound | `cronAuth.ts`, `admin.ts`, `dataCache.ts`, `eventLog.ts` |
| 14 | The `emails/test` route is not a spam relay (recipient fixed to the admin's own address) | security | n/a | Reject | `emails/test/route.ts` |

**Verified after the fixes:** `npm run lint` and `npx tsc --noEmit` clean; `npx vitest run` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,717 tests pass, 679 Python tests pass. Not run: `npm run build` (CI), a browser, the live probe, anything against production or Atlas.

**Production checks for the maintainer after deploy:** (1) in Atlas run `db.systemEvents.getIndexes()` and confirm `ts_desc`, `source_ts` and a TTL of 2,592,000 seconds (the app creates them on first use; this needs the Atlas user to have index rights); (2) the next "Status probe" workflow run succeeds, and `curl -I` on `/api/status` shows `Cache-Control: public, s-maxage=30`; (3) open `/status` three times and confirm today's check count in `systemUptimeDays` does not move; (4) flip a cost switch and confirm the `costs` event shows `by`; (5) as a non-admin `GET /api/system/logs` answers 403, and with `NEXT_PUBLIC_DEPLOYMENT_MODE=hosted` confirmed in Vercel.

**2026-12-25, #777:** the `cron:agents-reflect` source ("Agent reflection") left the public cron list with its job (ADR 0122), so `/status` shows three cron sources. Old events stay in `systemEvents` until the 30-day expiry. **Production check after deploy:** `/status` lists three cron jobs, and the `agents-tick` and `agents-reflect` workflows no longer appear as scheduled.

**2026-12-26, #790:** the fundamentals API health check now waits 15 s instead of 5 s (`FUNDAMENTALS_CHECK_TIMEOUT_MS`), so a Cloud Run cold start (~8.8 s) no longer reports a false outage or fails the scheduled `status-check` workflow. MongoDB Atlas and Upstash Redis stay at 5 s. **Production check after deploy:** watch the next `status-check` run on a cold instance to confirm it stays green and records the latency.

**2026-12-26, #734 (completed):** `StatusPageClient` replaces "Live system telemetry"/"real-time" copy with honest on-demand wording, surfaces refresh failures with `role="alert"`, lists affected components under the heading when not operational, wraps timestamps in `<time dateTime>`, converts history/resolution groups to `role="group"` + `aria-pressed`, uses unified status/job labels (`Outage`, `Succeeded`/`Warning`/`Failed`), adds `role="switch"` + `aria-checked` to cost kill switches, and removes all remaining raw `#fff` and sub-`12px` rules across Status and System CSS modules.

**2026-12-27, #808:** Live verification of `/status` at `e02f62a` found 19 visible `<span>` elements still rendering at `11px` via `var(--text-2xs)`. Replaced all 9 `font-size: var(--text-2xs)` rules across `src/app/status/page.module.css` (6) and `src/components/status/UptimeCard.module.css` (3) with `var(--text-xs)` (`12px`).

**2026-12-27, #735:** added unit tests for `pausedJob` (`src/lib/costs/pausedJob.test.ts`: normal counting, fail-open on write error, kill-switch skip + warning event) and `usageMiddleware` (`src/lib/costs/meter.test.ts`: operator gate block/allow, `calls: 0` vs `calls: 1`, never-throw on write error, streamed `finish` token accounting).

**2026-12-27, #733 (partial):** restricted `curl` in `.github/workflows/status-check.yml` and `.github/workflows/evaluate-alerts.yml` to `--proto '=https' --tlsv1.2` so `CRON_SECRET` is never sent over plain HTTP if a target URL variable is misconfigured, and replaced the `CLERK_SECRET_KEY` env-var name in the public `auth` health check detail with generic `"Not configured"`. History honesty, external probe, durable `adminAudit`, and remaining hardening items stay open on `#733`.

**2026-12-29, #733 (partial):** fixed without an ADR or migration: unreadable or hung history is shown as unavailable instead of empty; event messages and meta are bounded and lost writes are logged; `evaluate-alerts`, `index-corpus` and `refresh-screener-quotes` await their run record; `/api/system/logs` answers 503 in the envelope and the console says so; cache clears, announcement sends and users CSV exports record the operator id in `systemEvents`; the public detail text no longer names Upstash credentials or the MCP tool count.

Already in place when checked: the smoke test asserts that anonymous `GET /api/system/logs` is 401; the self-host Host allow-list (ADR 0117) covers DNS rebinding; `advisor-review` uses `authorizeCron`; `status-check.yml` restricts `curl` to HTTPS.

Left as they are: the `HTTP nnn` detail, build commit and `lastRun.id` (used by history notes, deploy checks and the documented response); `authorizeCronOrSelfHost` on three routes (open only in a non-hosted development run, by design); the uniform 401 for cron (503 is the documented "not configured" answer).

Still open on #733: an independent record of probe outcomes and counting missed slots (ADR); moving the probe off GitHub cron, an outside check and alerting; the `adminAudit` collection (ADR); fail-open admin on a missing deployment-mode variable; email cap fail direction, per-user caps and token accounting for unfinished streams.

**2026-12-29, #884:** a Cloud Run cold start of 19.9 s outlasted the 15 s health check. The scheduled probe now retries once after a timeout (6 s) and records `degraded` if the service then answers. The history note reads `Degraded response`. Page views and `GET /api/status` do not retry, so they can still show `Not responding` during a long cold start. To stay under the route's `maxDuration = 30`, the probe's history write and reads share a 23 s budget. Stored history is unchanged. **Production check after deploy:** watch scheduled `status-check` runs for a day.

**2026-12-30, #895:** a production build run on a local machine no longer adds to the public history: the gate now depends on the deployment mode, and hosted day documents are marked so a self-hosted-mode build on the same database stays out. Stored history is unchanged. **Production check after deploy:** after the next `status-check` run, today's `systemUptimeDays` documents have `writtenBy: 'hosted'`.

**2026-12-31, #906:** corrected statements that predated #730 (page loads writing snapshots, the probe answering 200 when down, the read-merge-write of controls, spec mismatches, test gaps) and replaced line-number references with file and function names. Documentation only; checked by reading the code.

2026-12-31 (#1026): error tracking added (server and browser errors into the System log) and an e2e check over every signed-in page. Checked with unit tests and a local self-host run; hosted sign-in and production were not checked.

**2026-12-31, #733 (partial):** a streamed AI call that failed, was stopped or ended without a `finish` part is now counted as one call for the user's own key, with no token figures (an operator call is already counted when it is claimed). Past figures are unchanged. The fail-open admin item listed above needs no more work: `next.config.ts` refuses a Vercel build that is not in hosted mode (`src/lib/security/deploymentGuard.ts`), and the smoke test checks that anonymous `GET /api/system/logs` answers 401. Still open: the independent probe record and missed slots, moving the probe and alerting, `adminAudit`, the email cap's fail direction and per-user caps. Checked with unit tests only.
