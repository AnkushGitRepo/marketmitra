# Mitra chat (core)

## 1. Summary and status table

Mitra chat is the full-page assistant at `/mitra` (heading "Mitra chat"). A user keeps many conversations, each with its own history, a running summary of older turns, and optional attachments. Each reply is streamed from the user's own AI key (hosted) or the self-host environment key, and every reply is guarded unless the user is a local operator or a hosted admin who opted in.

The Mitra chat page set is split in three, because the feature is too large for one page:

- **This page (core):** the page, conversations, the messages route, the context window and summary, attachments and files, speech, the guardrail and unrestricted gate, the API, and the failure modes.
- [`mitra-chat-tools.md`](./mitra-chat-tools.md): the tools a reply can call, the rich reply cards, and the ask-user and holding-proposal flows.
- [`mitra-chat-memory-and-harness.md`](./mitra-chat-memory-and-harness.md): memory, skills, the experience loop, the eval harness, the Mitra activity page, and the summary email.

Things that matter most on this surface:

- **The AI key is the user's own on the hosted site.** The messages route resolves candidates from the caller's stored keys, and never from the operator key (`src/lib/ai/modelRouter.ts:41-53`, `src/app/api/mitra/conversations/[id]/messages/route.ts:140-159`).
- **Guarded by default.** The unrestricted mode is decided on the server (`route.ts:335`). A hosted user who is not in `ADMIN_USER_IDS` can never get it (ADR 0054, 0070).
- **A personal access token cannot reach this surface.** Finding C1 is closed by [ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md): no Mitra or AI route is token-readable.
- **Redo and edit keep the old turn until the new reply is saved** (#773, finding C5 fixed). A save that fails is shown as an error with Retry, and a deleted chat stays deleted (#773, C3 fixed).

| Item | Value |
| --- | --- |
| Owner area | `src/lib/mitra-chat/` (core modules: conversations, window, summarize, prepareMessages, messageInput, attachments, upload, gridFsFileStore, limits, title, followUps, starters, languages, context, range, responseText). |
| Entry points | Page: `src/app/(app)/mitra/page.tsx` (server, reads the user's chat preferences). Client: `src/components/mitra-chat/MitraChatClient.tsx`. Main route: `src/app/api/mitra/conversations/[id]/messages/route.ts` (511 lines). |
| Routes | `src/app/api/mitra/conversations/route.ts`, `conversations/[id]/route.ts`, `conversations/[id]/messages/route.ts`, `conversations/[id]/title/route.ts`, `conversations/[id]/feedback/route.ts`, `files/route.ts`, `files/[id]/route.ts`, `models/route.ts`, `context/route.ts`, `speech/route.ts`. |
| UI | `src/components/mitra-chat/` (about 45 files): `ChatThread.tsx`, `Composer.tsx`, `ConversationRail.tsx`, `MessageView.tsx`, `FeedbackBar.tsx`, `ModelSelectorPill.tsx`, `EmptyState.tsx`, `FollowUpChips.tsx`, `useDictation.ts`, `useSpeechSynthesis.ts`, `useConversations.ts`, `api.ts`. Orb: `src/components/mitra/` (`MitraOrb.tsx`, `orbState.ts`, `useMitraPresence.ts`, `useOrbGaze.ts`). |
| ADRs | [0036](../decisions/0036-mitra-chat-workspace.md) (conversations, history, attachments), [0048](../decisions/0048-mitra-chat-empty-state-and-mobile-fit.md) (empty state, uploads, mobile fit), [0054](../decisions/0054-unrestricted-mitra-local-only.md), [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md) (unrestricted gate), [0102](../decisions/0102-mitra-reply-languages.md) (reply languages), [0103](../decisions/0103-natural-voices-for-listen.md) (speech), [0110](../decisions/0110-mitra-orb-single-mascot.md) (orb). Full list in section 14. |
| Issue | [#752](https://github.com/AnkushGitRepo/marketmitra/issues/752) (documentation). |
| Last reviewed | 2026-12-25, read from code by the page author. No tests were run, no database or network calls were made, and no `.env` file was read. `public/openapi.json` was compared by path, method, body properties and response codes. Live provider behaviour, the summariser's output quality and the CSS (mobile fit) were not verified. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Conversation list, create, rename, delete, search by title | Built (`conversations/route.ts`, `conversations/[id]/route.ts`). |
| Send, edit last user turn, redo last reply, retry after provider error | Built (`messages/route.ts`, `messageInput.ts`). Redo and edit keep the old turn until the new one is saved (#773). |
| Context window and running summary | Built (`window.ts`, `summarize.ts`). The fallback when summarising fails is unbounded (C6). |
| Generated titles (one model call, short chats only) | Built (`title/route.ts`, `generateTitle.ts`). Called from the client after activity. |
| Feedback (thumbs and tags) | Built (`feedback/route.ts`). A thumbs-down can trigger a model call (C8). |
| Attachments (image, PDF, audio, text) | Built (`files/route.ts`, `upload.ts`, `attachments.ts`, `gridFsFileStore.ts`). |
| Speech (listen) with a saved voice key, browser voice as fallback | Built (`speech/route.ts`, ADR 0103). Browser fallback is client-side. |
| Reply languages | Built (`languages.ts`, passed to the prompt at `route.ts:350`). |
| Guardrail and unrestricted gate | Built, server-side (`route.ts:335`, `promptMode.ts`, `privilegedModes.ts`). |
| Orb (mascot and presence) | Built (`src/components/mitra/`, ADR 0110). Pose timers in `useMitraPresence.ts`. |
| `GET /api/mitra/context` | Built, but no caller was found in `src/components` or `src/lib` (not traced further). |
| Legacy single-thread migration | Built. Runs once per user: any chat delete records the carry-over as closed in `mitraChatMigrations`, so it does not come back (#773, C3 fixed). |

## 2. Goals and non-goals

Goals (as implemented):

- One page for many chats, each with history that survives reloads, and a running summary so a long chat does not lose its early facts (`window.ts:26-38`, `route.ts:253-265`).
- The user's own key pays for every reply on the hosted site. Operator money is spent only in self-host mode (`modelRouter.ts:41-53`, `costs/meter.ts:33`).
- Guarded by default, with no buy, sell or hold call and no price target (`ai/prompts.ts:7-10`).
- A stored reply is always a complete one. A partial, cancelled or errored reply is not kept, so a retry does not look like a new turn (`shouldSaveReply`, `replyPolicy.ts`; a Stop or closed tab used to be saved as complete, fixed in #752).
- Attachments are checked by their bytes, not by their declared type (`attachments.ts:43-65`).

Non-goals (as implemented today):

- No sharing between users. Every read and write filters by `userId`.
- No automatic deletion of conversations. Only the user deletes, or the account is erased (section 7).
- No voice input on the server. Dictation is in the browser (`useDictation.ts`, not traced for this page).
- No video. The attachment allow-list excludes video, SVG and HTML (`attachments.ts:41`).

## 3. User flows

**Start a chat.** The page renders with the user's preferences (`mitra/page.tsx:20-23`). The first send creates the conversation through the list route, or the client waits for the first send. The conversation list is loaded with `GET /api/mitra/conversations`. When that list is empty, the legacy thread migration runs once (`conversations/route.ts:18-22`, see C3).

**Send a message.** The composer posts only the newest message to `POST .../messages`, with the model choice (`ChatThread.tsx:119-133`). The draft and attachments are cleared only after the chat exists (`composerSend.ts`, #773). If the chat cannot be created the text stays and the thread shows why. A failed upload blocks Send until the file is removed. The server stores the user turn before it calls the model (`route.ts:238-241`). The reply streams back and is stored when it completes (`route.ts:457-459`).

**Retry after an error.** The client resends the last stored user turn. The server recognises it and does not store it again (`messageInput.ts:93-96`, `route.ts:237-242`).

**Edit the last user message.** The route plans the replacement read-only (`planReplacement`, `conversations.ts`). It generates the new reply, then writes the edited turn and the reply and only then removes the old turn (`replaceMessages`). If the reply fails, the old turn stays (#773). Only the last user message can be edited.

**Redo the last reply.** The route plans the replacement read-only, generates a new reply at a higher temperature (`REDO_TEMPERATURE`), and after the reply is saved replaces the old one. The "down" feedback is recorded only when the replacement is saved (`route.ts`, `saveReply`, #773). A Retry after a redo repeats the redo (#773).

**Rename.** `PATCH` sets the title and marks it `user`, so no generated title will replace it (`conversations.ts:120-130`).

**Delete one chat.** The conversation and its messages are removed, then its files, feedback and turn ledger rows (`conversations/[id]/route.ts`).

**Delete all chats (Settings).** `DELETE /api/mitra/conversations` does the same for each conversation (#753).

**Attach a file.** The client uploads the file first, to get an id, then sends a message whose file part points at that id. The server checks the file belongs to this conversation (`messageInput.ts:55-63`). Section 5 has the attachment flow.

**Feedback.** Thumbs up or down, with tags and an optional note. A thumbs-down may schedule a background reflection that calls the model (`feedback/route.ts:64-108`, see C8).

**Title.** After activity, the client asks for a generated title once per chat per page view (`MitraChatClient.tsx:166-183`). The server only writes it while the title is still automatic and the chat has at most eight messages (`title/route.ts:27-31`, `limits.ts:27`).

## 4. Architecture

Component view. Solid lines are code calls. Dashed lines are browser calls.

```mermaid
flowchart LR
  Browser["Browser"]

  subgraph UI["Chat page"]
    Page["mitra/page.tsx (server)"]
    Client["MitraChatClient (state, URL sync)"]
    Thread["ChatThread (useChat transport)"]
    Rail["ConversationRail, useConversations"]
    Comp["Composer, ModelSelectorPill, useDictation"]
    View["MessageView, FeedbackBar, FollowUpChips"]
    Orb["MitraOrb, useMitraPresence"]
  end

  subgraph Routes["API routes (session or token, see section 11)"]
    RConv["conversations (GET, POST, DELETE all)"]
    RItem["conversations/id (GET, PATCH, DELETE)"]
    RMsg["conversations/id/messages (POST stream)"]
    RTitle["conversations/id/title (POST)"]
    RFb["conversations/id/feedback (GET, POST)"]
    RFiles["files (POST), files/id (GET, DELETE)"]
    RModels["models (GET)"]
    RCtx["context (GET, no caller found)"]
    RSpeech["speech (POST, no token)"]
  end

  subgraph Core["src/lib/mitra-chat"]
    Conv["conversations.ts (Mongo, caps)"]
    Win["window.ts (planWindow)"]
    Sum["summarize.ts (folds older turns)"]
    Prep["prepareMessages.ts (model messages)"]
    Input["messageInput.ts (sanitise, retry, mode)"]
    Att["attachments.ts, upload.ts"]
    GFS["gridFsFileStore.ts"]
    Lim["limits.ts (caps, MAX_TOOL_STEPS)"]
    Title["generateTitle.ts, title.ts"]
    Fup["followUps.ts, starters.ts, languages.ts"]
  end

  subgraph Shared["Shared services"]
    Router["ai/modelRouter.ts (candidates, failover)"]
    Keys["ai/userAiConfig.ts (getUserAiConfig)"]
    Stream["ai/generate.ts (streamChat)"]
    Meter["costs/meter.ts, gate.ts"]
    Mode["ai/promptMode.ts, privilegedModes.ts"]
    Compose["mitra-harness/composePrompt.ts"]
    Tools["ai/chatTools.ts, webTools, memory, skills (see tools page)"]
    Harness["mitra-harness (ledger, verify, feedback, experience)"]
    Prefs["preferences/store.ts (chat settings)"]
    Port["ai/providers.ts (AI SDK models)"]
  end

  Mongo[("MongoDB: mitraConversations, mitraMessages, mitraFiles, chatMessages (legacy)")]
  Speech["Speech providers (user key)"]
  LLM["User's AI provider (BYOK) or self-host env key"]

  Browser --> Page
  Page --> Client
  Client --> Thread
  Client --> Rail
  Thread --> Comp
  Thread --> View
  Thread --> Orb
  Rail -.->|"GET, POST, PATCH, DELETE"| RConv
  Rail -.->|"PATCH, DELETE"| RItem
  Thread -.->|"POST stream"| RMsg
  Thread -.->|"POST feedback"| RFb
  Client -.->|"POST title"| RTitle
  Comp -.->|"POST, DELETE file"| RFiles
  Comp -.->|"GET models"| RModels
  View -.->|"POST speech"| RSpeech

  RConv --> Conv
  RItem --> Conv
  RItem --> GFS
  RMsg --> Input
  RMsg --> Conv
  RMsg --> Win
  RMsg --> Sum
  RMsg --> Prep
  RMsg --> Lim
  RMsg --> Router
  RMsg --> Compose
  RMsg --> Tools
  RMsg --> Mode
  RMsg --> Harness
  RMsg --> Prefs
  RTitle --> Title
  RTitle --> Keys
  RTitle --> Conv
  RFiles --> Att
  RFiles --> GFS
  RSpeech --> Keys
  RModels --> Router
  Router --> Keys
  Router --> Stream
  Stream --> Port
  Port --> Meter
  Meter --> Mongo
  Sum --> Stream
  Compose --> Mode
  Conv --> Mongo
  GFS --> Mongo
  Input --> GFS
  Prep --> GFS
  Stream -.-> LLM
  RSpeech -.-> Speech
```

The main request, one chat turn, end to end. The `route.ts` line numbers are given in the text. Participant names are short, so the Mermaid parser reads them.

```mermaid
sequenceDiagram
  participant U as Browser (ChatThread)
  participant R as POST messages route
  participant A as Auth and rate limit
  participant C as Conversation store
  participant F as File store
  participant W as Window and summary
  participant K as Model router (user keys)
  participant P as Prompt and tool surface
  participant AI as Model (streamed, failover)
  participant V as Post-turn (verify, ledger, reflect)

  U->>R: POST newest message, model choice, mode
  R->>A: getCurrentUserId, then withRateLimit ai tier
  A-->>R: userId or 401 and 429
  R->>R: parse mode, load conversation (404 if missing)
  R->>F: sanitise file parts (own files, this conversation)
  R->>R: preferences, intent (rule based, optional decision model)
  R->>K: resolveModelCandidates (stored keys, env key self-host only)
  alt no candidate
    R-->>U: 400 no_ai_key or 422 attachment_unsupported
  else candidates
    R->>C: append user turn (409 when full), or for edit and redo only plan the replacement (read only)
    R->>W: planWindow over all messages
    opt older turns not yet summarised
      W->>K: summarise slice on primary candidate only
      alt summary ok
        R->>C: save summary and summarizedThrough
      else summary failed
        R->>R: keep the gap verbatim, at most one extra window (C6)
      end
    end
    R->>F: prepare model messages (bytes for recent files only)
    R->>P: memory, notes, skills, experience, portfolio context
    R->>P: compose guarded or unrestricted prompt, tool surface
    R->>AI: stream text and tool calls (up to 30 steps)
    AI-->>U: streamed reply parts
    AI->>V: onEnd with the reply message
    V->>V: verify, log a ledger row, optional advice check
    alt reply complete and not errored
      V->>C: append reply, failure logged only if it throws (C4)
    else aborted or errored
      V->>V: nothing stored, client may retry
    end
    opt thumbs-down history and adaptive learning on
      V->>V: reflect on the turn (model call)
    end
  end
```

Conversation lifecycle, as stored.

```mermaid
stateDiagram-v2
  [*] --> Empty : create (title optional, cap 200 per user)
  Empty --> Auto : first send sets title from the first message
  Auto --> Generated : title route, chat has 8 or fewer messages and an answer
  Auto --> Named : rename (user)
  Generated --> Named : rename (user)
  Named --> Named : rename again
  Auto --> Auto : more turns (cap 2000 messages)
  Generated --> Generated : more turns
  Named --> Named : more turns
  Auto --> [*] : delete one chat
  Generated --> [*] : delete one chat
  Named --> [*] : delete one chat
  Auto --> [*] : delete all chats (Settings, no feedback removed)
  Named --> [*] : account erasure
```

The context window and summary.

```mermaid
flowchart TD
  Start["All stored messages, oldest first"] --> Newest{"Newest 30 messages and 60000 characters fit?"}
  Newest -->|"yes"| Keep["Keep from the start of the window"]
  Newest -->|"no"| Cut["Stop at the cap"]
  Cut --> Turn["Move the start forward to a user turn"]
  Keep --> Turn
  Turn --> Gap{"Turns before the window not yet in the summary?"}
  Gap -->|"no"| Send["Send window plus stored summary"]
  Gap -->|"yes"| Fold["Summarise the gap (up to 900 output tokens)"]
  Fold -->|"ok"| Save["Save summary (3000 characters) and summarizedThrough"]
  Fold -->|"failed"| Verbatim["Send the gap verbatim, capped at one extra window (C6)"]
  Save --> Send
  Verbatim --> Send
```

The attachment flow.

```mermaid
flowchart TD
  Pick["User picks a file in the composer"] --> Up["POST files (size, conversation owned, sniffed type, quota)"]
  Up -->|"413, 415, 422, 404"| Refuse["Error shown, nothing stored"]
  Up -->|"201 id and url"| Stored["GridFS file, attachedAt empty"]
  Stored --> Send["Message sent with file part pointing at the id"]
  Send --> Check["Server checks owner and conversation, rebuilds name and type"]
  Check -->|"mismatch"| Reject["422 attachment missing or not yours"]
  Check -->|"ok"| Mark["markAttached sets attachedAt, file is no longer deletable"]
  Mark --> Model["prepareModelMessages: bytes for newest 3 turns with files within 10 MB, placeholder for older, text inlined up to 20000 characters"]
  Model --> Capable{"Model can read this kind?"}
  Capable -->|"no"| Placeholder["Placeholder text, never an error"]
  Capable -->|"yes"| Bytes["File part (data URL)"]
```

## 5. Domain rules

**Conversation caps (`limits.ts:21-22`).** 200 conversations per user (checked by count, then inserted, so two creates can both pass, C12). 2000 messages per conversation, enforced in `appendMessages` by an atomic `$inc` with a `$lte` guard (`conversations.ts:184-189`). A full chat returns 409 "Start a new chat".

**Titles.** Automatic on the first send: `makeTitle` cuts the first user message to 80 characters at a word boundary (`title.ts:4-14`). A model title replaces only an automatic one, and only when the chat has at most 8 messages and at least one answer with text (`title/route.ts:27-31`, `generateTitle.ts:30-32`). The model title is 2 to 8 words, the first line only, with quotes, markdown and end punctuation removed (`generateTitle.ts:35-49`). A title the user typed is never replaced (`setGeneratedTitle`, `conversations.ts:136-142`).

**Message validation (`messageInput.ts:8-67`).** Text up to 8000 characters (`limits.ts:23`). Up to 6 files per message (`limits.ts:6`). A message needs text or a file. Files are accepted only as `/api/mitra/files/<24 hex>` URLs, and name and type are rebuilt from the stored record. The client's text is never trusted for the file's type.

**Turn modes (`messageInput.ts:69-86`).** `send` (default), `edit` (last user turn only) and `redo` (last assistant turn only). Any other mode is 422.

**Retry (`messageInput.ts:93-96`).** A retry is the stored last message with the same id. It is not appended again, and attachments are resent as text only (`route.ts:267-273`), because the provider may have failed on the bytes.

**Stored replies (`replyPolicy.ts`).** Only a reply that is not aborted, not cancelled by the reader, did not finish with `error`, and has content is stored. The client's partial stream is never kept.

**Window (`window.ts:26-38`).** The newest 30 messages, and no more than 60,000 characters (text 1 per character, a file 200, a tool part 400). The kept tail starts on a user turn, so the model never sees an orphaned reply. The window never drops the latest message.

**Summary (`summarize.ts`, `route.ts:253-265`).** The turns before the window are folded into a running summary of at most 3000 characters, using the primary candidate only (no failover). The summary keeps goals, portfolio facts, numbers, tickers, dates, conclusions and open questions. It must not add advice (`SUMMARY_SYSTEM`). A failed summary is not saved, so the next turn tries again (C6).

**Prepared messages (`prepareMessages.ts:44-107`).** Raw bytes are sent only for the newest 3 user turns that carry files, within a 10 MB budget. Older files become a placeholder. Text files are inlined up to 20,000 characters. A file the configured model cannot read becomes a placeholder, not an error (`supportsKind`, `attachments.ts:73-81`). Tool parts are kept only in the last two messages.

**Guardrail and unrestricted gate (`route.ts:334-335`, `promptMode.ts:21-32`).** `selectPromptMode({ hosted: !canUsePrivilegedModes(userId), unrestricted: prefs.chat.unrestricted })`. The server resolves the mode, so the client cannot set it. `canUsePrivilegedModes` is `isAdminUser` (`privilegedModes.ts:8-10`). On self-host the user is `local`, which is always an admin there. On hosted only an id in `ADMIN_USER_IDS` is an admin (`admin.ts`). Unrestricted mode swaps the guardrail suffix for `UNRESTRICTED_RULES`, which allow a reasoned valuation view and end with a fixed disclaimer. The guardrail text is `ai/prompts.ts:7-10`. Verified at file and line; the full prompt composition in `composePrompt.ts` was not read.

**Tool surface (`route.ts:311-332`).** Web search is off when the user switched it off, when a file is attached, or in advisor-only mode. Memory writes are off when a file is attached. Cards, the ask-user tool and skills are off in advisor-only mode. Tool detail is on the tools page.

**Step limit (`limits.ts:13`).** A reply may take 30 tool steps. Its comment says the same constant is shared by the chat routes and the client notice, so they cannot drift. The feedback route does not share it (C7).

**Intent (`route.ts:129-136`).** A rule-based intent, sharpened by a decision model only when the user opted in (`prefs.chat.decisionChecks`). The decision model is cited as ADR 0104 in the code comment; the ADR was not read.

**Follow-ups (`followUps.ts`).** The reply may end with a `follow_ups` block of 2 or 3 short questions. The block is plain text, not a tool call, and it is hidden while it streams. Lines are 4 to 90 characters and de-duplicated. The stored text keeps the block, and the summariser strips it (`prepareMessages.ts:114`).

**Languages (`languages.ts`, `route.ts:350`).** The reply language comes from preferences (`chat.replyLanguage`, default `auto`). The instruction is added to the prompt. Speech uses the same choice (`speech/route.ts:45`).

**Feedback (`feedback/route.ts`).** One rating per message, upserted. Tags and note are validated by `parseFeedbackInput` (not read). A thumbs-down schedules a background reflection only when adaptive learning is on and a key exists (`feedback/route.ts:68-69`). The reflection is covered on the memory and harness page.

## 6. API reference (checked against `public/openapi.json`)

Session or token in the table below was written before [ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md): every route here now needs the browser session in hosted mode.

| Method and path | Auth | Purpose | Responses in code | OpenAPI |
| --- | --- | --- | --- | --- |
| GET `/api/mitra/conversations` | Session or token | List chats (optional `q` title search, max 100). First visit migrates the legacy thread. | 200, 401, 500 (`conversations/route.ts:26`) | 200, 401. **No 500 listed.** |
| POST `/api/mitra/conversations` | Session or token | Create a chat (optional `title`) | 201, 401, 409 (cap), 422 | 201, 401, 409, 422. Agrees. |
| DELETE `/api/mitra/conversations` | Session or token | Delete every chat with its files, feedback and ledger rows | 200, 401, 500 | 200, 401, 500. Agrees. |
| GET `/api/mitra/conversations/{id}` | Session or token | Chat, messages and feedback | 200, 401, 404 | 200, 401, 404. **No 500 listed** (`[id]/route.ts:22-33` has none). Agrees otherwise. |
| PATCH `/api/mitra/conversations/{id}` | Session or token | Rename (marks title `user`) | 200, 401, 404, 422 | 200, 401, 404, 422. Agrees. |
| DELETE `/api/mitra/conversations/{id}` | Session or token | Delete chat, messages, files, feedback | 200, 401, 404 | 200, 401, 404. Agrees. |
| POST `/api/mitra/conversations/{id}/messages` | Session or token | Send, edit or redo, streamed reply | 200 stream, 400 (`no_ai_key`), 401, 404, 409, 422, 429 (ai tier), 500 (`route.ts:507`), 502 (`route.ts:496`) | 200 (no content type given), 400, 401, 404, 409, 422, 429. **No 500 or 502 listed.** |
| POST `/api/mitra/conversations/{id}/title` | Session or token | Generate a short title (ai tier) | 200, 401, 404, 429, 500 (`title/route.ts:45`) | 200, 401, 404, 429. **No 500 listed.** |
| GET `/api/mitra/conversations/{id}/feedback` | Session or token | List feedback | 200, 401, 404 | 200, 401, 404, 429. **429 listed, but no rate limit in code.** |
| POST `/api/mitra/conversations/{id}/feedback` | Session or token | Rate a message (thumbs, tags, note) | 200, 401, 404, 422, 500 (`feedback/route.ts:112`) | 200, 401, 404, 422, 429. **429 listed but not in code, 500 not listed, and the body is not documented.** |
| GET `/api/mitra/models` | Session or token | Auto plus grouped models for the user's keys | 200, 401 | 200, 401. Agrees. |
| GET `/api/mitra/context` | Session or token | First name and holdings for the empty state | 200, 401 | 200, 401. Agrees. No client caller was found. |
| POST `/api/mitra/files` | Session or token | Upload one attachment (multipart) | 201, 401, 404, 413, 415, 422, 429 (default tier) | 201, 401, 404, 413, 415, 422, 429. Agrees. |
| GET `/api/mitra/files/{id}` | Session or token | Owner download (range supported) | 200, 206, 401, 404, 416 | 200, 206, 401, 404, 416. Agrees. |
| DELETE `/api/mitra/files/{id}` | Session or token | Remove an unsent upload | 200, 401, 404 | 200, 401, 404. Agrees. |
| POST `/api/mitra/speech` | Session only (`allowPat: false`) | Speak one chunk of a reply with the user's saved voice key | 200 (audio), 400, 401, 422 (`no_voice`), 429, 502 | 200 (`audio/mpeg`, `audio/wav`), 400, 401, 422, 429, 502. Agrees; the 200 types were not traced in the code. |

Other disagreements found while checking:

- The messages route's streamed 200 has no content type in the openapi document (it is a UI message stream).
- Every route on the table returns the `{ success, data, error }` envelope, including the errors above. The 401 bodies do too (`route.ts:99-100`).
- The messages route's 422 for an unknown turn mode and the 400 for a missing key are documented; the 422 `attachment_unsupported` error and its `hint` field are not.
- Rate limits (section 11): the handler tiers are documented for messages and title, but not the proxy `default` tier that also applies on hosted.

## 7. Data model

| Collection or bucket | Key fields | Indexes (`conversations.ts:53-76`) | Retention |
| --- | --- | --- | --- |
| `mitraConversations` | `userId`, `title`, `titleSource` (auto, generated, user), `messageCount`, `summary` (3000 characters), `summarizedThrough`, `createdAt`, `updatedAt` | `userId, updatedAt` | Until deleted or the account is erased. |
| `mitraMessages` | `userId`, `conversationId`, `seq`, `message` (UI message), `createdAt` | `conversationId, seq`; `userId, conversationId` | Until the conversation is deleted. |
| `mitraFiles.files` and `mitraFiles.chunks` (GridFS bucket `mitraFiles`) | `metadata.userId`, `metadata.conversationId`, `metadata.mediaType`, `metadata.kind`, `metadata.attachedAt`, `length` | `metadata.userId, metadata.conversationId` | Until the conversation is deleted. An unsent upload has no expiry (C12 relates to quota, not expiry). |
| `chatMessages` (legacy single thread) | `userId`, `role`, `content`, `createdAt` | none in this module | Read once, when a user has no chat and no closed carry-over. Deleting the carried-over chat removes the legacy rows it was built from, up to its creation time (#773). |
| `mitraChatMigrations` | `userId`, `closedAt` | upsert by `userId` | Set by any chat delete, so the legacy thread is not carried over again. Included in account erasure (#773). |
| `mitraFeedback` | Written by the feedback store (`mitra-harness/feedbackStore.ts`) | Not read for this page | Removed with a conversation by the single and bulk delete. |
| `mitraTurnLedger` | One row per reply, with `conversationId` and `messageId` | Not read for this page | Removed with a conversation by the single and bulk delete (#753). Otherwise 90-day TTL; erased with the account. |

Quota: a user's attachments may take up to 50 MB (`limits.ts:7`). Per file: 4 MB (`limits.ts:5`).

The account erasure list covers the Mitra collections and the `mitraFiles` bucket (`src/lib/account/userDataRegistry.ts`), and it also covers `chatMessages` (`userDataRegistry.ts`).

## 8. External dependencies and channels

- **AI providers (BYOK).** Models come from the user's stored keys, ordered by the router (`modelRouter.ts:70-86`). The provider list and file support come from `providerCatalog` (`attachments.ts:73-81`, not read for this page). Every model call is wrapped by the metering middleware (`ai/models.ts:9`, `costs/meter.ts:63`).
- **Vercel AI SDK.** `streamChat`, `createUIMessageStream`, `convertToModelMessages` (`route.ts:4`, `ai/generate.ts`).
- **MongoDB** (`src/lib/mongodb`), for conversations, messages and GridFS files.
- **Clerk** (hosted only), for the session and the first name in `context.ts:14-22`.
- **Speech providers** (Gemini, Sarvam, OpenAI), with the user's own saved keys (`speech/route.ts:37-48`, ADR 0103). The browser voice is the fallback, when the route returns `no_voice`.
- **Upstash Redis** (rate limits, optional). Without it, no rate limit runs (section 9).
- **Decision model** (optional, per user preference, `route.ts:130-136`).
- **Email.** None on this surface. The summary email belongs to the memory and harness page.

## 9. Configuration (variable names only)

| Name | Where read | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `src/lib/deployment-mode.ts` (via `isHosted`) | `hosted` turns on Clerk, token checks and the operator-key rule. |
| `ADMIN_USER_IDS` | `src/lib/auth/admin.ts:24` | Hosted admins who may use unrestricted mode (ADR 0070). Closed by default. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | `src/lib/rateLimit.ts:21-22` | Upstash REST credentials, injected by the Vercel integration. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `src/lib/rateLimit.ts:21-22` | Upstash-native alternative to the names above. Either pair works. Without both, rate limits are off (`rateLimit.ts:25`). |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | `src/lib/ai/userAiConfig.ts:66-72`, `modelRouter.ts:46-56` | Self-host environment key. Never used on the hosted site. |
| `MONGODB_URI` | `src/lib/mongodb` (not read for this page) | Database connection. |
| `NODE_ENV` | `route.ts:507` | Error detail is echoed only outside production. |

Per-user settings (preferences, not environment variables): `chat.webSearch`, `chat.memory`, `chat.adaptiveLearning`, `chat.richReplies`, `chat.platformAccess`, `chat.unrestricted`, `chat.replyLanguage`, `chat.decisionChecks`, `chat.speechProvider`, `chat.speechVoice`. Stored keys are managed in Settings. No value is recorded in this page.

## 10. Hosted vs self-host behaviour

| Behaviour | Hosted (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`) | Self-host (any other value) |
| --- | --- | --- |
| Identity | Clerk session. | Always `local` (`currentUserId.ts:19-22`). |
| Proxy gate | Clerk middleware, the `default` rate tier on `/api`, and the token path gate (`proxy.ts:50-70`). | The proxy passes every request through untouched, with no rate limit (`proxy.ts:98-100`). |
| AI key | Only the user's own stored keys. No environment key (`modelRouter.ts:41-53`). | Stored keys first, then the environment key (`modelRouter.ts:46-56`). |
| Operator cost gate | Not reached: the operator never pays for chat. | The env key is billed to the user `local`, not to `OPERATOR`, so the operator kill switch does not apply to it (C11). |
| Unrestricted mode | Admin in `ADMIN_USER_IDS` only (ADR 0070). | Available to `local` if the setting is on (ADR 0054). |
| Rate limits | Upstash, if configured, on the handler tiers and the proxy `default` tier. | None in the proxy. Handler tiers apply only if Upstash is configured. |
| Name in the greeting | First name from Clerk (`context.ts:14-22`). | None. |

## 11. Security and privacy

- **Ownership.** Every read and write filters on `userId`, and every file is checked against its conversation before it is attached (`messageInput.ts:55-63`, `upload.ts:35-37`, `gridFsFileStore.ts:75`).
- **Personal access tokens (finding C1, closed).** No `/api/mitra` or `/api/ai` route is on the token allow-list, so the proxy answers 403, and `getCurrentUserId()` refuses a token by default ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)).
- **Downloads.** Files are served with `nosniff`, a sandbox Content Security Policy, and an inline `Content-Disposition` (`files/[id]/route.ts:20-29`). Only allow-listed, sniffed types are stored (`attachments.ts:43-65`). SVG and HTML are refused.
- **Untrusted text.** The prompt wraps stored file text, and the reply's text is shown as text, not HTML (not verified in the message renderer).
- **Errors.** Route errors are logged by type and message only, and the chat text is not logged (`route.ts:462-463`, `title/route.ts:43-44`). The user sees a fixed message in production (`route.ts:507`).
- **Guardrail.** Section 5. Background generation (title, summary, reflection) uses the same user key, and the summary prompt forbids advice.
- **Erasure.** Section 7. Feedback and the turn ledger are erased with a chat delete and with the account.
- **Logging.** The turn ledger row stores the provider, model, prompt mode and step counts (`messages/route.ts:432-454`). It does not store the chat text in this module (not read in full).

## 12. Failure modes and degradation (and open questions)

Findings are numbered C1 to C16 for the review log. Each was read from the code, not reproduced. Impact is the page author's view, to be checked in the review.

| # | Finding | Where | Impact |
| --- | --- | --- | --- |
| C1 | **Tokens reach the chat.** Only speech refuses a token. A write token can send, rename, delete one chat or delete every chat. | `patPolicy.ts:5-10`, `currentUserId.ts:19-38`, every route except `speech/route.ts:30` | High (scope and design, needs a decision) |
| C2 | **Fixed (#773 for feedback, #753 for the ledger): single and bulk delete remove both.** Rows of chats deleted earlier expire with the 90-day TTL. | `conversations/route.ts`, `[id]/route.ts`, `ledgerStore.ts` | Was Medium |
| C3 | **Fixed in #773.** The legacy thread is carried over once: any chat delete records `mitraChatMigrations`, and deleting the carried-over chat removes its legacy rows. | `conversations/route.ts`, `conversations.ts` (`deleteConversation`, `migrateLegacyThread`) | Was Medium (deleted history came back as "Earlier chat") |
| C4 | **Fixed in #773 (the stream now ends with an error when the save fails, `saveTurn.ts`).** Was: a failed save of the reply was silent. `appendMessages` returns `false` when the chat is full (2000 messages), and the route discards that. A rejection is caught and returns `false` too, so the `logEvent` in the catch never runs. | `messages/route.ts:457-464`, `conversations.ts:189` | Medium (reply shown but not kept, no log) |
| C5 | **Fixed in #773: redo and edit keep the old turn until the new one is saved; the "down" feedback is written only then.** Was: the old reply was deleted before the new one existed. | `messages/route.ts:216-234`, `457-458` | Medium (user loses a reply) |
| C6 | **Summary failure removed the window cap (fixed in #752).** When summarising failed, the whole gap was sent verbatim with no cap. `gapFallbackStart` now keeps the gap but never more than one extra window. The summary is still a blocking call retried on later turns (#755). | `window.ts`, `messages/route.ts` | Fixed; remainder in #755 |
| C7 | **Step limit drift (fixed in #752).** The feedback route now imports the shared `MAX_TOOL_STEPS` (30) instead of its own 9. | `feedback/route.ts` | Fixed |
| C8 | **A thumbs-down can cost a model call with no handler limit.** The feedback POST has no `ai` tier. It may schedule a reflection that calls the model. Only the proxy `default` tier applies, and only on hosted. | `feedback/route.ts:50`, `64-108` | Medium (cost) |
| C9 | **Speech has no handler limit.** It spends the user's key on every call, with no `ai` tier. | `speech/route.ts:29-60` | Low to medium (cost on the user's key) |
| C10 | **Unrestricted gate is correct, but the naming is misleading.** The argument named `hosted` means "not privileged". The comment in `promptMode.ts:20` is unchanged since ADR 0070. | `route.ts:335`, `promptMode.ts:20-23` | Low (readability) |
| C11 | **Self-host env key bypasses the operator kill switch.** The route bills every candidate to the user, so the env key is billed to `local`, and the gate in `meter.ts:33` checks only `OPERATOR`. This may be intended on self-host, where the user is the operator. Not decided in an ADR that was read. | `messages/route.ts:159`, `modelRouter.ts:118-125`, `costs/meter.ts:33` | Low (intent unverified) |
| C12 | **Count-then-insert and check-then-put races.** Two creates can both pass the 200 cap. Two uploads can both pass the 50 MB quota. | `conversations.ts:87`, `upload.ts:43-47` | Low |
| C13 | **OpenAPI disagreements.** Section 6 lists them: no 500 or 502 on messages, no 500 on several GETs, 429 on feedback without a limit in code, undocumented feedback body. | `public/openapi.json`, section 6 | Low (documentation) |
| C14 | **Missing or failed key lookup reads as "no key".** A database failure in `listUserAiKeySecrets` is caught and treated as no stored keys, so a hosted user is told to add a key during an outage. | `modelRouter.ts:41`, `messages/route.ts:145-158` | Medium (misleading message) |
| C15 | **Advisor blocked reply is stored without checking.** The append result is ignored. | `messages/route.ts:245-249` | Low |
| C16 | **Model selection is not validated in the route.** The string is passed on as given, up to any length. How the router treats an unknown string was not traced. | `messages/route.ts:115`, `modelRouter.ts:70-80` | Low (unverified) |

Degradation:

- No key: 400 `no_ai_key` with a hint. An attachment the model cannot read: 422 `attachment_unsupported` (`messages/route.ts:145-157`).
- Stored keys cannot be read: a retryable error, never `no_ai_key` (#753). A self-hosted install with an environment key uses that key instead (`modelRouter.ts`). If the model list cannot be loaded, the model menu says so rather than asking for a key.
- Provider or stream error: the client gets the error and can retry. The user turn stays stored, and the reply is not (`route.ts:457-458`).
- Summary failure: the window is not capped (C6).
- Attachment too large for the budget, or no longer in storage: a placeholder text part, not an error (`prepareMessages.ts:72-96`).
- Memory, notes, skills, experience or portfolio context failing: each read is caught or defaulted to empty (`route.ts:289-296`). A failed portfolio context gives an empty string.
- Title failure: the current title stays, and the client asks again after the next reply if it is still automatic (`MitraChatClient.tsx:177-180`).

Open questions:

- Should the summary fallback be capped, and skipped after a failure rather than retried each turn (C6)?
- Is billing the self-host env key to `local` intended (C11)?

## 13. Testing

Unit and route tests exist (Vitest, no database, not run for this page):

- `src/lib/mitra-chat/`: `conversations.test.ts`, `prepareMessages.test.ts`, `window.test.ts`, `attachments.test.ts`, `requests.test.ts`, `responseText.test.ts`, `followUps.test.ts`, `generateTitle.test.ts`, `title.test.ts`, `starters.test.ts`, `languages.test.ts`, `range.test.ts`, `askUser.test.ts`, `mustAsk.test.ts`, `uiHelpers.test.ts`.
- Routes: `src/app/api/mitra/conversations/[id]/messages/route.test.ts` (240 lines), `conversations/[id]/feedback/route.test.ts`, `speech/route.test.ts`, `models/route.test.ts`.
- Orb: `src/components/mitra/orbState.test.ts`, `orbGaze.test.ts`.

Not present, from the file list:

- No test for `messageInput.ts`, `summarize.ts`, `limits.ts`, `upload.ts` or `gridFsFileStore.ts`.
- No test for the conversation list, item, title or context routes, or the files routes.
- No component test for the chat (`ChatThread`, `Composer`, `ConversationRail`).
- No test that a failed save is logged (C4).
- No test of the redo ordering (C5) or the summary fallback cap (C6).

Whether the existing tests pass was not verified.

## 14. Related ADRs and archive

- [0036 full-page Mitra chat](../decisions/0036-mitra-chat-workspace.md): conversations, history and attachments.
- [0048 empty state, uploads and mobile fit](../decisions/0048-mitra-chat-empty-state-and-mobile-fit.md): the empty state and upload affordances. The CSS behind the mobile fit was not read.
- [0053 personal access tokens](../decisions/0053-personal-access-tokens.md): the token rules (C1).
- [0054 unrestricted Mitra, local only](../decisions/0054-unrestricted-mitra-local-only.md) and [0070 admin users](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md): the gate in section 5.
- [0018 AI insights scope](../decisions/0018-ai-insights-scope.md): BYOK and the hosted operator-key rule, cited by `userAiConfig.ts`.
- [0082 Mitra chat web search](../decisions/0082-mitra-chat-web-search.md) and [0111 web access provider chain](../decisions/0111-web-access-provider-chain.md): the search tools.
- [0102 reply languages](../decisions/0102-mitra-reply-languages.md): English, Hindi, Hinglish and eight Indian languages.
- [0103 natural voices for Listen](../decisions/0103-natural-voices-for-listen.md): the speech route.
- [0106 cost dashboard and kill switches](../decisions/0106-cost-dashboard-and-kill-switches.md): the meter and gate (C11).
- [0110 one Mitra mascot, the orb](../decisions/0110-mitra-orb-single-mascot.md): the orb.
- [0104 Gemini decision model](../decisions/0104-gemini-decision-2.md): the optional decision model, cited in code (not read).

The archive was not searched for this page. Shipped build detail for the chat stays in `docs/archive/`.

## 15. Review log

This is the review log for all three Mitra chat pages: [this page](./mitra-chat.md), [tools and rich replies](./mitra-chat-tools.md) and [memory and harness](./mitra-chat-memory-and-harness.md). Reviewed on 2026-12-25 under issue #752 by five read-only agents (code, security, design, senior developer, performance) and the three page authors' findings (C, T and M numbers). Each finding was checked in the code before a decision. No cross-user access hole was found: every route is session-scoped and owner-checked, unrestricted mode and the advisor are decided server-side from the session, writes to holdings and skills need a card the user confirms, and uploads, file serving and fetching are guarded. The real risks are an injection reaching tools that write alerts and memory, a stopped reply saved as complete, and the cost of the turn path. **Fix now** = fixed in this PR. **Issue** = filed: #753 (confirmation, injection, PAT reach, locks, integrity; ADR 0117), #754 (silent loss, provenance, accessibility, kit), #755 (time to first token, prompt size, rendering, route structure, docs, tests).

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | `search_context`, `get_news` and `call_platform_api` returned outside text unfenced while alert-writing tools can run in the same turn (T3 to T5) | security, writer | High | Fix now (sanitised like other outside text); confirmation card for alert writes is #753 | `chatTools.ts`, `mcp/tools.ts`, `platformApiTools.ts`; tests |
| 2 | Stop or a closed tab saved the partial reply as complete (the SDK reports `isCancelled`, not `isAborted`), duplicating the user message on resend and leaving half-streamed tool calls in history | code, senior dev, design | High | Fix now | `replyPolicy.ts`, `messages/route.ts`; test |
| 3 | A failing summary sent the whole unsummarised history, retried every turn (C6) | code, senior dev, perf | High | Fix now (capped at one extra window); blocking call and back-off in #755 | `window.ts`; test |
| 4 | A memory's text was never tied to its quote, so a real quote could carry an invented fact (M3) | security | Medium | Fix now | `memory/rules.ts`; test |
| 5 | Feedback route used its own step limit of 9 (C7) | code, senior dev, writer | Medium | Fix now | `feedback/route.ts` |
| 6 | Alert writes without confirmation, `forget` without confirmation, skill and summary injection, sticky attachment taint, fail-open tool gating, PAT reach to chat and memory (maintainer decision), search egress, no rate limits or in-flight lock, redo deletes before success, `seq` and cap races, silent save failure, orphan uploads, deletion gaps (C1 to C5, C8 to C16, T1, T2, T6 to T8, M1 to M8) | security, code, senior dev | High / Medium | Issue (ADR 0117) | #753 |
| 7 | Composer drops the message when the conversation cannot be created, stopped replies look complete, errors hidden on phones, thin provenance (tools, memories used, no unrestricted indicator), cards without status, menu and palette semantics, touch targets, kit drift | design | High / Medium | Issue | #754; model menu keys and touch targets fixed |
| 8 | Portfolio context and summary on the critical path, serial reads, flat tool-size budget, whole history loaded each turn, un-memoised thread re-parses markdown per token, orb per message, 400-line route, missing tests and indexes, stale openapi and ADR 0089 | perf, senior dev | High / Medium | Issue | #755 |
| 9 | Reflection awaited inside `onEnd` holds the stream open | code, perf, senior dev | Medium | Issue (needs a request-scope decision for `after()`) | #755 |
| 10 | Per-conversation and per-user ownership, upload sniffing and nosniff serving, SSRF guard, GET-only platform tool, server-side prompt mode, summary email opt-in and unsubscribe | security, code | n/a | Reject: checked and sound | routes, `upload.ts`, `modelRouter.ts`, `composePrompt.ts` |

**Verified after the fixes:** `npm run lint`, `npx tsc --noEmit`, `npx vitest run` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,760 tests pass and 679 Python tests pass. Not run: `npm run build` (CI), a live model turn, a browser, a real cancel against the SDK (the cancel fix follows the SDK source and is tested through the pure `shouldSaveReply`, not an end-to-end stream), anything in production.

**Production checks for the maintainer after deploy:** (1) in a chat, start a long reply and press Stop, reload, and confirm the partial reply is gone and a resend does not duplicate your message; (2) ask about a stock in a long chat (over 30 messages) and confirm replies still start; (3) save a memory through chat and confirm the text matches what you said; (4) ask Mitra about news for a holding and confirm the reply reads normally; (5) a thumbs-down on a reply that used nine or more tools no longer says the step limit was hit.

**Update, 2026-12-25 (#665):** C1 is decided and built: tokens reach no chat, memory, file or AI route ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)). The auth column of section 6 predates this.

**Update, 2026-12-26 (#754, part):** the Skill Vault is a native modal `<dialog>`, so focus stays inside, Esc closes it and focus returns to the opener; "Use" still leaves the message box focused (`e2e/skill-vault.spec.ts`). Not checked with a screen reader or on a real phone. The other items of #754 are open.

**Update, 2026-12-26 (#754, notices and a11y):** `Composer` keeps `role="status"` alerts (dictation errors, file notices, failed upload warning) visible on phones (<= 640px) while hiding the static keyboard hint; `ChatThread` resets a stale stored model selection to `auto` once `/api/mitra/models` resolves so the pill and request agree; `isImeComposing` catches Safari `keyCode === 229` in `Composer` and `MessageView`; `ConversationRail` prevents double-commit on Enter + blur; `"Needs work"` and `"Skills"` buttons match their visible labels in `aria-label`. Other items in #754 remain open.

**Update, 2026-12-26 (#754, stopped mark, jump button, combobox and mobile drawer):** pressing Stop marks that assistant bubble `"Stopped — not saved"` and hides Copy/Listen/Helpful/Needs work (keeping Redo); `ChatThread` shows a `"Jump to latest"` button when scrolled up and announces completion/stop via `LiveStatus`; the slash-command textarea exposes `role="combobox"` with `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, and `aria-activedescendant` wired to `SlashCommandPalette` option IDs; the mobile history drawer gains a backdrop scrim and Escape-to-close; `Rail.module.css` uses `var(--color-text-on-dark)` instead of raw `#fff`. Other items in #754 remain open.

**Update, 2026-12-26 (#754, cards, disclosure and kit):** `SkillProposalCard` shows a full-body toggle when its preview is truncated, uses sentence case `"Save skill"`, and labels read-only cards; `HoldingProposalCard` labels read-only cards and replaces raw `#fff` with `var(--color-text-on-dark)`; both cards use 44px coarse pointer button targets; `ChatThread` hides Edit on card-confirmation bubbles; `FeedbackBar` discloses TTS provider usage on Listen; `.disclaimer` moves from 11.5px faint to 12px muted. Other items in #754 remain open.

**Update, 2026-12-26 (#754, tool labels and starter icons):** `toolActivity.ts` adds human labels for the market/stock tools (`search_symbols`, `get_quote`, `get_company_fundamentals`, `get_price_history`, `get_news`, `list_ipos`, `get_ipo`, `get_indices`), and `clientVerifyNotice` reuses `toolLabel` instead of raw underscores. `EmptyState` replaces emoji in starter cards with monochrome inline SVG icons and uses sentence case `"Mitra financial copilot"`. Other items in #754 remain open.

**Update, 2026-12-26 (#754, completed):** bumped remaining `10–11.5px` text across Mitra chat CSS modules (`Chat`, `ModelSelectorPill`, `Rail`, `SkillVaultDrawer`, `SlashCommandPalette`, `ToolActivity`) to `12px`, added `44px` coarse pointer targets to `Rail` (`.newChat`, `.action`, `.confirmYes`, `.confirmNo`) and `FeedbackBar` (`.btn`, `.tag`, `.save`), and clarified `/mitra-activity` headings to `"Alerts Mitra has changed"`. Deferred backend-only provenance features (server-persisted `"Forgot"` undo, per-reply injected-memory list, unrestricted/cost badge in chat, linkified citations inside `MarkdownLite`) can be filed as dedicated feature issues if needed.

**Update, 2026-12-29 (#753, data integrity).** The items of #753 that need no maintainer decision, migration or unique index:

| Item | Outcome |
| --- | --- |
| Redo and edit delete the old reply first | Already fixed in #773: the new turn is written before the old one is removed. Checked again, no change. |
| A failed reply save is silent; the start of `onEnd` is outside the try/catch | Already fixed in #773 (`saveTurn.ts`; the save is inside the try). Checked again, no change. |
| A memory read failure reads as "Nothing saved yet" | Fixed: the prompt says the memories could not be read, and Settings shows the error without the empty-list text. |
| A database failure reads as "add a key" | Fixed: the model router throws instead of returning no candidates. |
| A repeat `remember` overwrites a Settings memory and Undo deletes it | Fixed: Settings memories are left as they are; an updated chat memory shows "Updated memory" with no Undo. |
| Bulk delete leaves feedback and ledger rows | Feedback was fixed in #773; ledger rows now go with single and bulk delete. |
| `seq` reserved before insert (gaps, reuse) | Open: needs a unique index on existing data. |

