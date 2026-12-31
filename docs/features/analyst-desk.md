# Analyst Desk

## 1. Summary and status table

The Analyst Desk is the **Agents** page (`/agents`, heading "Analyst desk"). Each holding gets one persistent AI analyst, and a user can add **watchers** (stocks they do not hold). An analyst:

- **Builds a dossier once** (one model call on the user's own AI key, or the self-host env key). The dossier is a thesis: a summary, the business, up to three strengths, up to two vulnerabilities, and a list of what the free data cannot tell (`memo.ts:11-24`, `memo.ts:34`).
- **Runs a check once per India day**, from 16:00 IST (`caps.ts:16-17`, `caps.ts:45-48`). The check reads price, volume, the 52-week range, news, filings and the latest results. Those are compared with a stored baseline, so only changes are reported (`events.ts:41-150`). Most days need no AI call at all.
- **Calls the model only for a material event**, and only under a per-user daily cap (hosted 20 calls, local default 200). When the call fails or the cap is spent, the event is still written as a plain journal line (`engine.ts:184-228`).
- **Checks thesis criteria with no AI** (eight metrics, two to four per analyst). A breach is journaled and notified once, and re-arms when the metric recovers (`criteria.ts:124-139`).
- **Keeps memory and an activity log.** Memory holds facts with a web address that a search really returned. Activity is kept for 30 days (`store.ts:61`, `memory.ts:72-104`).

A **morning brief** at 08:30 IST rolls the last 24 hours up into one in-app record and one email. It makes no AI call (`dispatch.ts:140-160`, `dispatchRun.ts:67-77`). The user can also chat with one analyst or with the whole desk (`app/api/analysts/chat/route.ts`).

Three things on this surface need special care, and this page covers them:

- **The AI key is the user's own on the hosted site.** Background checks never fall back to the operator's key there (`userAiConfig.ts:85-87`). Chat turns use the same key but are **not counted** against the analyst cap (section 12, finding A1).
- **Background checks are always guarded.** The check prompts are fixed guarded prompts. Only the interactive chat can switch to the opt-in unrestricted mode (section 5).
- **The state of an analyst is stored, the desk's tone is derived.** `deskTone` gives each card one tone from the stored status and the last 24 hours of entries, so the filter counts, the roster order and the morning brief agree (ADR 0112).

| Item | Value |
| --- | --- |
| Owner area | `src/lib/analysts/` (about 25 modules plus their tests, named in section 4). Scheduler: `src/lib/scheduler/localSchedule.ts`, `localAiSchedule.ts`. |
| Entry points | Page: `src/app/(app)/agents/page.tsx` (server, calls `loadDeskData`). Routes: `src/app/api/analysts/route.ts`, `[symbol]/route.ts`, `chat/route.ts`, `dispatch/route.ts`, `retry/route.ts`. Cron: `src/app/api/cron/stock-analysts/route.ts`, `src/app/api/cron/analyst-dispatch/route.ts`. Workflows: `.github/workflows/stock-analysts.yml`, `analyst-dispatch.yml`. Instrumentation: `src/instrumentation.ts`. |
| UI | `src/components/analysts/` (about 20 files): `AnalystDesk.tsx` (roster, filters, actions), `DeskHeader.tsx`, `AnalystCard.tsx`, `QuietTable.tsx`, `DossierReader.tsx` (dossier, criteria, memory, breach evidence), `AnalystDrawer.tsx`, `AnalystChat.tsx`, `AnalystChatButton.tsx`, `MorningBrief.tsx`, `BriefSections.tsx`, `ActivityList.tsx`, `MemoryPanel.tsx`, `CardMenu.tsx`, `RosterUnavailable.tsx`, `useTestEmail.ts`. Also `src/components/stock/ThesisCard.tsx` and `src/components/account/` (shared surfaces, not read in full). |
| ADRs | [0058](../decisions/0058-analyst-desk.md) (the desk), [0062](../decisions/0062-local-analyst-catch-up.md) (local catch-up), [0078](../decisions/0078-analyst-desk-chat-cards.md) (chat cards), [0112](../decisions/0112-analyst-desk-one-status-rule.md) (one status rule), [0113](../decisions/0113-analyst-memory-activity-and-search.md) (memory, activity, search). Morning brief email: [0114](../decisions/0114-every-notification-email-is-designed.md) and [0115](../decisions/0115-opt-in-mailings.md). Full list in section 14. |
| Issue | [#747](https://github.com/AnkushGitRepo/marketmitra/issues/747) (documentation). Build issues named in the code: #127, #128, #129, #130, #131, #133, #142, #148, #149, #194, #214, #329, #611, #612, #614, #617, #619, #635. |
| Last reviewed | 2026-12-25, read from code by the page author. No tests were run, no database or network calls were made, and no `.env` file was read. `public/openapi.json` was compared by path, method, body properties and response codes. Live cron timing, provider behaviour and the email provider were not verified. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Roster, create, pause, resume, remove, criteria toggles, memory edits | Built (`/api/analysts`, `/api/analysts/[symbol]`). |
| Dossier build (initiation), one model call | Built. Runs from the sweep or from "Analyze now". |
| Daily check (heartbeat) with event detection | Built. Runs from the sweep, once per India day per analyst. |
| Search-grounded check (web search on the user's preference) | Built, under a per-check budget of three searches and two pages. Off when web search is switched off. |
| Thesis criteria (defaults and analyst proposals) | Built. Checked with no AI. |
| Memory (agent facts with sources, user facts, open questions, changes) | Built. |
| Activity log (30-day retention) | Built. |
| Morning brief (in-app record and email) | Built. One per user per India day. |
| "Send test" brief email | Built (`POST /api/analysts/dispatch`). Does not save a brief. |
| Analyst chat (one analyst or the desk, optional cards and web search) | Built. Not metered against the analyst cap (finding A1). |
| Retry stalled dossiers (automatic up to three attempts, and "Retry all") | Built (`retry.ts`, `POST /api/analysts/retry`). |
| Local catch-up and the in-process schedule (self-host) | Built (ADR 0062). Off on the hosted site. |
| Analyst mode switch (unrestricted) | Chat only. Background checks are always guarded. |
| Overlap guard for dossier builds and daily checks | A lease on the analyst's record, taken with one atomic update and released with the value it set. It expires after six minutes, so a dead run frees itself. Shared by every server instance, the sweep and "Analyze now" (`claimAnalyst`, #775; findings A4 and A5 fixed). |
| Overlap guard for daily checks | The same lease as dossier builds (`tryClaimAnalyst` in both loops of `sweep.ts`, #775). |
| Fair queue across users (builds and checks taken oldest first, globally) | **Not built.** One user's waiting or skipped analysts can take every slot (finding A0). |
| Tests for the sweep, the dispatch job, the desk data loader, the spawn helper and the list and create route | **Not present** (section 13). |

## 2. Goals and non-goals

Goals (as implemented):

- Every holding has an analyst without the user doing anything, when automatic analysts are on (`preferences` `agents.auto`, default true, `preferences/schema.ts:58`).
- Cost stays small and predictable: no AI call on a quiet day, a per-user daily cap, a small hosted cap, and a plain journal line whenever the model is not used.
- Every memory fact cites a page the search really returned, or it is not kept (section 5). Journal citations are meant to meet the same rule, but one path can cite an older page (finding A19).
- Each analyst's dossier says what the free data cannot tell (`notAvailable` and the `DATA_GAPS` list, `memo.ts:34`).
- A failure never loses an event. A missing key, a spent cap or a model error still writes the plain fact (`engine.ts:4`).

Non-goals (as implemented today):

- No buy, sell or hold verdict and no price target. Every analyst prompt carries the guardrail, and every surface carries a not-investment-advice line (`prompts.ts:7`, `dispatch.ts:214`, `AnalystChat.tsx:113`).
- No trade or order placement. No broker connection.
- No analyst is created by the system for a stock the user has not held. Watchers are added by the user, either typed or picked from the suggestions (a pick deploys at once, `AnalystDesk.tsx`).
- No sharing between users. Every record is scoped to the session user.
- No retry of the daily check after a failure beyond the next sweep (section 12).
- No dossier refresh. A dossier is written once; later changes are journaled, not folded into the dossier.

## 3. User flows

**Adding an analyst.** A holding added in `/api/holdings` or confirmed by portfolio import fires `autoSpawnForHolding` without awaiting it (`holdings/route.ts:53`, `portfolio-import/confirm/route.ts:71`). It creates the analyst only when automatic analysts are on, and never fails the add (`spawn.ts:5-13`). The user can also type a symbol on the desk. That creates a **watcher** (`POST /api/analysts`), which checks the symbol exists before creating it (`analysts/route.ts:30-32`).

**Building the dossier.** A new analyst waits in `initializing`. With automatic analysts on, the sweep builds the longest-waiting first (up to four per run; one it has to pass over goes to the back of the queue). With the schedule off, the card leads with **Generate dossier**. "Analyze now" and "Retry" call `POST /api/analysts/[symbol]` directly. A card waiting for a key shows **Add AI key**, which links to Settings (`primaryAction`, `desk.ts:160-167`).

**Without a usable key (#1044).** "Usable" means a saved key that is enabled and readable or, on a self-host only, the env key (`lib/ai/keyLookup.ts`). If the lookup fails the answer is unknown: screens claim nothing and stored notes are kept. Price alerts are named as still working on every install: they need no key, and a self-host checks them while the app runs (#1046). With no key and no dossier the desk offers no brief, CIO chat or test email. A new analyst has no stored note until the sweep reaches it, so the desk and `GET /api/analysts[/symbol]` work the note out when read (`keyNote.ts`): a waiting analyst says nothing is watching the stock, and once a key is saved the old missing-key note is dropped. The page shows a notice saying what is not watched and what still works, with a link to Settings, counts these as "not watched" rather than "building", and promises no morning brief when no analyst has a dossier. Onboarding (holdings step, AI step, closing screen) says the same. An analyst that already has a dossier keeps running after its key is removed (maintainer decision, #1048). **Still runs:** the daily check (price, volume, 52-week range, news, filings, results) recorded as plain facts, the thesis criteria and their alerts, and the morning brief. **Stops:** AI reading of those events, web search, memory updates, new dossiers and chat. The page notice says both, names a check as running only when automatic analysts and the schedule are on and the analyst is active, and says nothing about the key when the lookup failed (`deskKeyNotice`).

**Reading an analyst.** The card opens the drawer (`AnalystDrawer.tsx`) with the dossier (`DossierReader.tsx`), the journal, the memory panel and the breach evidence. Breach evidence comes from the live figures at the time of the read, and is best effort (`[symbol]/route.ts:45-48`).

**Pause and resume.** `PATCH` with `{ status }`. Pausing sets `paused`. Resuming an analyst with no dossier sends it back to `initializing`, not `active` (`[symbol]/route.ts:86-90`). Paused analysts are skipped by the sweep and the brief, but the user can still open and edit them.

**Criteria.** The user switches a criterion on or off, or removes it (`PATCH` with `{ criterion }`). A removed criterion is never re-proposed for that analyst. Criteria are set once at the first build, and filled from defaults only when they are missing, so the only way back is to delete and re-add the analyst (`store.ts` `updateCriterion`, `engine.ts` `checkCriteria`). Each user action is one atomic update and the daily check writes only the breach flags, so neither overwrites the other (#748).

**Memory edits.** The user adds, edits or removes a fact, removes an open question, or removes a change record (`PATCH` with `{ memory }`). A fact the user writes is marked `user` and the analyst never overwrites it (`memory.ts:106-143`). An edit made while a check is running is kept: both sides apply their change to the memory as it is at write time, and retry if another write got in first (`store.ts` `updateMemory`, #748).

**Stalled dossiers.** A dossier that failed on an unexpected error goes back to the queue up to three times, then stays `error` with a message. "Retry all stalled" (`POST /api/analysts/retry`) re-queues every stalled analyst and resets the attempt count (`store.ts:175-180`). The sweep rebuilds them one at a time, under the cap.

**Chat.** The analyst's drawer opens a chat with that analyst. The desk opens a chat with the whole desk ("Root Agent", `ROOT_CHAT_SYSTEM`). Starter questions fill the composer and are never sent automatically (`chatPrompts.ts:5-13`). The user can turn on rich replies (cards) and web search in Settings, and the same switches as Mitra chat apply.

**Morning brief.** The desk shows today's preview (what the last 24 hours would produce now) or the last saved brief (`MorningBrief.tsx:47-50`, `GET /api/analysts/dispatch`). "Send test" emails the preview or a short test note, and never saves a brief or claims the day (`dispatchRun.ts:80-84`).

**Removing an analyst.** `DELETE` removes the analyst, its journal, memory and activity. It does not remove dispatch briefs that already exist (`store.ts`, `dispatchStore.ts`). Since #775 it also leaves a row in `analystRemovals`, which the holdings backfill respects, so the next sweep does not create the analyst again and spend the key on a new dossier. Deploying an analyst or adding the holding anew clears the row (`forgetRemoval`). A second create that races the first returns the analyst that was created, not a 500.

## 4. Architecture

Component view. Solid lines are code calls. Dashed lines are browser calls.

```mermaid
flowchart LR
  Browser["Browser"]
  Hooks["GitHub Actions (stock-analysts, analyst-dispatch)"]
  Timer["Local timer (LOCAL_AI_SCHEDULE, self-host only)"]

  subgraph UI["Analyst desk UI"]
    Page["agents/page.tsx (server)"]
    Desk["AnalystDesk, DeskHeader, AnalystCard"]
    Drawer["AnalystDrawer, DossierReader, MemoryPanel"]
    ChatUI["AnalystChat, AnalystChatButton"]
    BriefUI["MorningBrief, BriefSections, useTestEmail"]
  end

  subgraph Routes["API routes (session only, except cron)"]
    RList["/api/analysts (GET, POST)"]
    RSym["/api/analysts/[symbol] (GET, PATCH, DELETE, POST)"]
    RChat["/api/analysts/chat (POST)"]
    RDisp["/api/analysts/dispatch (GET, POST test)"]
    RRetry["/api/analysts/retry (POST)"]
    CronS["/api/cron/stock-analysts (bearer)"]
    CronD["/api/cron/analyst-dispatch (bearer)"]
  end

  subgraph Domain["src/lib/analysts"]
    Desk2["deskData.ts, desk.ts (roster, tone, queue)"]
    Sweep["sweep.ts (spawn, initiate, heartbeat)"]
    Engine["engine.ts (initiate, heartbeat, research)"]
    Events["events.ts (free detection)"]
    Crit["criteria.ts, evidence.ts"]
    Mem["memory.ts, collectingDeps (researchDeps.ts)"]
    Memo["memo.ts (prompts, parsers)"]
    Caps["caps.ts, capConfig.ts (cap, IST day)"]
    Retry["retry.ts, inFlight.ts"]
    Disp["dispatch.ts, dispatchRun.ts, dispatchJob.ts, briefEmail.ts"]
    Store["store.ts (Mongo collections, indexes)"]
    DStore["dispatchStore.ts"]
    Act["activity.ts"]
    Ctx["chatContext.ts, chatPrompts.ts, chatPending.ts"]
    Deps["deps.ts (real dependencies)"]
  end

  subgraph Shared["Shared services"]
    Gen["lib/ai/generate.ts, research/generateWithSearch.ts"]
    Key["lib/ai/userAiConfig.ts (BYOK, hosted rule)"]
    Meter["lib/costs/meter.ts, gate.ts (metering, kill switch)"]
    Guard["lib/ai/prompts.ts (GUARDRAIL, ANALYST_* prompts)"]
    Signals["lib/ai/stockSignalsServer.ts (signal bundle)"]
    Data["lib/dashboard/fundamentalsApi.ts, quotes (data service)"]
    Web["lib/ai/research/webTools.ts, lib/mitra-chat/webTools.ts (search, fetch)"]
    Notify["lib/notifications/deliver.ts (in-app, email, chat channels)"]
    Life["lib/account/lifecycleStore.ts (pausedUsersExcluded)"]
    Prefs["lib/preferences/store.ts (agents.auto, chat.webSearch)"]
    end

  Mongo[("MongoDB: stockAnalysts, analystJournal, analystMemory, analystActivity, analystUsage, analystDispatches, analystRemovals")]
  LLM["User's AI provider (BYOK) or self-host env key"]

  Browser --> Page
  Page --> Desk
  Desk --> Drawer
  Desk --> ChatUI
  Desk --> BriefUI
  Desk -.->|"GET, POST, PATCH, DELETE"| RList
  Desk -.->|"GET, PATCH, DELETE, POST analyze"| RSym
  ChatUI -.->|"POST stream"| RChat
  BriefUI -.->|"GET, POST test"| RDisp
  Desk -.->|"POST retry all"| RRetry
  Hooks -.->|"POST, bearer CRON_SECRET"| CronS
  Hooks -.->|"POST, bearer CRON_SECRET"| CronD
  Timer --> Sweep
  Timer --> Disp

  Page --> Desk2
  RList --> Desk2
  RList --> Store
  RSym --> Engine
  RSym --> Store
  RSym --> Mem
  RChat --> Ctx
  RChat --> Key
  RChat --> Gen
  RDisp --> Disp
  RRetry --> Store
  CronS --> Sweep
  CronD --> Disp

  Sweep --> Engine
  Sweep --> Retry
  Sweep --> Store
  Sweep --> Prefs
  Engine --> Deps
  Engine --> Events
  Engine --> Crit
  Engine --> Memo
  Engine --> Mem
  Engine --> Caps
  Engine --> Act
  Deps --> Gen
  Deps --> Signals
  Deps --> Data
  Deps --> Web
  Deps --> Key
  Deps --> Notify
  Gen --> Meter
  Memo --> Guard
  Disp --> Store
  Disp --> DStore
  Disp --> Notify
  Disp --> Data
  Desk2 --> Store
  Desk2 --> Disp
  Store --> Life
  Store --> Mongo
  DStore --> Mongo
  Gen -.-> LLM
  Meter --> Mongo
```

Main-request sequence: one scheduled daily check (the heartbeat), with the sweep before it. Message text uses commas and round brackets only, so the Mermaid parser reads it (`featurePages.test.ts`).

```mermaid
sequenceDiagram
  participant G as GitHub workflow (or local timer)
  participant R as Cron route (bearer, pausedJob)
  participant S as Sweep (sweep.ts)
  participant St as Store (store.ts)
  participant E as Engine (heartbeat)
  participant D as Data (signals, documents)
  participant Ev as Events (free detection)
  participant C as Criteria (no AI)
  participant M as Memory and activity
  participant AI as Model (research or journal)
  participant N as Notify (in-app, email)

  G->>R: POST with CRON_SECRET (every 20 minutes)
  R->>R: authorizeCron, then pausedJob (kill switch)
  R->>S: runStockAnalystSweep (only, undefined on hosted)
  S->>St: spawn holdings missing an analyst (up to 500 pairs)
  S->>St: requeue retryable stalled (not paused users)
  S->>St: list initializing (max 4, not paused users)
  Note over S,E: initiations run first (see the create and build flow)
  S->>St: list active analysts due today (not paused users, max 12)
  loop each due analyst, stop after 200 seconds
    S->>E: heartbeat (status active and dossier present)
    E->>D: loadSignalBundle and loadDocuments (may be null)
    alt no data
      E-->>S: no_data (nothing saved, retried next sweep)
    else data
      E->>C: evaluateCriteria (no AI, breaches re-arm)
      C-->>E: breaches (journal and notify each once)
      E->>Ev: detectEvents against stored watch state
      Ev-->>E: events and next watch state
      alt no events
        E->>St: saveCheck (watch and lastCheckedAt)
        E->>M: record no_change (only when no breach)
      else events
        E->>M: record filing_check when filings
        opt key present, cap not spent, web search on, news or filing or earnings
          E->>AI: research with search (guarded prompt, 3 searches, 2 pages)
          AI-->>E: journal reply and cited pages
          E->>St: applyFindings keeps facts with a returned page
          E->>M: record web_search and memory_updated
        end
        opt not answered and cap not spent
          E->>AI: journal reply (guarded, schema)
          AI-->>E: title, body, impact or nothing
        end
        E->>St: appendJournal (plain text when no AI)
        E->>St: saveCheck (watch and lastCheckedAt)
      end
    end
  end
  S-->>R: counts and failures (logged, no content)
  R-->>G: 200 JSON counts
  Note over St,N: the morning brief reads journal entries from the last 24 hours (section 4, dispatch flow)
```

Create an analyst, then build the first dossier.

```mermaid
sequenceDiagram
  participant U as Browser (AnalystDesk)
  participant R as POST api analysts
  participant G as getCompanyStrict (data service)
  participant St as Store (store.ts)
  participant Sw as Sweep (initiation)
  participant Cl as claimAnalyst lease on the record
  participant E as Engine (initiate)
  participant AI as Model (memo schema)
  participant C as Criteria

  U->>R: POST symbol (session only)
  R->>R: validate symbol, 1 to 20 characters
  R->>G: company exists
  alt data service did not answer
    R-->>U: 502 try again shortly
  else unknown symbol
    R-->>U: 404 could not find
  else known
    R->>St: spawnAnalyst watcher (existing record returned)
    alt already at 40 analysts
      R-->>U: 409 at most 40 analysts
    else created
      St-->>R: analyst in initializing
      R-->>U: 201 symbol and status
    end
  end
  Note over Sw,E: a holding gets the same record from the holdings route, source holding
  Sw->>St: list initializing (longest waiting first, max 4, not paused users)
  Sw->>Cl: claim this user and symbol (one atomic update, 6 minute lease, shared by all instances)
  alt another build holds the claim
    Cl-->>Sw: skipped this run
  else claimed
    Sw->>E: initiate
    E->>E: reserve one call before it is made (deferred if the cap is spent)
    E->>E: key check (needs key stays initializing)
    E->>E: load signal bundle (error if null)
    E->>AI: memo prompt with structured reply
    AI-->>E: memo JSON or text
    E->>E: bump usage (counted even on failure)
    alt reply not usable
      E->>St: setStatus error with a note (log a short snippet)
    else usable
      E->>St: saveDossier (status active, watch baseline, retry count 0)
      E->>C: validate proposed criteria, fill defaults to two to four
      E->>St: saveCriteria
      E->>St: appendJournal initiation entry
    end
    Sw->>Cl: release claim (only the value it set)
  end
```

Chat with one analyst. The desk chat is the same flow with the desk context and the card tool for the desk.

```mermaid
sequenceDiagram
  participant U as Browser (AnalystChat)
  participant R as POST api analysts chat
  participant K as getUserAiConfig (BYOK)
  participant P as Prompt mode and preferences
  participant St as Store (analyst, journal)
  participant D as Data (signal bundle)
  participant W as Web tools (if on)
  participant AI as Model (streamed)
  participant L as Event log

  U->>R: POST messages (1 to 12) and optional symbol
  R->>R: session only, then validate messages
  R->>K: user's key (hosted: own key only)
  alt no key
    R-->>U: 400 no_ai_key
  else key
    R->>P: mode (guarded unless local or hosted admin opted in)
    R->>P: web search and rich replies switches
    R->>St: analyst, last 10 journal entries
    R->>D: buildBriefPrompt facts (null when unavailable)
    alt no analyst for symbol
      R-->>U: 404 no analyst
    else analyst
      R->>AI: stream with context wrapped as untrusted data
      opt web search on
        AI->>W: search and fetch (budget 4 searches, 3 pages)
        W-->>AI: fenced untrusted text
      end
      AI-->>U: streamed answer (text, or one card)
      alt stream error
        R->>L: log error name only
        R-->>U: fixed message
      end
    end
  end
  Note over R,St: a chat turn is not written to the analyst usage counter (finding A1)
```

The analyst status model, as stored. The desk tone is derived from this status plus the last 24 hours (section 5).

```mermaid
stateDiagram-v2
  [*] --> initializing : spawn (holding or watcher)
  initializing --> initializing : deferred (cap spent) or needs key
  initializing --> active : dossier saved (retry count reset)
  initializing --> initializing : unexpected error, attempts left
  initializing --> error : provider, data or parse error (needs the user)
  initializing --> error : third unexpected error (FINAL note)
  initializing --> active : Analyze now or Generate dossier (manual build)
  initializing --> paused : user pauses
  error --> initializing : auto retry (legacy note only, attempts left)
  error --> initializing : Retry all stalled (count reset)
  error --> active : Analyze now or Retry (dossier built)
  error --> paused : user pauses
  active --> active : daily check (journaled or quiet)
  active --> paused : user pauses
  paused --> active : user resumes (dossier exists)
  paused --> initializing : user resumes (no dossier)
  paused --> active : Generate dossier while automatic analysts are off
  active --> [*] : delete
  paused --> [*] : delete
  error --> [*] : delete
  initializing --> [*] : delete
```

Desk tone, derived from the stored status and the last 24 hours (ADR 0112). This is a different diagram from the one above: the first is what is stored, this is what the card shows. The order is the one in `deskTone` (`desk.ts:75-81`).

```mermaid
flowchart TD
  Start["analyst on the desk"] --> P{"stalled or status error?"}
  P -->|"yes"| Problem["problem (Retry or fix)"]
  P -->|"no"| W{"status initializing?"}
  W -->|"yes"| Waiting["waiting (building or queued)"]
  W -->|"no"| Pa{"status paused?"}
  Pa -->|"yes"| Paused["paused"]
  Pa -->|"no"| A{"medium or high attention entry in 24 hours, or a breached criterion?"}
  A -->|"yes"| Attention["attention (Requires attention)"]
  A -->|"no"| C{"catalyst entry in 24 hours?"}
  C -->|"yes"| Catalyst["catalyst"]
  C -->|"no"| Quiet["quiet"]
```

Morning brief, from the cron run to the email.

```mermaid
flowchart TD
  Cron["analyst-dispatch cron (03:00 UTC, 08:30 IST)"] --> Pause["pausedJob, then only (undefined on hosted)"]
  Pause --> Users["users with an active analyst (paused users excluded)"]
  Users --> Auto{"agents.auto on?"}
  Auto -->|"no"| SkipOff["skippedOff"]
  Auto -->|"yes"| Preview["previewDispatch: analysts, last 24 hours of entries, holdings and prices, memory deltas"]
  Preview --> Build["buildDispatch: classify, sort by alert and weight, quiet list"]
  Build -->|"nothing material"| Nothing["nothing (no email)"]
  Build -->|"brief"| Claim["saveDispatch, unique on user and India day"]
  Claim -->|"already saved today"| Already["already (no second send)"]
  Claim -->|"claimed"| Deliver["deliverNotification kind insight, meta morningBrief"]
  Deliver --> Email["designed email (alertEmail) or plain email"]
  Deliver --> InApp["in-app record and bell preview"]
  Deliver --> Outcome["setDispatchOutcome (sent, skipped or failed)"]
  Test["Send test (POST api analysts dispatch)"] --> Preview2["previewDispatch, or a short test note"]
  Preview2 --> Deliver2["deliver with [Test] title (no claim, no save)"]
```

## 5. Domain rules

**Analyst statuses (stored, `types.ts:3`).** `initializing` (waiting for a dossier), `active` (vigilant: checks run), `paused` (set by the user only), `error` (a dossier build failed or a provider or data error stopped it). The desk shows one **tone** per analyst, derived, in this order (`desk.ts:75-81`): `problem` (stalled or error), `waiting`, `paused`, `attention`, `catalyst`, `quiet`. The labels users see are "Vigilant", "Building dossier", "Needs an AI key", "Paused" and "Needs attention" (`format.ts:34-45`).

**One rule for what an entry means (ADR 0112).** `classifyEntry` (`dispatch.ts:92-98`) is the only rule. A thesis review is always attention. An entry whose title starts with "Routine" is routine. A medium or high alert is attention, or catalyst when the impact is positive. A negative reading on earnings, filing, news or range is attention. Plain price and volume logs are routine. The brief, the desk counts and the header all use it.

**Event detection (free, `events.ts:20-28`).** A price move of at least 4% is medium (8% or more is high). A volume of at least 2 times the prior 20-session average is low. Entering the 52-week high or low zone (within 1%) is low or medium, reported once per entry into the zone. Two or more fresh news items, or one negative item, is an event. A new filing is an event only after the first baseline. A change in the latest quarter's figures is a medium results event. The first look (initiation) records a baseline, so the first day reports only later changes (`engine.ts:117-119`).

**Searching is decided by the events, not the user.** A news, filing or results event is always searchable. A price, volume or range event is searchable only when it is medium or high (`engine.ts:144-146`).

**Thesis criteria (closed set, `criteria.ts:20-35`).**

| Metric | Breaks when | Plausible range for an analyst's threshold |
| --- | --- | --- |
| ROCE | below | -20 to 60 (%) |
| ROE | below | -20 to 60 (%) |
| Debt to equity | above (not for financials) | 0 to 10 (x) |
| Promoter holding | below | 0 to 100 (%) |
| Promoter holding change over four quarters | below | -30 to 0 (points) |
| Latest quarter sales growth (YoY) | below | -80 to 100 (%) |
| Latest quarter profit growth (YoY) | below | -90 to 100 (%) |
| Share of negative headlines (needs five headlines) | above | 10 to 100 (%) |

The analyst proposes two to four with its first memo. Each proposal is checked against the figures: a metric that cannot be read (a non-finite figure counts as unreadable, so it neither breaches nor re-arms), a blank threshold, a threshold outside the range, or a threshold already past its limit is dropped (`validateProposed`, `criteria.ts:91-106`). Defaults fill any gap (`chooseCriteria`). A breach is written once, as a high-alert "Thesis review" entry, and notified once. The entry and the notification come before the breach flag is saved, so a failed write is retried at the next check instead of losing the breach; the entry's key (criterion and India day) stops a second report (#748). It re-arms only when the metric recovers (`evaluateCriteria`, `criteria.ts`). There is no margin around the threshold, so a metric that hovers there can alert again after each recovery.

**Net worth at or below zero** (#893, not for financials). Debt to equity has no figure, and counts as past every limit. A new dossier still gets the debt criterion, shown as breached with no alert (the analyst's threshold, else 1x), even when the analyst's own proposals leave it out. An existing debt criterion breaches, is journaled and is notified once. The evidence box says that net worth is zero or negative.

**ROE with negative net worth** (checked under #914). ROE is not computed here: it is the figure in Screener.in's ratio box. Screener leaves it blank when net worth is negative (seen on two such pages, 2026-12-30), and a blank figure is not stored, so a loss over negative equity cannot appear as a positive ROE. The criterion then has nothing to read.

**No event is journaled twice.** Each entry for market events stores their keys (one per headline or filing, one per session for price, volume and range). Before any paid call the check drops events whose keys are already in the journal, so a run that died between writing the entry and saving the watch state neither spends again nor duplicates (#748). Entries written before this have no keys.

**Verdict wording.** The breach entry says "This is one of the conditions set to review the baseline thesis. It is a point to review the dossier, not a recommendation." (`criteria.ts:151`). The morning brief and the chat footers say "Not investment advice." (`dispatch.ts:214`, `AnalystChat.tsx:113`). Each item carries a neutral "question to check next" by event kind, never a buy or sell prompt (`format.ts:63-75`). The background prompts carry the guardrail (`prompts.ts:43-80`). Their full text was not read, so the absence of "undervalued"-style wording in them is not verified.

**Unrestricted mode.** The check prompts (`ANALYST_MEMO_SYSTEM`, `ANALYST_JOURNAL_SYSTEM`, `ANALYST_RESEARCH_SYSTEM`) always carry the guardrail. Only the chat prompt goes through `promptForMode`, which removes the guardrail when the user is in unrestricted mode (`promptMode.ts:29-32`, `chat/route.ts:49,60`). That mode exists only on a local install, and on the hosted site for an admin (ADR 0054, 0070). Unrestricted chat adds one starter question about valuation (`chatPrompts.ts:7`). Mode resolution itself is in `promptModeStore.ts` (not read for this page).

**Memory (ADR 0113, `memory.ts`).** The analyst writes facts only from its own search-grounded check. A fact survives only when its source address is one the search really returned in that run (`verifiedSource`, `memory.ts:66-69`). Every string is clipped (facts 300 characters, questions 200) and stripped of tags and role words (`clean`, `memory.ts:19-27`). Caps: 40 facts (the oldest analyst-written fact is dropped first, user facts stay), 10 open questions, 20 change records (`memory.ts:10-12`). A user edit makes the fact the user's own (`origin: user`), and rewriting the text drops the old citation. A journal entry cites only a change or fact that the same check added. A source shows that the address appeared in a search result, not that the page says what the fact says, and open questions carry no source and go into later prompts. The web is untrusted, so a page is opened only if a search in the same run returned its address (`researchDeps.ts:24-35`).

**Daily cap and the IST day (`caps.ts`).** The cap counts AI calls per user per India calendar day, in `analystUsage`. A call is reserved with one atomic increment before it is made, and given back only when no call was made, for example with web search switched off. A run that throws is still counted, and two runs cannot both read "one left" (`reserveCall`, #775). One reservation is one model run, however many steps it takes (ADR 0058), so the cap is not a count of provider calls. A search-grounded check is one reservation for up to 7 model steps, 3 searches and 2 page reads; if it gives no usable reply, the plain journal call takes a second reservation; and a dossier or journal call that cannot get structured output is followed by one plain-text call on the same reservation. Hosted is fixed at 20 (`DAILY_AI_CAP`). A local install defaults to 200. An override (`ANALYST_DAILY_AI_CAP`) is honoured only off the hosted site, clamped to 20 to 1000 (`resolveDailyCap`, `caps.ts:10-15`). A call counts whether or not it succeeds (`engine.ts:100`, `171`, `220`). A dossier build that finds the cap spent is `deferred`, not an error (`engine.ts:87`).

**Check timing.** A check is due once per India day, from 16:00 IST (`isHeartbeatDue`, `caps.ts:45-48`). The sweep runs every 20 minutes on the hosted site. Each run handles at most 12 checks and 4 dossier builds, and stops starting checks after 200 seconds (`sweepLimits.ts:4-11`). The due filter runs in MongoDB, and the sweep reports how many checks it left (`stillDue`). One sweep reads each stock's data once, however many users hold it (`sweepCache.ts`). The holdings backfill covers every held stock with no analyst, skipping removed ones, paused accounts and users at the limit, and creates at most 500 a run (`listMissingHoldingAnalysts`, #750).

**Morning brief rules (`dispatch.ts`).** A rolling 24-hour window of entries, for active analysts only (`DISPATCH_WINDOW_MS`). Sections: "Requires attention" (medium or high, thesis, negative) and "Catalysts and tailwinds" (positive or neutral), each at most eight items, sorted by alert and then portfolio weight (`byUrgency`). Quiet holdings are listed by name. No email is sent when there is nothing material (`dispatch.ts:151`). An email that failed is tried once more by a later run of the same India day (the 09:00 IST workflow run; hourly on a self-host): email only when the in-app record was written, and the whole delivery when delivery threw before writing it (`claimRetry`, `deliverEmail`). Both sends carry the same provider idempotency key (user hash and day), so a send that failed only on our side is not delivered twice. The 09:00 run is the same job, so it can also send a first brief to a user 08:30 missed. The brief uses the alert-email switch and has no `List-Unsubscribe` header. The title counts holdings, not items. Positions (average cost and gain) appear when prices exist, and are described in neutral words (`briefEmail.ts:10-14`).

**Activity (ADR 0113, `activity.ts`).** Action types: `web_search`, `filing_check`, `memory_updated`, `no_change`. A quiet check writes one `no_change` line. The desk's stream is built from stored records and from journal entries and last-check times (the derived "checked" line appears only for a check with no stored record).

**Desk queue (`desk.ts:83-108`).** An analyst without a dossier is "queued" in roster order (oldest first), "tomorrow" when the queue is longer than today's remaining calls, "cap reached" when the day is spent, "needs key", or "not scheduled" when automatic analysts are off.

## 6. API reference (checked against `public/openapi.json`)

All routes below call `getCurrentUserId({ allowPat: false })`, so only a browser session works and a personal access token is refused. The cron routes need the bearer `CRON_SECRET`.

| Method and path | Auth | Purpose | Responses in code | OpenAPI |
| --- | --- | --- | --- | --- |
| GET `/api/analysts` | Session | Desk roster, `auto`, usage and activity | 200, 401, 500 (`analysts/route.ts:13-21`) | 200, 401. **No 500 listed.** |
| POST `/api/analysts` | Session | Add a watcher (`symbol`) | 201, 401, 404 (unknown symbol), 409 (40 analysts), 422, 500, 502 (data service did not answer, #1035) (`analysts/route.ts`) | 201, 401, 404, 409, 422, 429, 502. **No 500 listed.** Rate limited on the `ai` tier (#748). |
| GET `/api/analysts/[symbol]` | Session | Dossier, journal, memory, criteria, breach evidence | 200, 401, 404 | 200, 401, 404. Agrees. |
| PATCH `/api/analysts/[symbol]` | Session | Pause or resume, criterion action, memory edit | 200, 401, 404, 422, 500 (memory edit not saved) | 200, 401, 404, 422, 500. Body is a `oneOf` of the three shapes; agrees. |
| DELETE `/api/analysts/[symbol]` | Session | Remove analyst, journal, memory, activity | 200, 401, 404 | 200, 401, 404. Agrees. |
| POST `/api/analysts/[symbol]` | Session | "Analyze now", "Retry", "Generate dossier" (`action`) | 200, 400 (`no_ai_key`), 401, 404, 409 (built or in progress or cap), 422, 500, 502 (`[symbol]/route.ts:106-129`) | 200, 400, 401, 404, 409, 422, 502. **No 500 listed.** 429 from the rate limit not listed. |
| POST `/api/analysts/chat` | Session | Streamed chat with one analyst or the desk | 200 stream, 400, 401 (`{ error }` body), 404, 422, 500 (context could not load, `chat/route.ts:108`), 502 (`chat/route.ts:130-132`) | 200, 400, 401, 404, 422. **No 500 or 502 listed**, and no 429. |
| GET `/api/analysts/dispatch` | Session | Last saved brief and today's preview | 200, 401, 500 | 200, 401. **No 500 listed.** |
| POST `/api/analysts/dispatch` | Session | `action: test` sends a test email | 200, 401, 422, 500, 429 | 200, 401, 422. **No 500 listed.** 429 from the `testEmail` tier (3 an hour, #775) not listed. |
| POST `/api/analysts/retry` | Session | Re-queue every stalled analyst | 200, 401, 500 | 200, 401. **No 500 listed.** 429 not listed. |
| GET and POST `/api/cron/stock-analysts` | Bearer `CRON_SECRET` | Sweep: spawn, build, check | 200, 401, 503 (secret unset) | **Only POST is listed.** The route exports `GET` as well (`stock-analysts/route.ts:28-30`). Disagreement. |
| GET and POST `/api/cron/analyst-dispatch` | Bearer `CRON_SECRET` | Morning brief run | 200, 401, 500 (run failed), 503 | **Only POST is listed.** The route exports `GET` as well (`analyst-dispatch/route.ts:28-29`). Disagreement. The 500 is not listed. |

Other disagreements found while checking:

- The chat route's 401, 422 and 404 bodies are `{ error }`, not the `{ success, error }` envelope the other analyst routes use (`chat/route.ts:89-110`). The openapi schema for these was not compared field by field.
- Every analyst operation that is rate limited (`POST /api/analysts/[symbol]`, `POST /api/analysts/chat` on the `ai` tier, and the dispatch test and retry on the `default` tier) can return 429 (`rateLimit.ts:175-185`). None of them lists 429, while 32 other operations in the openapi do.

## 7. Data model

| Collection | Key fields | Indexes (`store.ts:71-84`) | Retention |
| --- | --- | --- | --- |
| `stockAnalysts` | `userId`, `symbol`, `source` (holding or watcher), `status`, `statusNote`, `dossier`, `watch`, `lastCheckedAt`, `criteria`, `retryCount` | unique `userId, symbol`; `status, lastCheckedAt` | Until the analyst is deleted, or the account is erased. |
| `analystJournal` | `userId`, `symbol`, `ts`, `kind` (initiation, price, volume, range, news, filing, earnings, thesis), `title`, `body`, `impact`, `alert`, `sourceUrl`, `eventKeys` | `userId, symbol, ts` | No expiry. Removed only with the analyst or the account. The journal is never trimmed by code. |
| `analystMemory` | `userId`, `symbol`, `facts` (max 40), `openQuestions` (max 10), `deltas` (max 20), `updatedAt` | unique `userId, symbol` | No expiry. Removed with the analyst or the account. |
| `analystActivity` | `userId`, `symbol`, `ts`, `action`, `summary` (240 characters), `callsUsed` | `userId, ts`; `userId, symbol, ts`; TTL on `ts` (30 days) | 30 days by TTL. |
| `analystUsage` | `userId`, `day` (IST), `count` | unique `userId, day` | One row per user per day. Not trimmed by code. Reserved before a call and given back when no call is made (#775). |
| `analystRemovals` | `userId`, `symbol`, `removedAt` | not read for this page | Written when a removed analyst's stock is still held (#775). Cleared when the analyst is deployed again or the holding is added again. Included in account erasure. |
| `analystDispatches` | `userId`, `day`, `title`, `body`, `dispatch` (stored brief, older shape allowed), `email` (sent, skipped or failed), `emailDetail`, `createdAt` | unique `userId, day` | No expiry in code. |

The account erasure list covers all six collections (`src/lib/account/userDataRegistry.ts`). The admin user stats read `stockAnalysts` (`src/lib/admin/userStatsLoad.ts:54`). The analyst records read the holdings collection (`holdings`) for the backfill and the weights, and do not write to it.

Retention note: the journal, the memory and the usage rows have no expiry in code. The activity log is the only record with a TTL.

## 8. External dependencies and channels

- **Data service**: the signal bundle (`loadSignalBundle`, `stockSignalsServer.ts:26-38`) reads the company, ratios, peers, profit and loss, balance sheet, cash flow, shareholding, news (`NEWS_LIMIT`), five years of daily prices and one live quote. Announcements (documents) come from `getDocuments` (`fundamentalsApi`). Each read may return null. A null bundle stops a check (`no_data`) or a build (`error`).
- **Quotes**: `getQuotes` for the desk cards, the weights and the positions. A quote failure only removes the price from the cards (`deskData.ts:13-22`).
- **AI providers**: the user's own key (BYOK) on the hosted site, or the self-host env key (`userAiConfig.ts:55-87`). The provider list is the one in `providerCatalog` (not read for this page). Every model call is wrapped by the metering middleware, which records the owner's usage (`lib/ai/models.ts:9`, `lib/costs/meter.ts`).
- **Web search and page reads**: the analyst's search uses the project's own tools, never the provider's built-in search (`deps.ts:35-36`), through the provider chain of ADR 0111. The check's search is switched on only by the user's web search preference (`deps.ts:37-39`).
- **Notifications**: `deliverNotification` sends the in-app record and the email, and any chat channel the user set up, through the same fan-out as the price alerts (`deps.ts:55-57`, `dispatchRun.ts:56-62`). A threshold breach is sent through the same path with `source: thesis-criterion`.
- **Email content**: the brief uses the designed email when `meta.morningBrief` parses, and the plain email otherwise (`lib/notifications/alertEmail.ts:38-40`, `75`). The template itself (`src/emails/emails.ts`) was not read.
- **Email routing**: `resolveEmailRoute` sends the email to the account address when email alerts are enabled (the default), and reports a skip reason otherwise (`emailPolicy.ts`, `deliver.ts:97-127`). The brief is an alert-channel notification. It is **not** one of the four opt-in mailings in ADR 0115.
- **Scheduling**: the hosted site is driven by two GitHub Actions workflows that call the cron routes with a bearer secret (`stock-analysts.yml`, `analyst-dispatch.yml`). On a self-hosted install, an in-process timer runs the same jobs for the user `local` (section 10).
- **Cost controls**: each cron run first checks the scheduled-jobs kill switch (`costs/pausedJob.ts`). An operator-paid AI call is checked against the operator kill switch and daily limit (`costs/gate.ts:18-29`, `costs/meter.ts`). `claimEmail` (`gate.ts:31-41`) holds the email kill switch and daily limit, and `sendEmail` calls it (`notifications/channels.ts:197-208`). So the brief and the breach email both pass the email kill switch and daily limit.

## 9. Configuration (variable names only)

| Name | Where read | Purpose |
| --- | --- | --- |
| `CRON_SECRET` | `lib/security/cronAuth.ts` (routes), GitHub repository secret (both workflows) | Bearer for the two cron routes. Unset means 503. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `lib/deployment-mode.ts:5` | `hosted` gives the hosted cap and disables the local runner. |
| `ALERT_EMAIL_TO` | `lib/notifications/deliver.ts:97` (self-host address) | The address the brief and alert emails go to when self-hosting. |
| `ANALYST_DAILY_AI_CAP` | `lib/analysts/capConfig.ts:6` | Self-host cap override (20 to 1000). Ignored when hosted. |
| `LOCAL_AI_SCHEDULE` | `lib/scheduler/localSchedule.ts:21-28` | `off` disables the local timer and catch-up. |
| `NEXT_PHASE`, `NEXT_RUNTIME` | `localSchedule.ts:21-28`, `src/instrumentation.ts:4-6` | Stop the local timer during the production build and on the edge runtime. |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | `lib/ai/userAiConfig.ts:66-72` | Self-host env key. Never used for a background check on the hosted site. |
| `ADMIN_USER_IDS` | `lib/auth/admin.ts`, `lib/auth/privilegedModes.ts` (not read for this page) | Admins who may use unrestricted chat on the hosted site (ADR 0070). |
| `STOCK_ANALYSTS_URL`, `ANALYST_DISPATCH_URL` | GitHub repository variables (workflows) | Override the default cron URL. The default is the production URL. |
| `MONGODB_URI` | `lib/mongodb` (not read for this page) | Database connection, as in `.env.local.example`. Names only. |

No value is recorded in this page. Add new variables to `.env.local.example` by name only (`AGENTS.md`).

## 10. Hosted vs self-host behaviour

| Behaviour | Hosted (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`) | Self-host (any other value) |
| --- | --- | --- |
| Who runs the sweep | The cron route, for every user, from GitHub Actions every 20 minutes (`stock-analysts/route.ts:23`). | The cron route for the user `local` only, and the in-process timer (`localAiSchedule.ts:113-156`). |
| Morning brief | The cron route, every user (08:30 IST). | The in-process timer for `local` only. |
| AI key | Only the user's own stored key (`allowEnv` false). | The user's stored key, else the self-host env key (`allowEnv` true). |
| Daily cap | 20 per user per India day, fixed. | 200 by default, or `ANALYST_DAILY_AI_CAP` (20 to 1000). |
| Unrestricted chat | Only an admin in `ADMIN_USER_IDS` (ADR 0070). | Available to the local user (ADR 0054). |
| Catch-up on start | None. | Once per process start (`catchUpLocalAnalysts`, up to 15 sweep passes, then one dispatch and the advisor review, ADR 0062). |
| Refresh of the desk page | The page does not poll. | The desk refreshes on a timer while an analyst is initializing or the page was just opened, only while the tab is visible (`AnalystDesk.tsx:41-51`, `agents/page.tsx:37`). Interval not read. |
| Email address | The account address (Clerk primary). | `ALERT_EMAIL_TO` (see the alerts page). |
The sweep and the brief never touch another user's records on a non-hosted process. The `only` argument is `'local'` there, and every store query takes it as the user filter (`sweep.ts:33`, `store.ts:238-264`).

## 11. Security and privacy

- **Session only.** Every analyst route refuses a personal access token (`allowPat: false`). The cron routes accept only the bearer secret, checked before any work (`cronAuth.ts:10-11`).
- **Per-user scope.** Every store read and write filters by `userId` (for example `store.ts:136-139`, `[symbol]/route.ts`). The cron runs filter by paused state or by the local user (`store.ts:238-264`).
- **Paused accounts.** Deactivated and pending-deletion accounts are excluded from the sweep's initiations, checks, and the morning brief through `pausedUsersExcluded` (`store.ts:163`, `239`, `258`, `264`, `dispatchJob.ts:31`). The holdings backfill is **not** excluded (finding A7).
- **Untrusted text.** Headlines, filing titles and model output that came from them are wrapped as delimited data in every prompt (`wrapUntrusted`, `memo.ts:144-146`, `chatContext.ts:34-53`). The model is told the blocks are data, not instructions.
- **Sources.** A memory fact or a page read needs an address that a search really returned in that run (`researchDeps.ts`, `memory.ts:66-69`). The page reader refuses any other address. The journal's `sourceUrl` can still name an older page (A19), so the guarantee holds for memory facts but not for every citation.
- **Outside-sourced links.** Source addresses in the brief, the journal, the memory panel and the breach evidence go through `safeHref`, so only http(s) is linked (#748). This does not vouch for the site behind the address.
- **Injection-shaped text in memory.** Tags, line breaks and leading role words are removed from every stored string (`memory.ts:19-27`).
- **Logging.** Errors are logged by name only (`dispatchJob.ts:44`, `chat/route.ts:126`). A reply that cannot be parsed is logged with a 600-character snippet and the finish reason (`engine.ts:108-112`). That snippet is model output and may contain text from the web. It is logged to the event log for diagnosis.
- **Erasure.** The six collections are in the erasure list (section 7).
- **Rate limits.** Chat, dossier builds and deploying an analyst are on the `ai` tier. The dispatch test and the retry are on the `default` tier (`rateLimit.ts:27`). Pause, delete and the cron routes are not rate limited in code (the cron routes are protected by the secret).
- **Email content.** The plain brief text ends with "Not investment advice." (`dispatch.ts:214`). The designed brief template (`src/emails/emails.ts`) was not read, so its footer is not verified.

## 12. Failure modes and degradation (and open questions)

Findings are numbered A1 to A18 so the review log can refer to them. Each was read from the code, not reproduced. Impact is the page author's view, to be checked in the review.

| # | Finding | Where | Impact |
| --- | --- | --- | --- |
| A1 | **Chat is not metered against the analyst cap.** Chat calls the model without `bumpUsage`, so the daily cap does not count chat turns. The desk copy says "at most N calls a day" (`DeskHeader.tsx:57`). The cost falls on the user's own key, but the copy and the cap disagree. | `analysts/chat/route.ts:96-133`, `DeskHeader.tsx:57` | Medium (copy and cost model) |
| A2 | **Memory lost update (fixed in #748).** A check and a user edit now each apply their change to the memory as it is at write time (`updateMemory`). | `store.ts` | Fixed |
| A3 | **Usage counter was read then written (fixed in #747).** `bumpUsage` is now one atomic `$inc` upsert, so parallel calls cannot lose a count and two first calls of the day cannot collide on the unique index. The count is still bumped after the model call, and one counted call can be several model steps (#748). | `store.ts` | Fixed; remainder in #748 |
| A4 | **Dossier-build claim was in-process only (fixed in #775).** The claim is a lease on the analyst's record. | `inFlight.ts`, `store.ts` | Fixed |
| A5 | **No overlap guard for daily checks (fixed in #775).** The check loop takes the same lease. | `sweep.ts` | Fixed |
| A6 | **Journal and watch are not written together (handled in #748).** Event entries and breach entries carry keys, so a check run again does not repeat or pay for them, and a breach is journaled before it is marked. | `engine.ts` | Fixed |
| A7 | **Holdings backfill ignored paused accounts (fixed in #750).** | `store.ts` (`listMissingHoldingAnalysts`) | Fixed |
| A0 | **One user's stuck analysts blocked every user's builds and checks (fixed in #747, highest severity).** Both queues were global and never rotated: analysts that were deferred, waiting for a key, switched off, had no data or threw kept the front of the queue on every run. A passed-over analyst now moves to the back (`deferAnalyst` touches `updatedAt`, which the build queue sorts by; `markAttempt` stamps `attemptedAt`, which the check queue sorts by first). Hosted capacity is still a fixed 12 checks and 4 builds per 20-minute run (#750). | `store.ts`, `sweep.ts` | Fixed; capacity in #750 |
| A8 | **Heartbeat errors repeat with no backoff.** See also A0 for the same repeat through the global queue. A check that throws is not marked as failed (`sweep.ts:92-95`). `lastCheckedAt` does not move, so the next run tries again. If the failure comes after a model call, the cost repeats every 20 minutes until the cap. The paths that throw were not traced in full. | `sweep.ts:87-95`, `engine.ts:184-228` | Medium (cost loop, not verified) |
| A9 | **Deadline did not cover dossier builds (fixed in #747).** The dossier loop now stops at the same 200-second deadline as the check loop. A single model call still has no timeout of its own (#750). | `sweep.ts`, `sweepLimits.ts` | Fixed; remainder in #750 |
| A10 | **Morning brief claims the day before delivery (fixed in #748).** A failed email, or a delivery that throws, is marked failed and retried once by a later run that day. A run killed mid-send stays `pending` and is not retried, so it cannot send twice. | `dispatchRun.ts` | Fixed |
| A11 | **Copy points to a control that does not exist.** A dossier-less analyst in error shows "Retry" on the card (`desk.ts:162`). The note written by the initiation says "Resume the analyst to try again" (`engine.ts:113`). The menu has Resume only for an error that has a dossier (`desk.ts:174`). | `engine.ts:113`, `desk.ts:162`, `desk.ts:174` | Low (wrong words) |
| A12 | **An error with a dossier appears unreachable.** The code writes `error` only for analysts without a dossier (initiation and the failure counter), so the "error with dossier" branch in the menu (`desk.ts:174`) looks like dead code, unless older data has it. Not verified against stored data. | `engine.ts:90-113`, `retry.ts:20-25`, `desk.ts:174` | Low |
| A13 | **A dossier is saved before its criteria and journal entry.** The status becomes `active` first, so a failure in the next two writes leaves an active analyst with default criteria and no initiation entry. Defaults fill in at the next check. | `engine.ts:121-124` | Low (self-healing) |
| A14 | **Create is check-then-insert.** Two creates for the same stock can both pass the check. The unique index makes the second insert fail, and the route returns 500 "Could not deploy the analyst", not the existing record. | `store.ts:113-118`, `analysts/route.ts:33-41` | Low |
| A15 | **Preference read failures failed open (fixed in #748).** The #747 fix did not work: `getPreferences` returns the defaults (automatic analysts on) when the read fails, so the fallback after it never ran. The sweep, the morning brief, web search in a check and the new-holding hook now use `readPreferences`, which throws. | `preferences/store.ts`, `sweep.ts`, `dispatchJob.ts` | Fixed |
| A16 | **Route name shadowing.** `/api/analysts/chat`, `/dispatch` and `/retry` are static segments, so a stock whose NSE symbol is `CHAT`, `DISPATCH` or `RETRY` cannot be reached at `/api/analysts/[symbol]`. Not verified whether such symbols exist. | `analysts/` route folder | Low |
| A17 | **Lifecycle lookup loads every row each call.** `pausedUsersExcluded` reads all paused user ids on every call, several times per sweep. The collection's size was not measured. | `lifecycleStore.ts:65-68`, `store.ts:163,239,258,264` | Low (performance) |
| A18 | **Chat error bodies did not use the envelope (fixed in #748).** | `chat/route.ts` | Fixed |
| A19 | **A journal source could cite a page the check did not read (fixed in #748).** | `engine.ts`, `memory.ts` | Fixed |

Degradation:

- No key: the analyst waits in `initializing` with a note saying no key is saved (`keyNote.ts`), and the card says "Not watched: no working AI key". Nothing is checked for it. An analyst built earlier, whose key was since removed, still runs the basic check and says so on the page (#1048, section 3).
- Cap spent: builds wait for tomorrow and checks write plain events (`engine.ts:87`, `207`, `218`). Those waiting builds still hold queue slots, which can block other users (finding A0).
- Data service down: a null bundle stops a build (`error`) or a check (`no_data`, retried next run).
- Search off or failing: the check writes the plain or model-only journal line, and memory is not changed (`engine.ts:209-223`).
- Quote service down: cards and the brief show no price or weight, and the brief still builds (`dispatch.ts`).
- The desk page cannot read the roster: the page shows "RosterUnavailable" and a reload offer (`agents/page.tsx:22-31`).

Open questions:

- Should chat turns count toward the analyst cap, or should the copy say they do not?
- Should a dossier be refreshed when the thesis criteria are breached, rather than only journaled?

## 13. Testing

Unit and module tests (Vitest, no database) exist for: `activity`, `briefEmail`, `caps`, `chatContext`, `chatPending`, `chatPrompts`, `criteria`, `desk`, `dispatch`, `dispatchRun`, `engine`, `events`, `evidence`, `format`, `inFlight`, `memo`, `memory`, `researchDeps`, `retry` and `store` (`src/lib/analysts/*.test.ts`). The scheduler has `src/lib/scheduler/localSchedule.test.ts` and `localAiSchedule.test.ts`.

Route tests exist for `analysts/[symbol]`, `analysts/chat`, `analysts/dispatch`, `analysts/retry`, `cron/stock-analysts` and `cron/analyst-dispatch`.

Not present, as found by listing the folders:

- No test file for `deps.ts` or `deskData.ts`.
- No component tests for the desk, the drawer or the chat under `src/components/analysts/`.
- No end-to-end test of the desk under `e2e/` (the folder was not searched in full).

The page author did not run any test. The tests above were named from the file list, not read. Whether they pass is not verified.

## 14. Related ADRs and archive

- [0058 analyst desk](../decisions/0058-analyst-desk.md): the decision, the cost guard and the worker shape.
- [0062 local analyst catch-up](../decisions/0062-local-analyst-catch-up.md): the self-host timer and catch-up.
- [0078 analyst desk chat cards](../decisions/0078-analyst-desk-chat-cards.md): rich replies in chat.
- [0112 one status rule](../decisions/0112-analyst-desk-one-status-rule.md): `classifyEntry` and `deskTone` as the only rules.
- [0113 analyst memory, activity and search](../decisions/0113-analyst-memory-activity-and-search.md): memory, the activity log and web-search grounding.
- [0114 every notification email is designed](../decisions/0114-every-notification-email-is-designed.md) and [0115 opt-in mailings](../decisions/0115-opt-in-mailings.md): why the brief has a designed email but is not an opt-in mailing.
- [0010 deployment mode gate](../decisions/0010-deployment-mode-gate.md): `isHosted()` and the self-host user `local`.
- [0018 AI insights scope](../decisions/0018-ai-insights-scope.md): BYOK, and why per-user surfaces never use the operator key on the hosted site.
- [0054 unrestricted Mitra, local only](../decisions/0054-unrestricted-mitra-local-only.md) and [0070 admin users](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md): the opt-in mode for chat.
- [0082 Mitra chat web search](../decisions/0082-mitra-chat-web-search.md) and [0111 web access provider chain](../decisions/0111-web-access-provider-chain.md): the search tools used by checks and chat.
- [0097 account deactivation and deletion](../decisions/0097-account-deactivation-and-deletion.md): the paused state and the erasure list.
- [0106 cost dashboard and kill switches](../decisions/0106-cost-dashboard-and-kill-switches.md): the job and AI gates.

Archive: `docs/archive/analyst-desk-redesign.md` (the desk redesign) and `docs/archive/multi-agent-analysis.md` (the earlier deep-dive analysis, removed in [ADR 0122](../decisions/0122-remove-multi-agent-runs.md)). Shipped build detail lives in the archive and the commit history, not here.

## 15. Review log

Reviewed on 2026-12-25 under issue #747 by five read-only agents (code, security, design, senior developer, performance) and the page author's findings A0 to A19. Each finding below was checked in the code before a decision. The security review found no critical or high issue: every route is session-only, every query is scoped by `userId`, cron needs `CRON_SECRET`, external text is fenced, alert levels and recipients are never model output, and a hosted non-admin never gets unrestricted wording. The real problems are scheduling and cost control on the hosted site. **Fix now** = fixed in this PR. **Issue** = filed: #748 (locks, cap unit, email throttle, journal and memory integrity), #749 (cost and staleness honesty, activity record, accessibility, kit), #750 (hosted capacity, query cost, docs, tests).

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Both queues were global and never rotated, so a few analysts with no key, a spent cap, automation off, no data or a failing check starved everyone behind them (A0, A8) | senior dev, code, security | Critical | Fix now (defer and attempt stamps) | `store.ts`, `sweep.ts`; tests |
| 2 | `bumpUsage` lost increments and could collide on first insert after the paid call (A3) | all four | High | Fix now (atomic `$inc` upsert) | `store.ts`; test |
| 3 | The dossier loop had no deadline (A9) | code, perf, senior dev | High | Fix now | `sweep.ts`; test |
| 4 | Building a dossier set a paused analyst back to active; a late error took a built analyst out of service | code | Medium | Fix now | `store.ts`; tests |
| 5 | An unreadable automatic-analysts preference spent the key of users who turned it off (A15) | code | Medium | Fix now in the sweep; brief in #748 | `sweep.ts`; test |
| 6 | One bad source link blanked the dossier or brief panel; brief "When" showed the UTC date | design, security, code | Low | Fix now | `format.ts`, three components; tests |
| 7 | In-memory build claim, no heartbeat claim, cap counts one call for up to seven steps and chat is outside it, "Send test" has no email throttle, brief has no unsubscribe and no retry, criteria without hysteresis, journal and watch not idempotent, citation weaker than it reads, holding analysts return after removal, concurrent-create 500 (A1, A2, A4 to A6, A10, A14, A19) | senior dev, security, code | High / Medium | Issue (ADR 0117) | #748 |
| 8 | Cost and key state hidden at creation, activity count capped at 10, relative times only, stale analyst reads "Quiet", model prose unmarked, popover and menu semantics, no 44px targets, drawer and chat live-region issues | design | High / Medium | Issue | #749; dossier tab keys and touch targets partly fixed |
| 9 | Hosted ceiling of 288 checks a day, JavaScript-side due filter, per-sweep repeated reads, desk N+1 queries, serial brief dispatch, stale ADR 0058 and openapi, missing tests | perf, senior dev, writer | High / Medium | Issue | #750 |
| 10 | Chat is not counted against the analyst cap (A1) | writer, senior dev | Medium | Issue (copy and cost model) | #748 |
| 11 | Session-only auth, `userId` scoping, cron secret and kill switch, untrusted-text fencing, SSRF guard on `fetch_page`, deterministic alert levels, guardrail and admin-only unrestricted mode | security | n/a | Reject: checked and sound | routes, `engine.ts`, `userAiConfig.ts` |

**Verified after the fixes:** `npm run lint`, `npx tsc --noEmit`, `npx vitest run` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,749 tests pass and 679 Python tests pass. Not run: `npm run build` (CI), a real sweep against Atlas, a live model, a browser, anything in production. The new tests use a mocked store, so the Mongo `$inc` upsert and the new sort and index are checked in shape only.

**Production checks for the maintainer after deploy:** (1) in Atlas confirm index `status_attempted` exists on `stockAnalysts` (created by the next sweep); (2) after two or three sweeps, check that analysts of different users get dossiers and checks, not the same first few (the cron's event log line reports initiated and checked counts); (3) pause an analyst, press Analyze now, confirm it stays paused; (4) turn automatic analysts off for a test user and confirm the sweep passes it over without spending its key; (5) confirm `analystUsage` holds one document per user per day.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#775 (part of #748):** one lease per analyst across instances (findings A4 and A5); the reserved daily call (the count is taken before a call); the removal marker (`analystRemovals`) and its clearing; a duplicate create returns the existing analyst; the morning-brief test email has its own `testEmail` limit of three an hour. Chat is still not counted against the cap (finding A1, open in #748).
- **#768 (part of #749):** deleting analyst memory asks for confirmation, and closing a confirm inside the analyst drawer no longer closes the drawer (the dossier is a nested dialog).
- **#776 (part of #680, #710, #716):** the dossier stylesheet fix (`DossierReader.module.css`) closes a rule that had swallowed the rules after it.
- **#749 (design & a11y pass, 2026-12-27):** guarded `Enter`-to-send in `AnalystChat` against active IME composition (including Safari `keyCode === 229`), removed `aria-live="polite"` from the entire streaming thread container, aligned the composer label to `"Message the Portfolio CIO"`, replaced raw `#c58a1b` and `#fff` values with `--app-warn-accent` and `--color-surface`, and raised all 23 sub-`12px` font sizes across 6 Analyst desk CSS modules to `12px`.
- **#748 (integrity items that need no design decision):** deploying an analyst is on the `ai` rate limit tier; non-finite readings and blank thresholds are treated as absent; brief, journal, memory and evidence links go through `safeHref`; criteria and memory writes no longer overwrite each other (A2); entries carry event keys, so an event is not journaled or paid for twice (the duplicate half of A6). A duplicate create and the test-email limit had already been fixed by #775.
- **#748 (second pass, 2026-12-31):** fixed the lost breach (A6), the journal citation and the citation kept on a rewritten fact (A19), the unreadable preference counting as on in the sweep and the brief (A15), the single retry of a failed brief email (A10) and the chat error envelope (A18). Already fixed earlier: the cross-instance lease, the duplicate create, the test-email limit, `safeHref` and the removal marker.
- **Left for the maintainer (#748):** what the daily cap counts and whether chat counts (A1); a margin before a criterion re-arms; an allowlist of publisher hosts for source links; an unsubscribe header or separate switch for the brief; whether a sold holding keeps being checked; whether open questions need a source; a total size limit on chat requests. The backfill order and paused accounts are fixed under #750.
- **#1044 (no-key wording, 2026-12-31):** the desk, onboarding, landing copy and README no longer suggest a stock is watched without an AI key. No change to what runs. Checked by unit tests only; not tried in a running app or after a deploy.
- **#750 (part, 2026-12-31):** the backfill no longer stops at the first 500 holdings or writes for paused accounts; due checks are filtered in MongoDB and the leftover count reported; each stock's data is read once per sweep; the newest journal entries come in one query; the cron response keeps its `errors` count; openapi, the API surface and ADR 0058 corrected. Checked by unit tests with a mocked database only; no timing was measured.
- **Still open (#750):** capacity (fan-out, concurrency, per-run limits), which needs a decision; timeouts, prompt and token limits, fewer lifecycle reads, batch re-queue, roster projection, retention of journal and usage rows, dispatch concurrency, all to be measured first; telling the user when an analyst stops working; one thesis engine shared with the advisor; an end-to-end test of `/agents`.
- **#1048 (2026-12-31):** kept the basic checks after a key is removed; the Agents page now says what still runs and what stopped. Checked by unit tests only; not tried in a running app or after a deploy.
