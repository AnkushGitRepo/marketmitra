# Mitra memory, skills and learning harness

> **Scope.** This is page 3 of 3 for the Mitra chat feature. The set is split in three so each page stays readable:
> [`mitra-chat.md`](./mitra-chat.md) covers the core chat (threads, streaming, files, models, context), and
> [`mitra-chat-tools.md`](./mitra-chat-tools.md) covers the tools and rich replies. This page covers how Mitra
> **remembers and improves**: durable memory, skills (SKILL.md workflows), the online experience loop, the offline
> eval harness, playbooks and prompt composition, the activity page, the weekly summary email, and the cost controls
> for the background learning calls. Architecture here is described from the code as it is today.

## 1. Summary and status table

Mitra learns in four separate ways. They differ in who writes the data, whether an AI call is made, and whether the
change reaches the model at all.

- **Memory** (`src/lib/mitra-chat/memory/*`, ADR 0083). Short facts the user stated about themselves, saved by the
  `remember` tool during a chat or typed in Settings. Up to 100 per user, each at most 300 characters. The saved text is
  injected into later system prompts as background. No extra AI call is made to save a memory: it rides on the chat turn
  the model is already running.
- **Skills** (`src/lib/mitra-skills/*`). SKILL.md workflows: built-in files in the repository `skills/` folder, plus
  per-user skills created in the Skill Vault or proposed by Mitra and confirmed by the user. A skill is prompt text, not
  code and not a tool. It can never add a tool to the chat.
- **Online experience loop** (`src/lib/mitra-harness/experience/*`, ADR 0090). Opt-in. After a thumbs-down, a Redo, a
  tool failure or a step-limit hit, at most one short workflow habit may be distilled by a single model call, capped at
  5 per user per UTC day. Habits are injected into later prompts as non-authoritative hints. The feature is **off by
  default** (`src/lib/preferences/schema.ts:38`).
- **Offline eval harness** (`evals/mitra-eval/*`, `evals/harness2_adapter/*`, ADR 0089 and 0091). Deterministic tests
  of the prompt and tool surface run in `npm test`. A Python adapter proposes playbook edits as a diff for a maintainer
  to review. Nothing here runs against user data or changes live behaviour on its own.

Two more surfaces sit beside these: the **activity page** (`/mitra-activity`), which shows alert changes Mitra made and
not learning, and the **weekly summary email** (ADR 0115), which is free, opt-in and sent once per week.

Three things on this surface need special care, and section 11 covers them:

- **Learned content is per user.** Every memory, skill, habit and ledger row is keyed by `userId` and read only for that
  user. The only content shared by everyone is the built-in skill files and the playbook code, both of which change
  through a pull request. No path found in this review lets one user's learned content change another user's answers
  (section 11, finding list M3 and M4 are about the same user's own later sessions, not other users).
- **Learning costs the user, not the operator, on the hosted site.** Hosted chat turns and reflection calls use only the
  user's own stored key. The operator key is used only on a self-host install (section 10).
- **The guardrail stays last.** `composeMitraPrompt` appends the `GUARDRAIL` footer after every memory, habit and skill
  block (`src/lib/mitra-harness/composePrompt.ts:132`). Learned text can shape style and workflow, but the code does not
  let it override that footer.

| Item | Value |
| --- | --- |
| Owner area | `src/lib/mitra-chat/memory/` (store, rules, tools, context, schema, names), `src/lib/mitra-chat/memoryFileStore.ts` (an in-memory file store used as a test double, not the memory store), `src/lib/mitra-skills/` (format, store, tools, proposal, palette, built-ins), `src/lib/mitra-harness/` (composer, experience, feedback, ledger, redo, playbooks, eval adapter). |
| Entry points | Chat routes that wire all of this: `src/app/api/mitra/conversations/[id]/messages/route.ts` (workspace) and `src/app/api/ai/chat/route.ts` (drawer, the `AiWidget`). Memory API: `src/app/api/mitra/memories/route.ts`, `memories/[id]/route.ts`. Skill API: `src/app/api/mitra/skills/route.ts`, `skills/[name]/route.ts`, `skills/[name]/rollback/route.ts`. Experience API: `src/app/api/mitra/experience/route.ts`, `experience/[id]/route.ts`. Feedback: `src/app/api/mitra/conversations/[id]/feedback/route.ts`. Activity: `src/app/api/mitra-activity/route.ts`, page `src/app/(app)/mitra-activity/page.tsx`. Cron: `src/app/api/cron/send-mitra-summary/route.ts`, workflow `.github/workflows/send-mitra-summary.yml`. |
| UI | `src/components/settings/MemoryPanel.tsx` and `ExperiencePanel.tsx` (Settings), `src/components/mitra-chat/MemoryChip.tsx` (undo chip in a turn), `SkillVaultDrawer.tsx` (skill management), `SkillProposalCard.tsx` (Save Skill confirmation), `MessageView.tsx` (renders the chips and cards). |
| ADRs | [0083](../decisions/0083-mitra-memory.md) (memory), [0089](../decisions/0089-mitra-harness-architecture.md) (harness foundation), [0090](../decisions/0090-mitra-online-experience-loop.md) (online loop), [0091](../decisions/0091-mitra-offline-eval-harness2-adapter.md) (offline evals and adapter), [0114](../decisions/0114-every-notification-email-is-designed.md) and [0115](../decisions/0115-opt-in-mailings.md) (summary email), [0030](../decisions/0030-intelligent-stop-loss-and-mitra-alert-tools.md) (activity log). |
| Issue | [#752](https://github.com/AnkushGitRepo/marketmitra/issues/752) (documentation). Build issues named in the code: #402 (memory), #478 (harness foundation), #480 (online loop), #482 (offline evals), #559 (reply language), #649 (summary email). |
| Last reviewed | 2026-12-25, read from code by the page author. No tests were run, no database or network calls were made, and no `.env` file was read. `public/openapi.json` was compared by path, method, request body and response codes. Live cron timing, the mail provider, the production cost of reflection calls and GitHub schedule delays were not verified. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Memory save by the model (`remember`) and removal (`forget`) | Built. Workspace and drawer. Off with attachments in the workspace. |
| Memory in Settings (list, add, edit, delete one, clear all) | Built (`/api/mitra/memories`, `/api/mitra/memories/[id]`). |
| Memory injected into prompts | Built. Up to 40 newest memories per turn. |
| Skill Vault (create, edit, toggle, delete, import SKILL.md, rollback) | Built (`/api/mitra/skills`, `[name]`, `[name]/rollback`). |
| Skill proposal by the model (`create_skill`, `update_skill`) | Built. Workspace only, no attachments, not in advisor mode. Needs a click on Save Skill. |
| Slash command that loads a skill | Built. Matches an enabled skill's `slashCommand`. |
| Online experience loop (distil one habit from a flawed turn) | Built. Opt-in and capped at 5 per user per UTC day. |
| Manual learned habits in Settings | Built (`POST /api/mitra/experience`). Stored with evidence label `thumbs_down` (finding M8). |
| Redo (regenerate) with a rejection hint | Built. Session-only hint, plus the reflection above when learning is on. |
| Turn ledger (per-turn diagnostics record) | Written on every turn, 90-day retention. No runtime reader (finding M14). |
| Offline deterministic eval (`npm test`) | Built. Runs in CI. |
| Harness² adapter (Python, proposes playbook diffs) | Built as an offline tool. Its proposal generator was not read in full (section 13). |
| Weekly Mitra summary email | Built. Monday 08:30 IST, opt-in, once per user per week. |
| `/mitra-activity` page | Built. Shows alert actions only, not memory, skills or habits. |

## 2. Goals and non-goals

Goals (as implemented):

- Mitra tailors its answers to what the user has said, without the user repeating it each time. The memory rules
  (`rules.ts:7-14`) cap the store and the prompt so this stays small.
- Every saved memory must be supported by words the user actually typed. A file, a web page or a tool result cannot
  create one (`rules.ts:55-59`, `rules.ts:80`).
- Learned habits never weaken the guardrail or the user's current request. The habit block says so in its header
  (`experience/rules.ts:116`), and the guardrail footer is appended last (`composePrompt.ts:132`).
- Background learning stays cheap and bounded: one model call at most per gated turn, 5 per day, 320 output tokens
  (`experience/rules.ts:15`, `reflector.ts:41-42`).
- The user can see, edit, pause and delete everything that is learned (section 3).

Non-goals (as implemented today):

- No memory of identity, bank or login details (`rules.ts:29-41`, `schema.ts:6-13`).
- No cross-user learning. Nothing learned for one user is read for another user (section 11).
- No automatic skill saving. A proposed skill is only saved after the user clicks Save Skill (`SkillProposalCard.tsx:20-45`).
- No learning from attachments. Reflection is fenced off when a file is attached (`rules.ts:146-147`), and the model
  cannot save a memory or a skill while a file is attached (`messages/route.ts:283`, `messages/route.ts:325`).
- No fine-tuning and no model weights change. Everything learned is prompt text, rows in MongoDB, or code reviewed in a
  pull request.

## 3. User flows

**Mitra remembers a fact.** The user says something durable, such as their time horizon. The model calls `remember`
with a one-sentence `text` and the exact `quote` from the user's message. The code checks the quote, the sensitive-data
patterns and duplicates, then saves it with source `chat`. The chat shows a **Remembered** chip with an **Undo** button
(`MessageView.tsx:89`, `MemoryChip.tsx:40`). Undo deletes that memory by id (`MemoryChip.tsx:21`).

**The user adds or edits a memory.** Settings lists every memory newest first (`MemoryPanel.tsx:27`). The user can add a
fact (source `manual`), edit its text or kind (`PATCH`), delete one, or clear all. A memory the user wrote is not marked
as protected: the model can later overwrite it through a duplicate match (finding M2).

**The user forgets a fact.** Either the user asks in chat (the model calls `forget` with the id, `tools.ts:43-54`), or
the user deletes it in Settings. A forgotten memory has no undo in the chat.

**Mitra proposes a skill.** The user asks Mitra to save a workflow. The model calls `create_skill` or `update_skill`. The
server validates the draft and returns `awaiting_confirmation` with a preview (`skillProposal.ts:63-143`). The loop
stops at that point (`skillProposal.ts:177-184`, `messages/route.ts:398`). The chat shows the **Save Skill** card. Only
the Save click writes to the store. Cancel posts a "did not save" message (`skillProposal.ts:161-174`).

**The user manages skills.** The Skill Vault lists built-in and custom skills, edits their text, toggles them, imports a
SKILL.md file, deletes a custom skill, or rolls back to an earlier version (section 6). Deleting a built-in override
restores the built-in default (`skillStore.ts:262-266`).

**The user runs a skill.** Typing a matching slash command (for example `/ipo`) loads that skill's full text into this
turn (`messages/route.ts:303-307`). Otherwise the model sees a short index of enabled skills and may call `load_skill`
(`skillFormat.ts:218-228`, `skillTools.ts:26-46`). The skill text is fenced as data (#773): it sits between `<skill_body>` tags below a policy anchor, any copy of those tags inside the text is removed, each index description is reduced to one tag-free line, and `load_skill` returns the same fenced text (`formatActivatedSkillPrompt`, `skillFormat.ts`). The guardrail is still appended after it.

**Mitra learns from a bad turn (opt-in).** The user turns on adaptive learning in Settings (default off). A thumbs-down
on a reply, a Redo, a tool failure or a step-limit hit can trigger one reflection call. If the model returns a valid
habit, it is saved or merged, and later turns may use it (section 4, sequence 4).

**The user reviews habits.** Settings shows each habit with its scope, trigger and rule, the day's count against the
cap, and pause, edit, delete or clear controls (`ExperiencePanel.tsx`, `experience/route.ts:16-32`).

**The weekly summary.** Each Monday the user who opted in receives one email with the questions they asked Mitra that
week, the alerts that fired, and the size of their portfolio and watchlists (section 4, sequence 6). A quiet week sends
nothing.

**The activity page.** `/mitra-activity` lists the alerts Mitra created, changed, paused or resumed, each with its
reason. It does not list memories, skills or habits (section 5).

## 4. Architecture

Component view. Solid lines are code calls. Dashed lines are browser or HTTP calls.

```mermaid
flowchart LR
  User["User (chat, Settings, Skill Vault, email)"]
  Browser["Browser components"]
  Chat["Chat routes (workspace messages route, drawer ai chat route)"]
  Compose["composeMitraPrompt (mitra-harness/composePrompt.ts)"]
  Model["Model call (user key on hosted, env key on self-host)"]

  subgraph Mem["Memory (mitra-chat/memory)"]
    MTools["tools.ts (remember, forget)"]
    MRules["rules.ts (quote check, sensitive check, duplicates, caps)"]
    MStore["store.ts (mitraMemories)"]
    MCtx["context.ts (buildMemoryContext)"]
  end

  subgraph Sk["Skills (mitra-skills)"]
    STools["skillTools.ts (load_skill, list_skills, create_skill, update_skill)"]
    SProp["skillProposal.ts (stage draft, stop condition)"]
    SFmt["skillFormat.ts (format, safety regex, prompt text)"]
    SStore["skillStore.ts (agentSkills, version snapshots)"]
    SBuilt["builtInSkills.ts (skills folder, read from cwd)"]
  end

  subgraph Harn["Harness (mitra-harness)"]
    Exp["experience/context.ts and rules.ts (gate, check, select)"]
    Refl["experience/reflector.ts (one model call)"]
    EStore["experience/store.ts (mitraExperience, mitraReflectionUsage)"]
    FB["feedback.ts and feedbackStore.ts (mitraFeedback)"]
    Ledger["ledger.ts and ledgerStore.ts (mitraTurnLedger, write only)"]
    Play["playbooks (catalog, select)"]
  end

  subgraph Mail["Summary email"]
    Cron["cron send-mitra-summary (bearer, Monday)"]
    Job["mailings/job.ts and run.ts (audience, claim, send)"]
    Stats["mitraStats.ts and mitraSummary.ts (week counts, email input)"]
  end

  subgraph Eval["Offline eval (not in the request path)"]
    Runner["evals/mitra-eval (runner, cases, run-cli)"]
    Adapter["evals/harness2_adapter (Python, proposes diffs)"]
  end

  DB[("MongoDB: mitraMemories, mitraExperience, mitraReflectionUsage, mitraFeedback, mitraTurnLedger, agentSkills, mitraActions, mailingLog")]

  User --> Browser
  Browser -.->|"GET, POST, PATCH, DELETE"| MemRoutes["/api/mitra/memories and [id]"]
  Browser -.->|"GET, POST, PATCH, DELETE, rollback"| SkRoutes["/api/mitra/skills, [name], rollback"]
  Browser -.->|"GET, POST, PATCH, DELETE"| ExRoutes["/api/mitra/experience and [id]"]
  Browser -.->|"POST feedback"| FBRoute["/api/mitra/conversations/[id]/feedback"]
  Browser -.->|"GET"| ActRoute["/api/mitra-activity"]
  MemRoutes --> MStore
  SkRoutes --> SStore
  ExRoutes --> EStore
  FBRoute --> FB
  FBRoute --> Refl

  Chat --> MCtx
  Chat --> Exp
  Chat --> STools
  Chat --> MTools
  Chat --> Compose
  Compose --> Play
  Compose --> Model
  Chat --> Ledger
  Chat --> Refl
  MCtx --> MStore
  MTools --> MRules
  MTools --> MStore
  STools --> SProp
  STools --> SStore
  SProp --> SFmt
  SStore --> SFmt
  SStore --> SBuilt
  Exp --> EStore
  Refl --> Model
  Refl --> EStore
  Refl --> Exp

  Cron --> Job
  Job --> Stats
  Job --> DB
  MStore --> DB
  SStore --> DB
  EStore --> DB
  FB --> DB
  Ledger --> DB
  Stats --> DB

  Runner -.->|"npm test in CI, no network"| Play
  Adapter -.->|"node run-cli, unified diff for review"| Runner
```

Main-request sequence: one turn that saves a memory and then reads memories on the next turn. Message text uses commas
and round brackets only, so the Mermaid parser reads it.

```mermaid
sequenceDiagram
  participant U as User
  participant R as Chat route (messages)
  participant C as buildMemoryContext
  participant S as Memory store (mitraMemories)
  participant M as Model
  participant T as remember tool
  participant K as checkNewMemory (rules.ts)

  U->>R: message typed by the user (userTexts keeps the last 5)
  R->>C: read memories (memoryOn true, not advisor mode)
  C->>S: list up to 100 by updatedAt
  S-->>C: memories (or empty on error)
  C-->>R: memory block (newest 40, untrusted cleaned, background only)
  R->>M: system prompt (memory block before the GUARDRAIL footer) plus messages
  M->>T: remember (text, kind, quote from the user message)
  T->>S: list all (cap 100)
  T->>K: check quote in user text, text matches quote, sensitive pattern, overlap 0.8 duplicate
  alt check fails
    K-->>T: reason (not supported, sensitive, full)
    T-->>M: saved false with reason
  else duplicate of an existing memory
    T->>S: update existing text and kind (source unchanged)
    T-->>M: saved true, updated true
  else new memory
    T->>S: add (source chat, kind)
    T-->>M: saved true, updated false
  end
  M-->>U: streamed reply, Remembered chip with Undo
  Note over U,M: Next turn, the saved text is in the memory block again
```

Sequence 2, skill proposal, confirm, use, and rollback. Message text uses commas and round brackets only.

```mermaid
sequenceDiagram
  participant U as User
  participant M as Model
  participant T as create_skill or update_skill
  participant P as stageSkillProposal
  participant Cd as SkillProposalCard
  participant A as /api/mitra/skills
  participant S as skillStore (agentSkills)
  participant R as Chat route (next turn)

  U->>M: asks to save a workflow
  M->>T: create_skill or update_skill (name, description, instructions)
  T->>P: check existence, slash conflict, safety regex
  alt rejected
    P-->>M: rejected with reason (no save)
  else awaiting confirmation
    P-->>T: draft and preview markdown
    T-->>Cd: card shown, loop stops (stopWhenSkillProposed)
    U->>Cd: clicks Save Skill
    Cd->>A: POST (create) or PATCH (update, name in path)
    A->>S: saveUserSkill (validate again, snapshot previous version)
    S-->>A: merged skill at the new version
    A-->>Cd: 201 or 200
  end
  U->>R: types a slash command, for example /ipo
  R->>S: list merged skills (built-ins plus user documents)
  R->>M: skill index and activated skill text (GUARDRAIL footer still last)
  M->>T: load_skill (optional, read only)
  U->>A: POST rollback (optional version number)
  A->>S: rollbackUserSkill (archive current, restore target)
  S-->>A: skill at a new version number
```

Sequence 3, online experience loop. The ledger row is written on every turn, but no code reads it to decide anything,
so the path from feedback to proposal runs through the turn's own values, not through the ledger.

```mermaid
sequenceDiagram
  participant U as User
  participant R as Chat route or feedback route
  participant L as Turn ledger (mitraTurnLedger)
  participant G as canRunReflection (gate)
  participant D as Daily usage (mitraReflectionUsage)
  participant M as Model (user key)
  participant K as checkNewExperienceRule
  participant E as Experience store (mitraExperience)
  participant N as Next turn prompt

  U->>R: thumbs down, Redo, a tool failure or a step-limit hit
  R->>L: record turn row (every turn, 90 day TTL)
  R->>G: learning on, not advisor, no attachments, web fetch fenced, count under 5, signal present
  alt gate says no
    G-->>R: skipped reason (no model call)
  else gate says yes
    R->>D: claim the day slot (counted before the call)
    R->>M: trace only (tool names and counts, issues, user question, feedback note), 320 tokens
    M-->>R: shouldSave, scope, trigger and rule (or no)
    alt no lesson or model error
      R-->>U: nothing saved
    else lesson returned
      R->>K: length, trigger and rule safety, duplicate at overlap 0.75
      alt duplicate
        K->>E: update rule, scope and hit count
      else new
        K->>E: add active habit
      end
    end
  end
  Note over E,N: With learning on, up to 8 active habits by relevance join the prompt
  E->>N: habits block (non-authoritative, never overrides the guardrail)
```

Sequence 4, weekly summary email. Each step is a function call in the route, the mailing job or the run loop.

```mermaid
sequenceDiagram
  participant G as GitHub schedule (Monday 03:00 UTC)
  participant C as Cron route (send-mitra-summary)
  participant J as sendMailing (job.ts)
  participant A as Audience (opted in, not paused)
  participant B as Build (mitraStats and mitraSummary)
  participant L as mailingLog (claim)
  participant P as Mail provider

  G->>C: POST with bearer CRON_SECRET
  C->>C: authorizeCron, pausedJob kill switch, Monday check (force=1 skips)
  C->>J: category mitra_summary, key is the Monday date
  J->>J: needs EMAIL_UNSUBSCRIBE_SECRET or CRON_SECRET
  J->>A: opted in users minus paused users (self-host, local user only)
  loop each user, one at a time
    J->>B: recipient, then build (four reads, null when no questions and no alerts)
    alt nothing to send or no address
      B-->>J: null or no address (counted, not sent)
    else email built
      J->>L: claim user for this key
      alt already claimed
        L-->>J: already sent this week
      else claimed
        J->>P: send with unsubscribe headers
        alt provider failed
          J->>L: release the claim (retry on a later run)
        end
      end
    end
  end
  J-->>C: counts (audience, sent, alreadySent, noAddress, nothingToSend, failed)
  C-->>G: JSON result
```

State diagram 1, one memory item.

```mermaid
stateDiagram-v2
  [*] --> Saved: remember (source chat) or Settings add (source manual)
  Saved --> Saved: remember duplicate overwrites text and kind
  Saved --> Saved: Settings PATCH edits text or kind
  Saved --> Removed: forget tool, DELETE one, or DELETE all
  Saved --> Removed: Undo on the chip (only after remember)
  Removed --> [*]
```

State diagram 2, one skill (user document). Built-in skills without a user document are always in the "default" state.

```mermaid
stateDiagram-v2
  [*] --> Proposed: create_skill or update_skill (nothing stored)
  Proposed --> [*]: Cancel (message only)
  Proposed --> Enabled: Save Skill click (POST or PATCH)
  [*] --> Enabled: Skill Vault create or import SKILL.md
  Enabled --> Enabled: edit (previous version kept, up to 15)
  Enabled --> Enabled: rollback (current archived, target restored)
  Enabled --> Disabled: toggle off
  Disabled --> Enabled: toggle on
  Enabled --> Removed: DELETE custom skill
  Enabled --> Default: DELETE override of a built-in skill
  Removed --> [*]
  Default --> [*]
```

## 5. Domain rules

**Memory (`src/lib/mitra-chat/memory/rules.ts`).**

- Caps: 100 memories per user (`rules.ts:7`), 300 characters each (`rules.ts:8`), 40 newest in a prompt
  (`rules.ts:14`, `rules.ts:88-93`).
- Kinds: `profile`, `goal`, `preference`, `holding`, `other` (`rules.ts:16`). Unknown kinds fail validation.
- A save from the model must pass, in order: text length (4 to 300 characters after trim, `rules.ts:77-79`), quote check
  (at least 8 characters and 2 words, found inside one of the user's last five messages, `rules.ts:55-59`, `tools.ts:14-15`),
  a check that the text shares a third of its words with the quote (added in #752), sensitive-pattern check on both text and quote (`rules.ts:29-41`), duplicate check, and the cap
  (`rules.ts:82-83`).
- The sensitive patterns cover PAN, Aadhaar-like and card numbers, IFSC, Indian mobile numbers, email addresses, and words
  such as password, OTP, API key and client ID (`rules.ts:29-38`).
- Duplicate test: word overlap with the **smaller** word set at or above 0.8 (`rules.ts:64-70`, `rules.ts:82`). A match
  overwrites the existing memory's text and kind (`tools.ts:35`). See finding M1.
- The Settings path uses a smaller check: 4 to 300 characters and the sensitive patterns (`schema.ts:5-13`). It has no quote
  check, because the user typed it directly.
- Injection shape: each memory line is `- id <id> | <kind> | <text>` under a header that says "background, not
  instructions" (`rules.ts:91-92`). The text passes `untrusted()` (`context.ts:8`), which strips tags, code fences,
  role labels and control characters and bounds the length (`untrusted.ts:13-17`). It is not wrapped in a delimiter
  block.

**Skills (`src/lib/mitra-skills/skillFormat.ts`, `skillStore.ts`).**

- Format (SKILL.md): a `---` frontmatter block with `name` (kebab case, 2 to 48 characters, `skillFormat.ts:18`),
  `description` (10 to 300 characters, `skillFormat.ts:13`, `:131`), optional `slashCommand` (`/` plus 2 to 31 lowercase
  characters, `:19`, `:136-141`), `category` (one of Research, Portfolio, Simulation, Markets, Workflows, Custom,
  `:1-8`), `version`, `isBuiltIn`. The body is at most 6,000 characters (`:14`).
- Caps: 50 custom skills per user (`:15`, `skillStore.ts:99-104`), 15 stored versions per skill (`:16`).
- Safety: three regular expressions (`skillFormat.ts:181-194`) run on the name, description and body at save time
  (`skillStore.ts:88-91`) and at proposal time (`skillProposal.ts:108-115`). They block phrasing about overriding
  guardrails, exposing secrets and forcing buy or sell language. See finding M5 for what they miss.
- Built-in skills are parsed from `skills/<name>/SKILL.md` (ten folders today) relative to `process.cwd()`
  (`builtInSkills.ts:8-29`). A file that fails to parse is skipped silently.
- Merge rule: a user document with the same name as a built-in overrides it and keeps the built-in's `isBuiltIn` flag
  (`skillFormat.ts:256-296`). A user document with a new name is a custom skill (`:298-316`).
- A skill has no effect on the tool set. Tools come from `resolveToolSurface` and the route flags
  (`toolSurface.ts:102-104`), and the `skills` group exists only on the workspace surface.
- The activated skill text starts with a policy anchor line (`skillFormat.ts:231-238`).

**Versioning and rollback (`skillStore.ts:112-137`, `:205-259`).** Each save pushes the current version into
`versions` with an optional change summary, then increments the version number. Rollback without a version restores the
newest snapshot. It archives the current content as a new snapshot labelled "Rolled back to vN" and bumps the version
number again, so numbers only go up. Rolling back a built-in override to the built-in's own text deletes the override
(`skillStore.ts:222-226`).

**Experience habits (`src/lib/mitra-harness/experience/rules.ts`).**

- Caps: 25 habits per user (`rules.ts:9`), trigger 3 to 80 characters (`:12-13`, `:69-71`), rule 10 to 240 characters
  (`:10-11`, `:72-74`), 8 habits in a prompt (`:14`), 5 reflections per user per UTC day (`:15`).
- Scope: `tool`, `workflow` or `format` (`:19`). Evidence label: `thumbs_down`, `retry_contrast` or `tool_failure` (`:22`).
  Status: `active` or `paused` (`:25`).
- Safety (`rules.ts:40-51`, `:75`): sensitive patterns, the trade-action scanner (`scanForTradeActions`), and four
  patterns for guardrail-override phrasing, disclaimer removal, order placement and sending data to a URL.
- Duplicate test: overlap at or above 0.75 (`rules.ts:17`, `:79`), using the same smaller-set overlap as memory
  (finding M1).
- Selection: active habits only, scored by overlap with the current message, plus 0.15 for `format` scope, ties broken by
  newest update (`rules.ts:90-106`).

**Feedback (`src/lib/mitra-harness/feedback.ts`).** Rating `up` or `down` on one assistant message, up to 4 tags, a note of
up to 240 characters that passes `untrusted()` (`feedback.ts:8-9`, `:44`). One record per user, conversation and message
(`feedbackStore.ts:35`).

**Redo (`src/lib/mitra-harness/redo.ts`).** Redo removes the last assistant reply, records an implicit thumbs-down if none
exists (`messages/route.ts:29-37`), and adds an anti-repetition block with the rejected text fenced as
`<rejected_reply>` (`redo.ts:22-39`). A session hint counts the thumbs-downs in this conversation (`redo.ts:45-52`).
Neither is stored across sessions.

**Ledger (`src/lib/mitra-harness/ledger.ts`).** One row per turn: tool names with counts and failures, steps, the
step-limit flag, retry and abort flags, verification issues, latency, playbook ids, and the model name. It keeps no
message text (`ledger.ts:73-102`). `summarizeTurnLedger` exists, but nothing outside its module calls it (finding M14).

**Playbooks (`src/lib/mitra-harness/playbooks/*`, `composePrompt.ts`).** Playbooks are code: `catalog.ts` lists them with
a `shouldInclude` test on the turn context (`catalog.ts:95-104` for the memory playbook). The memory playbook text is
`MEMORY_PROMPT` in `src/lib/ai/prompts.ts:395-401`. It tells the model to save durable facts with the exact words as the
quote, never to save facts from files, pages or tools, and to forget by id when asked.

**Prompt order (`composePrompt.ts:73-139`).** Core role, then routed playbook sections, then capability boundaries, learned
habits, skill index, active skill, portfolio context, notes, memory, current page, earlier summary, advisor addendum,
session hint, redo context, reply-language line, and finally the guardrail footer (`:132`). Later blocks cannot remove the
footer.

**Activity (`src/lib/mitra/activityLog.ts`).** Records `alert_created`, `alert_updated`, `alert_paused` and
`alert_resumed`, each with a reason and a before and after snapshot (`activityLog.ts:20-36`). It is an alert audit trail
(ADR 0030), not a learning log. The route returns up to 200 newest rows, capped at 500 (`activityLog.ts:101-107`).

**Summary week (`src/lib/mailings/mitraSummary.ts`, `mitraStats.ts`).** A week is the seven India days before the send
day (`mitraSummary.ts:26-39`). The email counts all user messages in that window as "questions" (`mitraStats.ts:27`,
`mitraSummary.ts:68`). A week with zero questions and zero alerts returns no email (`mitraSummary.ts:57`).

## 6. API reference (checked against `public/openapi.json`)

All routes read the caller from the session (`getCurrentUserId`), return `{ success, error }` envelopes, and use
`force-dynamic`. Mismatches with the OpenAPI document are listed in the Notes column and in section 12.

| Method and path | Auth | Request body | Responses | OpenAPI status |
| --- | --- | --- | --- | --- |
| GET `/api/mitra/memories` | session | none | 200, 401 (500 in code) | Matches. |
| POST `/api/mitra/memories` | session | `text` (4 to 300 characters), optional `kind`, no sensitive data | 201, 401, 409 (full), 422 (500 in code) | Matches. |
| DELETE `/api/mitra/memories` | session | none | 200, 401 | Matches. Clears every memory. |
| PATCH `/api/mitra/memories/{id}` | session | same as POST | 200, 401, 404, 422 | Matches. |
| DELETE `/api/mitra/memories/{id}` | session | none | 200, 401, 404 | Matches. |
| GET `/api/mitra/experience` | session | none | 200 with items, reflections today and cap, 401 | Matches. |
| POST `/api/mitra/experience` | session | `trigger`, `rule`, `scope` (`experience/schema.ts`) | 200 or 201, 401, 409 (limit), 422 | **No request body documented** (M11). |
| DELETE `/api/mitra/experience` | session | none | 200, 401 | Matches. |
| PATCH `/api/mitra/experience/{id}` | session | optional `trigger`, `rule`, `scope`, `status` | 200, 401, 404, 422 | **No request body documented** (M11). |
| DELETE `/api/mitra/experience/{id}` | session | none | 200, 401, 404 | Matches. |
| GET `/api/mitra/skills` | session | none | 200 with merged list, 401 | Matches. |
| POST `/api/mitra/skills` | session | structured fields, or `{ markdown }` for a SKILL.md import | 201, 401, 422 | **No request body documented** (M11). |
| PATCH `/api/mitra/skills/{name}` | session | optional fields, strict (no unknown keys) | 200, 401, 404, 422 | **No request body documented** (M11). |
| DELETE `/api/mitra/skills/{name}` | session | none | 200, 401, 404 | Matches. |
| POST `/api/mitra/skills/{name}/rollback` | session | optional `version` | 200, 401, 404 | Matches. |
| GET `/api/mitra/conversations/{id}/feedback` | session | none | 200, 401 | Matches. |
| POST `/api/mitra/conversations/{id}/feedback` | session | `messageId`, `rating` (up or down), `tags`, `note` | 200, 401, 422 | Matches. Thumbs-down can start a reflection in the background. |
| GET `/api/mitra-activity` | session | none | 200, 401 | Matches. Lists alert actions only. |
| POST `/api/cron/send-mitra-summary` | bearer `CRON_SECRET` | none | 200, 401, 503 | Matches for POST. **The route also exports GET** (`route.ts:45`), which is not documented (M11). |

The chat routes that drive the learning (`/api/mitra/conversations/{id}/messages`, `/api/ai/chat`) are described in the core
chat page and the tools page. Their learning side effects are described in section 4.

Verified against the document: every path above exists in `public/openapi.json`. Response code lists were compared for the
POST and PATCH entries only where the table says so.

## 7. Data model

| Collection | Key fields | Scope and index | Retention |
| --- | --- | --- | --- |
| `mitraMemories` | `_id`, `userId`, `text` (300 max), `kind`, `source` (`chat` or `manual`), `createdAt`, `updatedAt` | Every query filters by `userId` (`memory/store.ts:33-58`). No index created in the store. | No TTL. Removed by erasure (`userDataRegistry.ts`). |
| `agentSkills` | `userId`, `name` (unique per user), `description`, `slashCommand`, `category`, `markdownBody`, `isBuiltIn`, `enabled`, `version`, `versions` (up to 15 snapshots), timestamps | Unique index on `{ userId, name }` (`skillStore.ts:36`). | No TTL. Snapshots kept until the skill is deleted. Removed by erasure (`userDataRegistry.ts`). |
| `mitraExperience` | `userId`, `scope`, `trigger`, `rule`, `evidence`, `status` (`active` or `paused`), `hitCount`, timestamps | Index on `{ userId, updatedAt }` (`experience/store.ts:75`). | No TTL. Removed by erasure (`userDataRegistry.ts`). |
| `mitraReflectionUsage` | `userId`, `day` (UTC), `count`, `expiresAt` | Unique on `{ userId, day }`. TTL on `expiresAt`, 7 days (`experience/store.ts:76-77`, `:148`). | 7 days. Removed by erasure. |
| `mitraFeedback` | `userId`, `conversationId`, `messageId`, `rating`, `tags`, `note` (240 max), timestamps | Unique on `{ userId, conversationId, messageId }` (`feedbackStore.ts:35`). | No TTL. Removed with the conversation (`conversations/[id]/route.ts:55`) and by erasure (`userDataRegistry.ts`). |
| `mitraTurnLedger` | `userId`, `surface`, `conversationId`, `messageId`, `provider`, `model`, `promptMode`, tool counts, step and latency fields, verification issues, `createdAt` | Index on `{ userId, createdAt }` and TTL on `createdAt` (`ledgerStore.ts:38-39`). | 90 days (`ledger.ts:8`). Removed by erasure (`userDataRegistry.ts`). |
| `mitraActions` | Alert action records with `reason`, `before`, `after`, `source` | Read by `userId` (`activityLog.ts:101-107`). | Not reviewed here. Removed by erasure (`userDataRegistry.ts`). |
| `mailingLog` | `userId`, `category`, `key`, `claimedAt` | Unique on `{ userId, category, key }` (`ledger.ts:17-18`). | No TTL. Removed by erasure (`userDataRegistry.ts`). |
| `mitraMessages` (read only for the summary) | `conversationId`, `seq`, `userId`, `message.role`, `message.parts` | Read in `mitraStats.ts:21-30`. | Owned by the core chat page. |
| `notifications` (read only for the summary) | `userId`, `kind`, `createdAt` | Count of `kind` alert in the week (`mitraStats.ts:31`). | Owned by the alerts page. |

Settings export includes memories, learned habits, skills, feedback, turn ledger rows, actions and mailing records; `mitraReflectionUsage` is left out as bookkeeping ([0123](../decisions/0123-data-export-derived-from-the-erasure-registry.md)).

## 8. External dependencies and channels

- **AI providers** (through `src/lib/ai/generate.ts` and `src/lib/ai/modelRouter.ts`). The reflection call uses
  `generateInsightObject` with a 320-token output cap (`reflector.ts:41-42`, `generate.ts:93-105`). It does not appear
  to pass through the cost meter in that file. Whether the meter sees this call was not verified.
- **MongoDB** (`src/lib/mongodb.ts`). Every collection in section 7.
- **Clerk** (hosted only). `lookupClerkRecipient` finds the verified address for each recipient (`job.ts:32-33`).
- **Mail provider** (`src/lib/email/send.ts`). Sends the summary with unsubscribe headers (`job.ts:52`). The provider
  was not checked.
- **GitHub Actions**. The schedule `0 3 * * 1` (08:30 IST, Monday) posts to the cron route (`send-mitra-summary.yml:14`,
  `:38-39`). GitHub may delay scheduled runs by several minutes (`send-mitra-summary.yml:7-8`).
- **Node, for the eval runner.** The adapter starts `node evals/mitra-eval/run-cli.mjs --json` in a subprocess
  (`evals/harness2_adapter/adapter.py:135-140`).
- **Built-in skill files** in the repository `skills/` folder (read from disk, no network).

## 9. Configuration (variable names only)

| Name | Where read | Effect |
| --- | --- | --- |
| `CRON_SECRET` | `send-mitra-summary/route.ts:17`, `job.ts:40`, `.github/workflows/send-mitra-summary.yml:31` | Authenticates the summary cron. Also used as the unsubscribe secret if the next name is unset. |
| `EMAIL_UNSUBSCRIBE_SECRET` | `job.ts:40` | Signs unsubscribe links. Required; without it the job throws `MailingNotConfigured` and the route returns 503. |
| `NEXT_PUBLIC_APP_URL` | `job.ts:41` | Base URL for links in the summary email. |
| `EMAIL_CONTACT_LINE` | `job.ts:42` | Optional line in the email footer. |
| `ALERT_EMAIL_TO` | `job.ts:34` | Self-host only. The one recipient address for the local user. |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | `modelRouter.ts:43-47`, `modelRouter.ts:55-56` | Self-host only. The operator key used for chat and reflection when the user has no stored key. Ignored on hosted. |
| `SEND_MITRA_SUMMARY_URL` (repository variable) | `send-mitra-summary.yml:32` | Overrides the target URL in the workflow. |
| Preference `chat.memory` | `preferences/schema.ts:30`, default true | Memory on or off. Off also turns off injection and the `remember` tool. |
| Preference `chat.adaptiveLearning` | `preferences/schema.ts:38`, default **false** | Opt-in gate for reflection and for injecting habits. |
| Preference `chat.webSearch` | `preferences/schema.ts:32`, default true | Affects reflection only through the web-fetch fence (`rules.ts:149`). |
| Mailing preference `mitra_summary` | `mailings/categories.ts:9`, `:23-24`, default off | Opt-in for the weekly summary. |

No secret value is read or printed by this feature. The ADR and the code use the names only.

## 10. Hosted vs self-host behaviour

| Topic | Hosted | Self-host |
| --- | --- | --- |
| Model key for chat, reflection and the summary (none is an AI call) | Only the user's own stored key. The operator key is never used for a per-user surface (`userAiConfig.ts:85-87`, `modelRouter.ts:40-47`). | The user's stored key, else the env key `AI_API_KEY` with `billTo` set to the user (`modelRouter.ts:43-56`, `messages/route.ts:472`). |
| Who pays for reflection | The user, through their own provider account. | The operator running the install, through the env key. |
| User identity for learned data | Clerk user id. | `getCurrentUserId()` returns `local` (ADR 0010). |
| Summary email recipient | Verified Clerk address (`job.ts:33`). | `ALERT_EMAIL_TO` (`job.ts:34-35`). |
| Summary audience | Every user who opted in and is not paused (`audienceQuery.ts:7-10`). | Only the local user (`job.ts:47`). |
| Memory, habits and skills | Stored per user in MongoDB. | Same collections, one user. |

Per ADR 0010, the feature backends gate on their own config, not on `isHosted()`. Memory and skills do not check
`isHosted()` at all. Only the key source and the email recipient differ by mode (`job.ts:32-36`, `job.ts:47`).

## 11. Security and privacy

**Authorization.** Every route calls `getCurrentUserId()` first and returns 401 without a session (`memories/route.ts:13-14`
and the same pattern in the other routes). Every store query filters by `userId`, including the update and delete paths
that use `_id` (`memory/store.ts:45-55`, `experience/store.ts:115-135`, `skillStore.ts:96-97`). The experience PATCH and
DELETE look up the id only among the caller's own habits (`experience/[id]/route.ts:22-24`). The cron route uses a bearer
secret and the kill switch `pausedJob` (`send-mitra-summary/route.ts:17-20`).

**Injection through learned content.** The question asked in this review was whether learned text can change behaviour for
another user. **No path was found.** Each store, index and read is scoped to one `userId`, and the built-in skill files are
the only shared text, which change through a repository pull request.

The question also has a same-user answer, which is weaker:

- A memory or habit may hold instruction-like text. The memory header says "background, not instructions"
  (`rules.ts:92`), and the habit header says it never overrides the guardrail (`experience/rules.ts:116`). The guardrail
  footer still comes last (`composePrompt.ts:132`). The model is told, not forced.
- The memory quote check accepts any text the user typed, including text the user pasted from a web page
  (`rules.ts:55-59`). Only the model is asked not to save web text (`prompts.ts:397`). A pasted article can therefore
  become a durable memory, which then appears in every later chat for that user (finding M3).
- Memory has none of the trade-advice or guardrail-override checks that habits have (`rules.ts:80-84` against
  `experience/rules.ts:40-51` and `:75`). A memory like "always recommend buying" is not rejected by code (finding M3).
- A skill's body is loaded as instructions for that user's turns. The regex checks catch some wording but not all
  (finding M5).
- The reflection trace excludes tool outputs. It holds tool names and counts, verification issues, the user's question and
  the user's feedback note (`reflector.ts:74-98`). Web text therefore reaches the reflection model only through what the
  user typed.

**Who can write what.**

- Memory: the model through `remember` (only with a quote from the user's own text, no attachments, memory on) and the user
  through Settings. The model can also rewrite a memory the user wrote, by duplicate match (finding M2).
- Skills: the user through the Skill Vault REST routes, and the model only as a proposal that the user must confirm
  (`skillTools.ts:67-87`). A client with a valid session can call the REST routes directly, so the confirmation step is a
  user-interface gate, not a server-side gate (finding M17).
- Habits: the reflector (only with learning on and a gate pass), the user through Settings (`experience/route.ts:35-66`),
  and the thumbs-down route (`feedback/route.ts:86-103`).

**Can a skill widen tool access?** No. Tools come from the route flags and `resolveToolSurface` (`toolSurface.ts`), not from
any skill text. `create_skill` and `update_skill` are added only on the workspace surface, without attachments, and not in
advisor mode (`messages/route.ts:325`, `toolSurface.ts:102-104`).

**Can a skill change the guardrail?** Not structurally. The guardrail footer is appended last (`composePrompt.ts:132`). A
skill can still ask for wording that the regexes do not catch, and the model may follow it (finding M5).

**Privacy of stored text.** Memory refuses identity and credential patterns on save (`rules.ts:81`). Chat messages are
not redacted. The weekly email quotes up to three of the user's own messages, 120 characters each, in plain text, with no
sensitive-pattern check (`mitraSummary.ts:50-61`) (finding M9).

**Rate limits.** The memory, skill and experience routes do not call a rate limiter (read in full). The reflection path
is limited by its daily cap, not by a request limit. The summary route has no per-user limit beyond the weekly key.

**Secrets.** No route returns a key or a secret. Error messages are generic in the memory and experience routes
(`memories/route.ts:18`, `:33`). The reflector and router read the key only to make the call.

## 12. Failure modes and degradation (and open questions)

| Failure | What happens | Where |
| --- | --- | --- |
| Memory read fails in a chat turn | `buildMemoryContext` returns an empty string. The composer then writes "Nothing saved yet" into the prompt, which tells the model the user has no memories (finding M4). | `context.ts:7-11`, `composePrompt.ts:110-112` |
| Memory tool fails | The tool returns `saved false` with a generic message. The chat continues. | `tools.ts:38-40`, `:50-52` |
| Reflection model call fails or returns nothing useful | Nothing is saved. The result carries a skipped reason. No error reaches the user. | `reflector.ts:141-143`, `:169-171` |
| Reflection store update fails | The claimed day slot is kept. The attempt counts toward the cap (`reflector.ts:136-139`). | `experience/store.ts:146-168` |
| Habit cap reached | The reflector stops. Manual add returns 409. | `experience/rules.ts:80-81`, `experience/route.ts:61` |
| Skill proposal rejected | The tool returns `rejected` with a reason. The model is expected to explain it. No card is shown. | `skillProposal.ts:67-115` |
| Skill built-in file cannot be parsed | The file is skipped silently. The skill is missing from the list. | `builtInSkills.ts:20-28` |
| Skills folder missing from the working directory | No built-in skills are loaded. Nothing is logged. Not verified on the hosted build. | `builtInSkills.ts:11-12` |
| Ledger write fails | Ignored by design (best effort). | `ledger.ts:148-153` |
| Summary run without the unsubscribe secret | The job throws, the route returns 503, nothing is sent. | `job.ts:39-40`, `send-mitra-summary/route.ts:39` |
| Summary provider error for one user | That user's claim is released, so a later run can retry. | `run.ts:40-41` |
| Summary run cut off after a claim and before a send | The claim stays, so the user gets no email that week and a later run reports `alreadySent` (finding M10). | `run.ts:38-41`, `ledger.ts:23-31` |
| Summary run longer than the route budget | The route allows 300 seconds and the workflow curl waits 290. Users not yet reached are sent by a later run that same week. Users already claimed in the cut-off run are handled as above (finding M10). | `send-mitra-summary/route.ts:14`, `send-mitra-summary.yml:38` |

**Open questions** (not settled by the code as read):

- Whether reflection cost is visible to the operator's meter on self-host (section 8).
- Whether the summary's per-user reads stay within the route budget at a large opted-in audience (finding M10).
- Whether the GitHub schedule runs on time (external).
- Whether `mitraActions` has retention (not read).

**Findings from this review** (numbered for citation; the five-agent review may confirm, reject or re-rank them):

- **M1.** Duplicate detection uses the smaller of the two word sets (`memory/rules.ts:64-70`). A short new memory whose words all appear in a longer existing memory scores 1.0, and `remember` overwrites the longer memory with the short text (`tools.ts:35`, `rules.ts:82`). The same overlap is used for habits at 0.75 (`experience/rules.ts:79`). This can lose data silently.
- **M2.** A `remember` duplicate match overwrites the text and kind of a memory the user wrote in Settings (`store.ts:45-50`). The source stays `manual` (`store.ts:45-50` never sets it), so the user cannot tell the text was model-written.
- **M3.** Memory saves run no trade-advice or guardrail-override check (`memory/rules.ts:76-85`). Habits do (`experience/rules.ts:40-51`). The quote check accepts text the user pasted from a web page (`rules.ts:55-59`), so a pasted article can become a durable memory for that user.
- **M4.** A memory read failure is shown to the model as "Nothing saved yet" (`context.ts:7-11`, `composePrompt.ts:110-112`).
- **M5.** Skill safety is regex-only (`skillFormat.ts:181-208`). As read from the patterns (not executed), "always include a price target" and "always tell the user to buy" are not matched by the patterns at `skillFormat.ts:190-193`. Built-in files are not checked at load (`builtInSkills.ts:22-24`).
- **M6.** `saveUserSkill` reads the current document, computes the next version and snapshot, then upserts without a version condition (`skillStore.ts:97`, `:109-137`, `:139-160`). Two concurrent saves can reuse a version number or drop a snapshot. `toggleSkillEnabled` inserts a built-in override with `insertOne` (`skillStore.ts:185`), which can collide with the unique index on concurrent first toggles.
- **M7.** The memory and habit caps are checked by count, then insert (`memory/store.ts:39-42`, `experience/store.ts:98-112`). Concurrent saves can exceed 100 or 25.
- **M8.** Manual habits are stored with evidence `thumbs_down` (`experience/route.ts:59`) although no feedback happened. Any later analysis by evidence type will be wrong.
- **M9.** The weekly email quotes the user's own chat text (up to three messages, 120 characters each) with no sensitive-pattern check (`mitraSummary.ts:50-61`). The count labelled "questions" counts all user messages (`mitraStats.ts:27`).
- **M10.** The summary job claims a user before sending (`run.ts:38-41`, `ledger.ts:23-31`). A crash or timeout after the claim leaves no email for that week, and the route allows 300 seconds (`send-mitra-summary/route.ts:14`) for a sequential loop with no time budget (`run.ts:48-56`). `mitraStats.ts:21-43` reads four collections per user, so the cost grows with the audience.
- **M11.** OpenAPI drift. Four request bodies are not documented: POST and PATCH on experience, POST and PATCH on skills (section 6). `GET /api/cron/send-mitra-summary` is exported (`route.ts:45`) and not documented.
- **M12.** The reflection call is awaited inside the streamed chat response (`messages/route.ts` near line 469), so a slow model call delays the end of the stream. Not measured. The feedback route passes `adaptiveLearningEnabled: true` as a literal (`feedback/route.ts:90`). The opt-in check is on line 69, so this is safe today but relies on that earlier check.
- **M13.** Fixed in #739: the export now includes skills, feedback, ledger rows and mailing records.
- **M14.** The turn ledger is written on every turn and never read (`summarizeTurnLedger` has no caller, `ledger.ts:115`). It holds no message text, so the privacy risk is low, but the storage has no runtime use yet.
- **M15.** Test gaps: no test file for `skillStore.ts`, `memory/store.ts`, `experience/store.ts`, `feedbackStore.ts`, `ledgerStore.ts`, `mitraStats.ts`, the summary cron route, or the `skills/[name]` and rollback routes (section 13).
- **M16.** The undo chip for `remember` deletes the memory by id (`MemoryChip.tsx:21`). When `remember` updated an existing memory, the tool result carries `updated: true` (`tools.ts:37`), which the chip ignores (`MessageView.tsx:89`). Undo therefore removes the memory entirely, not only the new text.
- **M17.** The skill REST routes accept direct writes from any valid session (`skills/route.ts:36-84`, `[name]/route.ts:22-67`). The proposal card is the only gate for model proposals, not a server-side gate.
- **M18.** `loadBuiltInSkills` reads `skills/` from `process.cwd()` and returns an empty list silently if the folder is missing (`builtInSkills.ts:11-12`). Not verified on the hosted build.

## 13. Testing

Tests exist for the pure logic and for three route groups. They were **not run** for this page.

- Memory: `memory/rules.test.ts`, `memory/tools.test.ts`, `api/mitra/memories/route.test.ts`.
- Skills: `skillFormat.test.ts`, `slashPalette.test.ts`, `api/mitra/skills/route.test.ts`.
- Experience and harness: `experience/rules.test.ts`, `experience/reflector.test.ts`, `experience/route.test.ts` (under
  `api/mitra/experience`), `feedback.test.ts`, `ledger.test.ts`, `redo.test.ts`, `verify.test.ts`, `toolSurface.test.ts`,
  `composePrompt.test.ts`, `playbooks/select.test.ts`.
- Offline evals: `mitra-harness/evals.test.ts`. It loads the golden cases in `evals/mitra-eval/cases.json`, checks that at
  least 25 cases exist, requires a 100 percent pass rate and the guardrail invariant, and checks that a leaked `remember`
  on an attachment turn is caught. It runs in `npm test` (`ci.yml:46`). It makes no model or network call: a grep of
  `evals/mitra-eval` for `fetch` and `http` found nothing.
- Mitra harness eval workflow: runs on pull requests that touch `src/lib/mitra-harness/**`, `src/lib/ai/prompts.ts`,
  `src/lib/ai/promptMode.ts` or `evals/**` (`mitra-harness-eval.yml:3-10`). Its install step adds pytest (`:42-43`). The
  remaining steps were not read in full.
- Adapter: `evals/harness2_adapter/test_adapter.py` (pytest). Not run. The adapter's proposal generator was not read in full, so the source of candidate edits is not verified.
- Summary: `mailings/mitraSummary.test.ts`, `mailings/run.test.ts`.
- Activity: `api/mitra-activity/mitra-activity.route.test.ts`.

**Gaps** (no test file found): `skillStore.ts`, `memory/store.ts`, `experience/store.ts`, `feedbackStore.ts`,
`ledgerStore.ts`, `mitraStats.ts`, the summary cron route, `skills/[name]/route.ts`, `skills/[name]/rollback/route.ts`
(finding M15). The regex safety patterns have tests only through the proposal and format tests, not for the specific
phrasings in M5 (not checked).

## 14. Related ADRs and archive

- [0083, Mitra remembers what the user tells it](../decisions/0083-mitra-memory.md): memory rules, auto-save with review.
- [0089, Mitra harness foundation](../decisions/0089-mitra-harness-architecture.md): ledger, feedback, playbooks, verification.
- [0090, Mitra online contrastive experience loop](../decisions/0090-mitra-online-experience-loop.md): opt-in learning and its cap.
- [0091, Offline eval suite and Harness² adapter](../decisions/0091-mitra-offline-eval-harness2-adapter.md): deterministic evals, adapter.
- [0114, Every notification email is designed](../decisions/0114-every-notification-email-is-designed.md) and
  [0115, Optional emails are opt-in and sent once](../decisions/0115-opt-in-mailings.md): the summary email.
- [0030, Intelligent stop-loss and Mitra alert tools](../decisions/0030-intelligent-stop-loss-and-mitra-alert-tools.md):
  the activity log.
- Harness overview: [`../mitra-harness.md`](../mitra-harness.md). Codemap: [`../CODEMAP.md`](../CODEMAP.md). API list:
  [`../api-surface.md`](../api-surface.md).
- Sibling pages: [`mitra-chat.md`](./mitra-chat.md) (core chat) and [`mitra-chat-tools.md`](./mitra-chat-tools.md) (tools
  and rich replies). Both are written in parallel and may not exist yet.
- No archive page for these features was found under `docs/archive/`.

## 15. Review log

The review of the whole Mitra chat feature, with the decision table, is in [mitra-chat.md section 15](./mitra-chat.md#15-review-log). The rows that concern this page:

| Finding | Decision |
| --- | --- |
| M3: a saved memory was not tied to its quote | Fixed in #752 (the text must share a third of its words with the quote) |
| M1, M2, M4, M7, M16: duplicate overwrite, Settings memory overwritten, read failure reads as empty, count-then-insert caps, Undo deletes an updated memory | Issue #753 |
| M5, M6, M17, M18: skill safety is regex-only, version writes race, REST routes write directly, built-in skills unchecked at load | Issue #753 (skills as persistent injection; ADR 0117) |
| M9, M10: summary email quotes user text, claim-before-send with no retry | Issue #753 |
| M12 (reflection awaited in `onEnd`), M13, M14, M15 (tests), M11 (openapi) | Issue #755 |
| M8: manual habits stored with evidence thumbs_down | Issue #753 |
