# Mitra chat: tools

## 1. Summary and status table

This page covers **what Mitra can do in one chat turn**: the tool surface the model is given, every tool group with its inputs, output, scope and side effects, the rich-reply (A2UI) cards, the guardrail wording, unrestricted mode, and the prompt-injection and data-exposure posture. The Mitra chat feature is documented in three pages:

- [mitra-chat.md](./mitra-chat.md) covers the core chat: conversations, the messages route and streaming, the context window, attachments and speech.
- **This page** covers the tools.
- [mitra-chat-memory-and-harness.md](./mitra-chat-memory-and-harness.md) covers memory, skills, the experience loop, the eval harness, the Mitra activity log and the summary email.

In short, Mitra (the workspace at the full-page chat, and the drawer chat served by `/api/ai/chat`) is a tool-calling model. On each turn the server decides which tools exist, the model calls some of them, and every result goes back into the same reply. The model never writes a component, a figure or a URL that reaches the screen directly. Writes to user data are of three kinds:

- **Alert writes** (`create_alert`, `update_alert_params`, `set_alert_status`) save at once, with no card, and are logged.
- **Memory writes** (`remember`, `forget`) save at once, with no card.
- **Holding changes and skill saves** are only proposed. A card the user confirms makes the actual write.

| Item | Value |
| --- | --- |
| Owner area | `src/lib/mitra-harness/` (tool surface, verify, prompt composer, playbooks), `src/lib/mitra-chat/` (web, notes, ask-user, holding proposal, execution, commodity, memory and card helpers), `src/lib/ai/` (chat tool builders, A2UI tool builders, platform API, untrusted-text helper), `src/lib/ai/research/` (web search and page reading), `src/lib/mitra-skills/` (skill tools), `src/components/mitra-chat/` (cards and renderer). |
| Entry points | Workspace: `src/app/api/mitra/conversations/[id]/messages/route.ts` (POST; tools assembled at lines 311-332). Drawer: `src/app/api/ai/chat/route.ts` (surface `drawer`, lines 154-165). |
| UI | `MessageView.tsx`, `ToolActivity.tsx`, `A2uiView.tsx`, `chatCatalog.ts`, `HoldingProposalCard.tsx`, `AskUserCard.tsx`, `ChatThread.tsx` (card actions, lines 166-174). |
| ADRs | [0022](../decisions/0022-mitra-navigation-and-file-import.md) (navigation), [0030](../decisions/0030-intelligent-stop-loss-and-mitra-alert-tools.md) (alert tools), [0034](../decisions/0034-mitra-screener-assistant.md) (screener), [0035](../decisions/0035-mitra-advisor.md) (advisor-only mode, linked only), [0054](../decisions/0054-unrestricted-mitra-local-only.md) and [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md) (unrestricted mode), [0076](../decisions/0076-mitra-asks-clarifying-questions.md) (ask-user), [0077](../decisions/0077-a2ui-rich-replies.md) (rich replies), [0078](../decisions/0078-analyst-desk-chat-cards.md) (analyst cards), [0080](../decisions/0080-mitra-proposes-holding-changes.md) (holding proposals), [0082](../decisions/0082-mitra-chat-web-search.md) (web search), [0083](../decisions/0083-mitra-memory.md) (memory), [0089](../decisions/0089-mitra-harness-architecture.md) (harness). |
| Issue | [#752](https://github.com/AnkushGitRepo/marketmitra/issues/752) (documentation). |
| Last reviewed | 2026-12-25, read from code by the page author. No tests were run, no database or network calls were made, and no `.env` file was read. `public/openapi.json` was checked by path, method, body properties and response codes. Live provider behaviour, the MCP market-data sources and the fundamentals service were not exercised. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Market-data tools (10, read-only, from the MCP layer) | Built (`src/lib/mcp/tools.ts`, adapted at `src/lib/ai/chatTools.ts:56-71`). |
| Notes tools (`list_notes`, `get_note`) and the notes block in every prompt | Built (`notesTools.ts`, `notesContext.ts`). |
| Conviction, journal, cash, what-if and tax tools (read-only) | Built (`executionTools.ts`). |
| Commodity prices | Built (`commodityTools.ts`). |
| Navigation and screener tools | Built (`chatTools.ts:120-171`). The workspace shows the destination as a link, it does not move the page. |
| Alert tools (list, create, update params, pause or resume, never delete) | Built (`chatTools.ts:198-379`). No user switch gates them. |
| Web search and page reading, with a per-reply budget and an address allow-list | Built (ADR 0082). |
| `find_ipo_pages` (fixed broker-page lookup) | Built (`mitra-chat/webTools.ts:87-119`). |
| Ask-the-user card (forced on one narrow case) | Built (ADR 0076). |
| Holding change card (propose, then the user confirms) | Built (ADR 0080). |
| Memory save and forget (direct, no card) | Built (ADR 0083, see [memory page](./mitra-chat-memory-and-harness.md)). |
| Skill create and update (proposal card) | Built (see [memory page](./mitra-chat-memory-and-harness.md)). |
| Platform API read (`call_platform_api`, GET only) | Built, on by default (`schema.ts:15`). |
| A2UI cards in the workspace: notes and portfolio snapshot | Built. Analyst and desk cards are offered only in the analyst chat, not in Mitra chat. |
| Unrestricted mode | Built, off by default, admin-only on hosted. |
| Mitra Advisor tool set (advisor-only mode) | Built, out of scope here (ADR 0035). |
| Cited-source, disclaimer and trade-action checks | Built as logs only (section 12). They do not change a streamed reply. |

## 2. Goals and non-goals

Goals (as implemented):

- The model can answer from live and stored data, and every data-bearing answer names where the data came from.
- Every write to user data is either logged and bounded (alerts), or shown to the user on a card before it is saved (holdings, skills), or limited to what the user said in their own words (memory, quote check).
- Text that came from outside the app (web pages, headlines, filings, notes copied from web pages) is fenced as data where the tool wraps it. Section 11 lists where it is not.
- A failing tool returns a plain error object to the model, not an exception, so the turn can carry on.

Non-goals (as implemented today):

- No tool moves money, places an order, deletes an alert, deletes a holding, or changes settings, security or billing (ADR 0022, amended by ADR 0030, and `chatTools.ts:26-35`).
- No tool gives a buy, sell or hold verdict. Guarded mode forbids it in the prompt (`prompts.ts:7-13`). Unrestricted mode is the only exception (section 5).
- No tool sends the user's data to a third party except the search path described in section 11, which is accepted by design and documented here.

## 3. User flows

**Asking a market question.** The user types a question. The model answers from the tools it chooses. Read-only tools return facts in the same reply. The tool activity row (`ToolActivity.tsx`) lists the tools used, with a running and failed state, and no inputs or outputs (`toolActivity.ts:120-124`).

**Researching the web.** With web search on (the preference default is on), the model may call `web_search` and then `fetch_page`. `fetch_page` opens only an address that a search of the same run returned, the stored search result is what is fetched, and an address with credentials is refused (#775, `src/lib/ai/research/urlGuard.ts`, shared with the research reports under ADR 0082). The reply cites sources inline or in a Sources line. The verifier checks this and only logs a warning when it is missing (`verify.ts:78-85`).

**Proposing a holding change.** The model calls `propose_holding_change`. A card appears with the current holding and editable shares and average price. The user edits the numbers and presses Confirm, which calls `/api/holdings` (POST, PATCH or DELETE). Only then does the card send a confirmation message to the chat (`HoldingProposalCard.tsx:33-35`). Cancelling sends a message saying nothing changed.

**Answering a clarifying question.** The model calls `ask_user` with 2 to 6 options. The card shows them plus a free-text box. The answer is sent as the next user message, which repeats the question so it makes sense on its own (`askUser.ts:40-43`). The bubble shows only the answer (`visibleAnswer`, `askUser.ts:62-66`).

**Seeing a rich card.** With "Rich replies" on (`richReplies`, default off), the model may call `show_notes` or `show_portfolio_snapshot`. The server builds the card from the user's own data. The model only receives a text summary and writes the interpretation (section 4).

**Creating or changing an alert.** The model calls `list_alerts` first, then `create_alert`, `update_alert_params` or `set_alert_status`. The change happens at once and is logged to the activity log with the model's reason (`chatTools.ts:267-276`). The user is not asked first.

**Remembering a fact.** The model calls `remember` with a quote from the user's own text. The fact is saved at once if the quote check passes (section 5).

## 4. Architecture

### Tool surface

Component view. Solid lines are code calls. Dashed lines are data that reaches the model.

```mermaid
flowchart LR
  Req["POST messages route (workspace)"]
  Drawer["POST api ai chat (drawer)"]
  Build["buildChatTools (chatTools.ts)"]
  Surf["resolveToolSurface (toolSurface.ts)"]
  Prompt["composeMitraPrompt (composePrompt.ts)"]
  Model["Model (streamChat)"]
  Verify["verifyFromParts (verify.ts)"]
  Ledger["recordTurnLedger (ledger.ts)"]

  subgraph Read["Read tools"]
    MCP["10 market data tools (mcp/tools.ts)"]
    Ctx["search_context, list_notes, get_note"]
    Fin["conviction, journal, cash, tax, what if"]
    Com["get_commodity_prices"]
    Nav["navigate, open_stock, open_screener"]
    Plat["call_platform_api (GET only)"]
  end

  subgraph Gated["Gated tools"]
    Web["web_search, fetch_page, find_ipo_pages"]
    Mem["remember, forget"]
    Ask["ask_user"]
    Hold["propose_holding_change"]
    Skill["load_skill, list_skills, create_skill, update_skill"]
    Cards["show_notes, show_portfolio_snapshot"]
    Alerts["list_alerts, create_alert, update_alert_params, set_alert_status"]
  end

  Req --> Build
  Drawer --> Build
  Build --> Surf
  Req --> Surf
  Drawer --> Surf
  Surf --> Read
  Surf --> Gated
  Surf --> Model
  Prompt --> Model
  Model --> Verify
  Model --> Ledger
  Mem -.-> Prompt
```

Gating, in the order `resolveToolSurface` applies it (`toolSurface.ts:54-127`):

1. Advisor-only mode replaces the whole set with the advisor tools (`toolSurface.ts:55-61`).
2. Alert writes are dropped when a file is attached (`toolSurface.ts:70-81`). Everything else in the base set stays.
3. Platform API needs `platformAccess` (`toolSurface.ts:87`).
4. `ask_user`, `propose_holding_change`, skills and `show_*` cards are workspace-only (`toolSurface.ts:92-105`, `117`). Holding changes are also dropped when a file is attached (`toolSurface.ts:97`).
5. Web tools need `canSearchWeb`, which is the web-search preference, with no file attached and not in advisor-only mode (`route.ts:279`, `toolSurface.ts:107`).
6. Memory writes need `canWriteMemory`, which is memory on, no file attached and not advisor-only (`route.ts:282-283`, `toolSurface.ts:112`).
7. Cards need `richReplies` (`route.ts:309`, `toolSurface.ts:117`).

The route passes `hasAttachments` into every gate, so a file cannot unlock a write, and a file's text cannot ask for a web search (`route.ts:277-283`).

### Main-request sequence

```mermaid
sequenceDiagram
  participant U as User
  participant R as Messages route
  participant S as Tool surface
  participant M as Model
  participant T as Tool
  participant V as Verifier
  U->>R: Send message
  R->>S: Resolve tools for this turn
  S-->>R: Tools plus enabled groups
  R->>M: Prompt plus tools (max 30 steps)
  M->>T: Call tool (for example a read tool)
  T-->>M: Result (untrusted text fenced where wrapped)
  M-->>R: Stream text and tool parts
  R->>V: onEnd check (logs only)
  R-->>U: Stored reply with card parts
```

### Turn with a web search, then a card

A user asks why a holding moved and asks for a portfolio card. Web search and the card are both on.

```mermaid
sequenceDiagram
  participant U as User
  participant M as Model
  participant W as Web tools (per reply)
  participant P as Search providers
  participant C as Card tool
  U->>M: Why did my holding move, show my portfolio
  M->>W: web_search (query 2 to 200 characters)
  W->>P: Query (provider chain, then keyless)
  P-->>W: Hits (title and snippet fenced)
  W-->>M: Results with can_open flags
  M->>W: fetch_page (address from a search result)
  W-->>M: Page text inside an untrusted block
  M->>C: show_portfolio_snapshot
  C-->>M: Text summary only (the card goes to the chat)
  M-->>U: Written reply plus the card, Sources line
```

### Holding proposal and confirmation

```mermaid
sequenceDiagram
  participant U as User
  participant M as Model
  participant H as Proposal tool
  participant Card as Holding card
  participant API as Holdings API
  U->>M: Add shares of a stock I hold
  M->>H: propose_holding_change (action, symbol, totals)
  H-->>M: Awaiting confirmation (current holding or null)
  Note over M,H: Loop stops, nothing is written
  M-->>U: Card shows current values and editable fields
  U->>Card: Edit numbers and press Confirm
  Card->>API: POST, PATCH or DELETE (user as edited)
  API-->>Card: Saved
  Card->>M: Confirmed message (next user turn)
```

### Ask-the-user card

```mermaid
sequenceDiagram
  participant U as User
  participant M as Model
  participant A as ask_user tool
  participant Card as Question card
  M->>A: ask_user (question and 2 to 6 options)
  A-->>M: waiting_for_user
  Note over M,A: Loop stops after this call
  M-->>U: Card with options and a free-text box
  U->>Card: Pick options or type an answer
  Card->>M: Question plus answer (next user message)
```

### A2UI render pipeline

```mermaid
flowchart TB
  Data["User data (holdings, notes)"]
  Build["Server builder (a2ui/notesCard.ts, portfolioSnapshot.ts)"]
  Out["Tool output: shown, messages, summary"]
  Model["Model gets summary text only (toModelOutput)"]
  Store["Stored in the tool part"]
  View["MessageView, isCardToolPart (a2uiToolTypes.ts)"]
  Dyn["A2uiView, loaded client side only"]
  Cat["chatCatalog (basic catalog, Button replaced)"]
  Render["A2uiSurface draws Text, Column, Row, Divider, Button"]
  Act["Button event (ChatThread onCardAction)"]
  Open["open_note: router to /notes with id"]
  Ask["ask_note: sends a question to the chat"]

  Data --> Build --> Out
  Out --> Model
  Out --> Store --> View --> Dyn --> Cat --> Render --> Act
  Act --> Open
  Act --> Ask
```

## 5. Domain rules

**Who may see what, by tool.** Every tool that reads user data takes the user id from the server session (`getCurrentUserId`, route line 99), never from the request body. Tools with no signed-in user return `{ available: false }` or `{ error }` (`executionTools.ts:63-70`, `notesTools.ts:42`, `chatTools.ts:203`).

**Market data.** The ten MCP tools are read-only and public: `search_symbols` (`mcp/tools.ts:71`), `get_quote` (:87), `get_company_fundamentals` (:109), `get_price_history` (:131), `get_news` (:153), `list_ipos` (:189), `validate_ipo_metrics` (:216), `get_market_indices` (:251), `run_screener` (:265), `get_screener_options` (:276). Each tool's `run` is called directly (`chatTools.ts:59-70`). Their own output is not checked here.

**Conviction, journal, cash and tax.** Read-only, scoped to the signed-in user (`executionTools.ts:92-173`). User-written text (reasons, theses, reflections, cash labels, waiting-for text) is passed through `untrusted()` before the model sees it (`executionTools.ts:85-88`, `137`). The what-if tool is arithmetic: it changes nothing and says so in its result (`executionTools.ts:146-148`). The tax tool takes two booked-gain figures from the model, but only uses figures the user gave (`executionTools.ts:154-155`).

**Notes.** `list_notes` returns titles and previews as they are stored (`notesTools.ts:44-45`, `notesList.ts:33-40`). `get_note` returns the body fenced line by line (`notesTools.ts:24-27`, `66`). The notes block in every prompt fences note text and passages (`notesContext.ts:36`, `71`, `79`).

**Alerts.** Three write tools, one read tool (`chatTools.ts:198-379`). Create, update and status change check the parameters against the alert schema and then a tighter Mitra bound (`chatTools.ts:247-252`, `306-311`; bounds in `src/lib/alerts/mitraBounds.ts`). Status can only be `active` or `paused`, and there is no delete (`chatTools.ts:348-353`). Every change writes an activity entry with the model's reason, which the reason field requires to be 10 to 300 characters (`chatTools.ts:189-196`, `267-276`). A change to an alert that is not the user's returns "not yours" (`chatTools.ts:301-302`).

**Holding proposals.** The model supplies action (add, update or remove), symbol, and for add or update the new total shares and average price (`holdingProposal.ts:13-32`). `checkProposal` rejects an add of a held stock, and an update or remove of a stock not held. A rejected proposal shows no card and the model explains in text (`holdingProposal.ts:55-70`, `117-119`). Nothing is written by the tool (`holdingProposalTool.ts:6-9`).

**Ask-the-user.** Question up to 200 characters, 2 to 6 options of up to 60 characters each, optional description up to 140 (`askUser.ts:8-26`). The tool itself changes nothing (`askUserTool.ts:9-17`). On a turn where the message names an unnamed holding while the user has more than one holding and it is the first user turn, the question card is forced (`mustAsk.ts:4-20`, `route.ts:365-375`).

**Web.** Per reply: 12 searches and 10 pages (`limits.ts:19`), and 2 `find_ipo_pages` lookups (`mitra-chat/webTools.ts:21`). Counts are kept per request, so a new reply starts at zero (`webTools.ts:54-55`).

**Skills.** Create and update do not save. They stage a proposal the user confirms on a card (`skillTools.ts:68-88`). They are offered only when no file is attached (`skillTools.ts:24`, `route.ts:325`). Section 2 of the memory page owns the details.

**Memory.** `remember` saves a fact only when the quote is found in the user's own typed messages and the saved text shares a third of its words with that quote (`memory/rules.ts`, the second check added in #752). Identity, bank and login details are refused (`rules.ts:81`). Memory is capped (`rules.ts:83`). `forget` deletes by id, and the description says to use it only on the user's request (`memory/tools.ts:43-53`).

**Platform API.** GET only. The path must start with `/api/` and carry no query string in the path (`platformApi.ts:68`). A deny list covers settings, cron, advisor, the chat's own storage, system operator routes, screener export, MCP and the AI routes (`platformApi.ts:22-31`). The request runs on the same origin with the user's own cookie, and redirects are an error (`platformApiTools.ts:36-41`).

**Verdict and guardrail wording.** In guarded mode, `GUARDRAIL` is appended last to every system prompt (`composePrompt.ts:131-132`). It forbids buy, sell or hold advice and price targets, and requires the closing line "This is a synthesis of public data, not investment advice." (`prompts.ts:7-13`). The verifier scans a guarded reply for trade-action phrases (`verify.ts:50-59`) and checks the closing line on a reply of 120 characters or more (`verify.ts:61-76`). Both produce log entries only (section 12).

**Unrestricted mode.** Off by default (`preferences/schema.ts:36`). When on, `UNRESTRICTED_RULES` replace `GUARDRAIL` and allow a reasoned valuation view using only the data in the prompt, but still forbid return promises and position sizes (`promptMode.ts:12-15`). The closing line is "This is an AI opinion generated from public data, not licensed investment advice. You make the decision." (`promptMode.ts:9-10`). The mode is chosen by `selectPromptMode` (`promptMode.ts:21-23`) with `hosted` set to "not a privileged user" in the workspace (`route.ts:335`). A non-admin on the hosted site is always guarded, even with the preference saved. The drawer resolves the mode through a second function that gives the same answer (`promptModeStore.ts:8-16`). Self-host returns admin true for any signed-in user (`admin.ts:19`, `privilegedModes.ts:8-10`), so unrestricted works on a local install. Hosted admins are the users in `ADMIN_USER_IDS` (`admin.ts:20-24`).

**Step and token budget.** At most 30 tool-calling steps per reply (`limits.ts:13`, `route.ts:397`). Output is capped at 4096 tokens (`route.ts:72`, `399`). A reply that reaches 30 steps gets a step-budget warning in the log and a client notice (`verify.ts:104-110`, `159-161`).

## 6. API reference

The tools are not HTTP endpoints. The HTTP routes this page depends on are listed here and checked against `public/openapi.json`.

| Method and path | Used for | Checked against openapi |
| --- | --- | --- |
| POST `/api/mitra/conversations/{id}/messages` | Runs the tool loop for a workspace turn. | Path present. Body keys match (`mode`, `targetMessageId`, `modelSelection`, `activeSlashCommand`, `message`). Documented responses are 200, 400, 401, 404, 409, 422, 429. The route can also return **500** (`route.ts:507`) and **502** (`route.ts:496`). Those are missing from the spec (T9). |
| POST `/api/ai/chat` | Runs the drawer tool loop (surface `drawer`). | Path present. Documented responses 200, 400, 401, 422, 429. Not checked line by line against the drawer route. |
| POST `/api/holdings` | Confirm of an add (the card sends a body of symbol, quantity, avgPrice). | Path present. Documented 201, 401, 422. The card treats any `ok` response as success (`HoldingProposalCard.tsx:36`). |
| PATCH and DELETE `/api/holdings/{id}` | Confirm of an update or a remove. | Path present. PATCH documents 200, 401, 404 and DELETE documents 200, 401, 404, 422. |
| GET `/api/...` (any documented GET not on the deny list) | Read by `call_platform_api`. | Catalog is built from the spec at load time (`platformApiTools.ts:8`). |

Mitra's own list endpoints for alerts, notes and memory are not part of this page's tool surface and are not checked here.

## 7. Data model

Tools read existing collections and write only through the paths named in section 5. No new collection is introduced by the tools themselves.

| Store | Read by | Written by | Notes |
| --- | --- | --- | --- |
| Holdings | Holding proposal check, portfolio snapshot card, what-if, tax, platform API | Holding card confirm (through `/api/holdings`) | The card's write is the only holding write from Mitra. |
| Alerts | `list_alerts`, `getAlertById` (`chatTools.ts:301`, `358`) | `create_alert`, `update_alert_params`, `set_alert_status` | Source is recorded as `mitra`. |
| Mitra activity log | Mitra activity page | Every alert write (`logMitraAction`, `chatTools.ts:267`, `323`, `366`) | Stores the reason the model gave. |
| Notes | `list_notes`, `get_note`, notes block, `search_context` (private notes) | Not written by any tool | Notes text can be copied from web pages by research reports. |
| Memory | Memory block in the prompt | `remember`, `forget` | Direct write, no card. |
| Conviction, decision journal, cash, trade snapshots | Execution tools | Not written by any tool | Read-only. |
| Mitra turn ledger | Recorded at the end of each turn (`ledger.ts`) | Route `onEnd` | Holds tool names and outcomes for the harness. |
| Search and page quotas | Web tools | Provider chain health and daily counters | Per user, when a user id is passed (`providers/index.ts:103-106`). |

## 8. External dependencies and channels

| Channel | What leaves the app | Who receives it | Notes |
| --- | --- | --- | --- |
| The model provider | The system prompt (portfolio context, notes index, memory, skills, summary) and the conversation, including tool results | The user's chosen AI provider (their own key) | By design. Tool results with fenced text go here too. |
| DuckDuckGo HTML and Google News RSS | The model's search query (2 to 200 characters) | Those two services | Keyless path (`research/webTools.ts:133-142`). Used when providers are missing or fail. |
| Search providers (TinyFish, Tavily, Firecrawl, LangSearch) | The model's search query | Each provider whose key is set | Keys by name: `TINYFISH_API_KEY`, `TAVILY_API_KEY`, `FIRECRAWL_API_KEY`, `LANGSEARCH_API_KEY`. Order from `WEB_SEARCH_ORDER`. |
| Page providers (TinyFish, Tavily, Firecrawl) | An address that came from a search result or the user's own text | Same providers, tried only when our plain fetch is refused or finds no text | Order from `WEB_PAGE_ORDER` (`providers/index.ts:50-52`, `124-133`). |
| Broker pages (`find_ipo_pages`) | A fixed set of address patterns built from the company name | The broker hosts themselves, plus any page provider | See T2. |
| Fundamentals service `/embed` | The `search_context` query | Our own Python service at `FUNDAMENTALS_API_URL` (default localhost) (`rag/embed.ts:13`, `41`) | Our service, not a third party. |
| Market data (MCP tools) | Symbols and parameters | Our own data layer (`fundamentalsApi`, `newsApi`, screener) | Their upstream sources are not checked here. |
| Own origin (`call_platform_api`) | The path and query the model chose, plus the user's cookie | This deployment, at the configured origin (`resolveInternalOrigin`: `NEXT_PUBLIC_APP_URL`, then Vercel's production URL, then loopback; the request's Host is used only in development). The cookie never goes to the origin of a forged Host (#773) | `messages/route.ts`, `platformApiTools.ts` |

## 9. Configuration

Names only. No values are recorded here.

| Name | Used by | Effect |
| --- | --- | --- |
| `TINYFISH_API_KEY`, `TAVILY_API_KEY`, `FIRECRAWL_API_KEY`, `LANGSEARCH_API_KEY` | Web provider chain | A provider is used only when its key is set. With none set, search is keyless only. |
| `WEB_SEARCH_ORDER`, `WEB_PAGE_ORDER` | Web provider chain | Order of providers. |
| `WEB_PROVIDER_USER_DAILY_CAP` | Per-user daily share of the provider quotas | Default 30 per user per day (`config.ts:27`, `54-57`). |
| `FUNDAMENTALS_API_URL` | `search_context` embedding (`rag/embed.ts:13`) | Defaults to localhost. |
| `ADMIN_USER_IDS` | Hosted admin check (`admin.ts:20-24`) | Admins may use unrestricted mode and the advisor on hosted. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `isHosted()` (`admin.ts:1`) | Hosted mode turns the admin rule on. |
| Preferences (not env): `chat.webSearch` (default on), `chat.memory` (default on), `chat.richReplies` (default off), `chat.platformAccess` (default on, `schema.ts:15`), `chat.unrestricted` (default off, `schema.ts:36`), `chat.adaptiveLearning` (default off) | Tool surface gates | Set in Settings. |

## 10. Hosted vs self-host behaviour

| Behaviour | Hosted site | Self-host |
| --- | --- | --- |
| Unrestricted mode | Only a signed-in user listed in `ADMIN_USER_IDS` (`admin.ts:20-24`, `route.ts:335`). Other users are always guarded, even with the preference saved. | Any signed-in user (`admin.ts:19`). |
| Drawer prompt mode | Same rule through `resolvePromptMode` (`promptModeStore.ts:9`). | Same. |
| Provider daily share | Applied per user when a user id is passed (`providers/index.ts:103-106`). | Same code path. |
| Web search, memory, cards, platform API | Per preference, same for every user. | Same. |
| In-process search provider health | Stored in the shared store (`chainOptions.ts`, "shared on the hosted site"). | In process. |

The model provider is the user's own key on both, or the self-host env key (ADR 0018 §2, as cited in `route.ts:139`).

## 11. Security and privacy

**What external text reaches the model, and how it is fenced.** The shared helper `untrusted()` strips control characters, HTML-like tags, code fences and role markers, flattens whitespace and bounds length (`untrusted.ts:13-17`). `wrapUntrusted()` puts each line in an `<untrusted>` block (`untrusted.ts:20-23`). The notice that such text is data (`untrusted.ts:9-10`) is not checked here for being in the system prompt.

| Source | Path to the model | Fenced |
| --- | --- | --- |
| Web search hits (title, snippet, source) | `research/webTools.ts:78` | Yes, each field through `untrusted()` |
| Page text | `research/webTools.ts:114` (`fenceText`) | Yes, one block |
| `find_ipo_pages` titles | `mitra-chat/webTools.ts:112` | Title only, through `untrusted()` |
| Note text via `get_note` and the notes block | `notesTools.ts:24-27`, `notesContext.ts:71`, `79` | Yes |
| Conviction, journal, cash user text | `executionTools.ts:85-88`, `137` | Yes |
| Market news headlines (`get_news`) | `mcp/tools.ts:178-184` | **No** (T3) |
| Search corpus passages (`search_context`) | `chatTools.ts:95-100` | **No** (T4) |
| Note titles and previews (`list_notes`) | `notesTools.ts:44-45`, `notesList.ts:33-40` | **No** (T4) |
| Platform API response bodies | `platformApiTools.ts:42-43` | **No** (T5) |

Attachments cannot unlock writes or web search (section 4). A file's text can still reach the model as context.

**Tools by risk.** Risk means what a tool can do to the user's data or send out of the app. "Writes" is what changes state. "Confirmed by user" means a click is needed first.

| Tool or group | Reads user data | Sends data out | Brings outside text in | Writes user data | Risk |
| --- | --- | --- | --- | --- | --- |
| Market data (10 MCP tools) | No (public) | Symbols only | Sanitised since #752 (T3) | No | Low |
| `search_context` | Yes (private notes) | Query to our fundamentals service | `search_context` sanitised since #752, `list_notes` still unfenced (T4) | No | Medium |
| `list_notes`, `get_note` | Yes (notes) | No | Yes, `list_notes` unfenced (T4, #753) | No | Medium |
| Conviction, journal, cash, tax, what if | Yes | No | User text, fenced | No | Low |
| Commodity prices | No | No | No | No | Low |
| Navigation, `open_stock`, `open_screener` | `open_screener` runs a screen | No | No | No | Low |
| `list_alerts` | Yes | No | No | No | Low |
| `create_alert`, `update_alert_params`, `set_alert_status` | Yes | No | Model reason is logged | Yes, at once, logged (T6) | High |
| `web_search` | Query may hold holdings | Query to search services (T1) | Yes, fenced | No | High |
| `fetch_page` | No | Address (only one a search returned) to page providers | Yes, fenced | No | Medium |
| `find_ipo_pages` | Company name may hold data | Broker URL path (T2) | Titles, fenced | No | High |
| `remember`, `forget` | Yes (memory) | No | No | Yes, at once, no card (T7) | Medium |
| `ask_user` | No | No | No | No | Low |
| `propose_holding_change` | Yes (holdings) | No | No | Only after the user confirms on the card | Medium |
| `create_skill`, `update_skill` | Yes (skills) | No | No | Only after the user confirms on the card | Medium |
| `load_skill`, `list_skills` | Yes (skills) | No | Skill text | No | Low |
| `call_platform_api` | Yes (any allowed GET) | Own origin only (configured origin, #773) | Sanitised since #752 (T5) | No, by design | Medium |
| `show_notes`, `show_portfolio_snapshot` | Yes | No | Note titles only, clipped | No | Low |

**Exfiltration paths.** The portfolio context is in the system prompt on every turn (`composePrompt.ts:104-106`), so the model can read holdings. Anything it puts in a search query leaves the app (section 8). Nothing checks the content of a query (T1). Anything it puts in a company name for `find_ipo_pages` becomes part of a broker URL (T2). The address allow-list (`mitra-chat/webTools.ts:78-81`) closes the route for `fetch_page`, because only addresses from search results or the user's text may be opened. That check does not cover queries or the company name, which the design treats as bounded by the prompt.

**SSRF.** Page reads use `fetchDocument`: https only, no private or loopback address, redirects followed hop by hop and checked again, 3 redirects at most, 6 MB at most, 10 second timeout (`fetchDocument.ts:10-16`, `70-108`; `security/outbound.ts:105-130`, `139-150`). Redirects from http to https on the same host are upgraded (`fetchDocument.ts:84-86`). Search hits are fetched only through the same guard. Not verified: the provider page fetch sends the URL to the provider, which applies its own checks.

**Card links.** A card button can only open `/notes?note=<id>` with a 24-character hex id (`notesCard.ts:68`, `75`). Other card builders emit no links and no images. The only action the chat handles is `open_note` or `ask_note` (`notesCard.ts:72-82`, `ChatThread.tsx:166-174`).

**Rendering.** Cards are drawn from JSON that the server builds. The model cannot write a component (`a2uiTools.ts:10-12`). `A2uiView` is loaded client side only (`MessageView.tsx:36`) and is wrapped so a failed card renders nothing (`A2uiView.tsx:17-25`). Not verified: whether the basic catalog's `Text` component escapes or interprets markup. The builders only put plain, clipped strings into `Text` (`kit.ts:30-32`).

**Auth.** `withRateLimit(handlePOST, 'ai')` wraps the route (`route.ts:511`), 15 requests per minute for a signed-in user (`rateLimit.ts:42`). Every user-data tool takes the session user (section 5).

**Mode gate.** Alert, memory and holding writes are not behind the unrestricted mode and do not depend on it.

**Secrets.** No tool reads `.env` values. Platform API denies settings (`platformApi.ts:24`).

## 12. Failure modes and degradation

Per-tool failure handling. Every tool returns an object, never throws into the stream:

| Tool or group | On failure |
| --- | --- |
| Market data (MCP) | `{ error }` (`chatTools.ts:63-68`). |
| `search_context` | `{ available: false, passages: [] }` when the corpus is unreachable (`chatTools.ts:92`). |
| Notes tools | `{ available: false, error }` (`notesTools.ts:29`, `46-47`). |
| Notes block | Empty string when the notes cannot be read (`notesContext.ts:52-54`). |
| Execution tools | `{ available: false, error }` (`executionTools.ts:60`, `67-69`). |
| Commodity prices | Not checked here. |
| Web search | Falls back to the keyless path, with a notice to the model when providers were set up and none answered (`providers/index.ts:111-122`). A failure of both gives `{ error }` (`research/webTools.ts:71-73`). |
| Page read | `{ error }` with the reason (`research/webTools.ts:109-111`). Providers are tried only for certain refusals (`providers/index.ts:61-63`). |
| Alert tools | `{ error }` for bounds, parameters, missing symbol or "not yours" (`chatTools.ts:247-252`, `301-302`). |
| Platform API | `{ ok: false, error }` for a bad path or a failed or timed-out call (`platformApiTools.ts:34`, `44-46`). Timeout 10 seconds. |
| Holding proposal | `rejected` with a reason, no card, the model explains in text (`holdingProposal.ts:55-70`). |
| Card tools | `shown: false` with a sentence for the model (`a2uiTools.ts:19-20`). |
| Ask-user | Not applicable: the tool cannot fail. |
| Whole route | A generic error message, with detail only outside production (`route.ts:500-508`). Provider failure goes through the failover stream (`route.ts:384`). |

Verification (`verify.ts`, `route.ts:411-423`) runs after the stream ends. Its results go to the log and the ledger. The user sees only the tool-failure and step-limit notice (`verify.ts:147-163`, `MessageView.tsx:283-286`). A guarded reply that breaks the trade-action rule or misses the closing line is not changed (T8).

Known gaps and open questions:

- Search and page reads do not check the content of queries (T1).
- The IPO-page lookup builds broker URLs from model text (T2).
- Some tool results reach the model without fencing (T3, T4, T5).
- Alert writes have no user switch (T6).
- Verification is advisory only (T8).
- Not verified: how the model behaves when a card is shown and it also repeats its figures.

## 13. Testing

Test files that exist for the tools (named, not run):

- `src/lib/mitra-harness/toolSurface.test.ts`, `verify.test.ts`, `composePrompt.test.ts`, `evals.test.ts`, `redo.test.ts`, `ledger.test.ts`, `feedback.test.ts`.
- `src/lib/mitra-chat/webTools.test.ts`, `commodityTools.test.ts`, `executionTools.test.ts`, `holdingProposal.test.ts`, `askUser.test.ts`, `mustAsk.test.ts`, `notesTools.test.ts`, `notesContext.test.ts`, `notesList.test.ts`, `toolActivity.test.ts`, `requests.test.ts`.
- `src/lib/mitra-chat/a2ui/analystCards.test.ts`, `notesCard.test.ts`, `portfolioSnapshot.test.ts`.
- `src/lib/ai/research/fetchDocument.test.ts`, `webTools.test.ts`, `searchTools.test.ts`, `ipoPages.test.ts`, `pageText.test.ts`, and the provider tests under `providers/`.
- `src/lib/docs/featurePages.test.ts`: enforces the Mermaid sequence rule on this page.

Not present, as far as the file listing shows (not exhaustively checked): tests for `chatTools.ts` alert writes, `skillTools.ts`, `memory/tools.ts`, `platformApiTools.ts`, `a2uiTools.ts`, and `CardToolOutput` rendering.

No test was run for this page.

## 14. Related ADRs and archive

- [0022](../decisions/0022-mitra-navigation-and-file-import.md): navigation tools; the hard boundary (no settings, security, billing or delete tools).
- [0030](../decisions/0030-intelligent-stop-loss-and-mitra-alert-tools.md): alert tools, scope and bounds.
- [0034](../decisions/0034-mitra-screener-assistant.md): `run_screener` and `open_screener`.
- [0035](../decisions/0035-mitra-advisor.md) and [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md): advisor-only mode and admin rule.
- [0054](../decisions/0054-unrestricted-mitra-local-only.md): unrestricted mode, local only.
- [0076](../decisions/0076-mitra-asks-clarifying-questions.md): ask-user.
- [0077](../decisions/0077-a2ui-rich-replies.md) and [0078](../decisions/0078-analyst-desk-chat-cards.md): A2UI rich replies and analyst cards.
- [0080](../decisions/0080-mitra-proposes-holding-changes.md): holding proposals.
- [0082](../decisions/0082-mitra-chat-web-search.md): web search and the address allow-list.
- [0083](../decisions/0083-mitra-memory.md): memory tools.
- [0089](../decisions/0089-mitra-harness-architecture.md): harness, verify, playbooks.
- [0090](../decisions/0090-mitra-online-experience-loop.md): experience loop (see the memory page).
- [0104](../decisions/0104-gemini-decision-2.md): optional Gemini decision model that refines task intent and checks replies (`route.ts:130`, `425`).

Archive: no file in `docs/archive/` matched "mitra" when listed. The related pages are [mitra-chat.md](./mitra-chat.md) and [mitra-chat-memory-and-harness.md](./mitra-chat-memory-and-harness.md).

## 15. Review log

The review of the whole Mitra chat feature, with the decision table, is in [mitra-chat.md section 15](./mitra-chat.md#15-review-log). The rows that concern this page:

| Finding | Decision |
| --- | --- |
| T3, T4 (`search_context`), T5: outside text returned unfenced by `get_news`, `search_context`, `call_platform_api` | Fixed in #752 (sanitised); `list_notes` and the confirmation card for alert writes (T6) are in #753 |
| T6, T7: alert writes and `remember` / `forget` run with no confirmation card | Issue #753 (needs a maintainer decision, ADR 0117) |
| T1, T2: model-written search query and broker URL leave the app unchecked | Issue #753 |
| T8: post-turn verification only logs | Issue #755 |
| T9, T12: openapi lacks 500 and 502 on messages, `chatTools.ts` header is stale | Issue #755 |
