# Research

## 1. Summary and status table

Research is the **Research** page (`/research`). A signed-in user picks a subject (a company, a theme or sector, their whole portfolio, or a comparison of two to four companies) and gets a written report. The page uses one generation path:

- **Streamed chapter reports** for the four subjects. Each runs as several model calls, and each chapter streams to the page as its call finishes (ADR 0081). The cards, charts and tables are built by code from stored figures. The model writes the prose.

A second route, `POST /api/research` (a one-shot brief for the same four subjects, not streamed), exists and is in the openapi. The page never calls it: every subject returns before that fetch (`src/app/(app)/research/ResearchPageClient.tsx:95-103`), so the brief is API-only (finding R16).

A report can be saved to the **Notes** vault (`/notes`) as a research note, exported as PDF, Word, Markdown or plain text, and printed. Nothing is stored on the server as a report. The only saved artefact is the note.

Three things on this surface need special care, and this page covers them:

- **Numbers come from code, prose comes from the model.** The model is given the computed tables as markdown and told not to invent figures. No code checks the prose against the figures (section 5).
- **The AI call is the user's own key** (BYOK) on the hosted site. Self-host uses the single local user's env key, counted against the operator cost gate. The web-search services are operator-paid free plans. Since #775 the four report types pass the user id to their daily cap, as chat and the analysts do (section 9, finding R1).
- **Research is always guarded.** Every research system prompt appends the investment-advice guardrail. No research path has an unrestricted variant (section 5).

| Item | Value |
| --- | --- |
| Owner area | Research domain: `src/lib/research/` (company `report/`, `sector/`, `portfolio/`, `compare/`, plus shared `themes*`, `resolveSymbol.ts`, `symbolAliases.ts`, `saveNote.ts`, `blocks*.ts`). Model and web layer: `src/lib/ai/research/` (`generateWithSearch.ts`, `webTools.ts`, `searchTools.ts`, `fetchDocument.ts`, `providers/`). Notes domain: `src/lib/notes/`. Print helpers: `src/lib/print/`. |
| Entry points | Page: `src/app/(app)/research/page.tsx` (client: `ResearchPageClient.tsx`), `src/app/(app)/notes/page.tsx` (client: `NotesPageClient.tsx`). Routes: `src/app/api/research/route.ts`, `report/route.ts`, `sector-report/route.ts`, `portfolio-report/route.ts`, `compare-report/route.ts`, `themes/route.ts`, `src/app/api/notes/route.ts`, `src/app/api/notes/[id]/route.ts`. |
| UI | `src/components/research/` (`SymbolCombobox.tsx`, `ThemeCombobox.tsx`, `ReportActions.tsx`, `blocks/*`, `report/*` including `CompanyReportView.tsx`, `ChapterSection.tsx`, `ExportMenu.tsx`, `useCompanyReport.ts`). `src/components/notes/` (`NotesVault` styles, `NoteList.tsx`, `NoteReader.tsx`, `NoteEditor.tsx`, `NoteTags.tsx`, `NoteExportMenu.tsx`). |
| ADRs | [0081](../decisions/0081-multi-chapter-research-report.md) (chapters, not one prompt), [0073](../decisions/0073-ipo-brief-research-and-unrestricted-verdict.md) (IPO brief research and the unrestricted verdict, which research does not use), [0082](../decisions/0082-mitra-chat-web-search.md) (web search, shared tools), [0111](../decisions/0111-web-access-provider-chain.md) (provider chain). Full list in section 14. |
| Issue | [#742](https://github.com/AnkushGitRepo/marketmitra/issues/742) (documentation). Build issues: #354 (brief), #360 (company report), #364 (web tools), #380 (sector), #390 (portfolio), #394 (compare), #355 and #396 (notes), #607 (provider chain), as named in the code comments. |
| Last reviewed | 2026-12-25, read from code. No tests were run, no database or network calls were made, and no `.env` file was read. `public/openapi.json` was compared by path, method, body properties and response codes. Provider behaviour (rate limits, free-plan terms) and the Next.js route config were not verified live. The e2e folder was not searched. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Company streamed report (9 chapters) | Built. `POST /api/research/report`. |
| Sector (theme) streamed report (9 chapters) | Built. `POST /api/research/sector-report`. |
| Portfolio streamed report (7 chapters) | Built. `POST /api/research/portfolio-report`. Holdings only, no body. |
| Comparison streamed report (7 chapters, 2 to 4 companies) | Built. `POST /api/research/compare-report`. |
| One-shot brief for the four subjects | Built as an API route (`POST /api/research`). Not streamed, not cached, not saved. **The page does not call it** (finding R16). |
| Theme and sector suggestions | Built. `GET /api/research/themes`, public, read-only. |
| Symbol and name resolution (aliases, then live search) | Built. Hand-kept alias map of 11 entries (`symbolAliases.ts:4-16`). |
| Keyless and provider-backed web search and page reading | Built. Provider chain with four optional services (section 8). |
| Cancel on client disconnect (stops in-flight calls) | Built (#775, #744). A cancelled stream or an aborted request (`request.signal`) aborts every model call, web search and page read in progress, and no further search provider is asked. The one-shot brief passes `request.signal` to its model call. |
| Save to Notes (research note, 100,000 characters) | Built. |
| Export: PDF (print), Word, Markdown, plain text | Built for reports and for notes. |
| Per-user daily cap on research web-search quota | Applied (#775): the four report types pass `liveWebDeps(userId)`, so the daily per-user share of the free search quotas applies, as in Mitra chat and the analysts. Finding R1 is fixed. |
| Unrestricted research output | **Not built** by design. Research is guarded (section 5). |

## 2. Goals and non-goals

Goals (as implemented):

- A report is a synthesis of public data and the user's own holdings, not a recommendation. Neutral wording, the disclaimer line at the end of every report (`run.ts:27`, `run.ts:106`).
- The page draws every table and chart from stored figures (`computed.ts`, `companyBlocks.ts`, `portfolio/blocks.ts`). The model writes only prose and the risk and checklist lists.
- A failure in one part never stops the report. Missing data becomes a null section (`gather.ts:24-33`), a failed chapter becomes a `failed` chapter with a note (`run.ts:53`), and a failed risk call keeps the other chapters (`run.ts:96`).
- Holdings and notes are the user's own. Every read is scoped to the session user (section 11).

Non-goals (as implemented today):

- No stored report history. Reports are regenerated on each run and are not cached.
- No investment advice, no price target, no buy, sell or hold verdict, in any mode.
- No retry of a chapter by the user. A failed chapter stays failed until the user runs the report again.
- No multi-user sharing of reports. A note is private to its owner.
- No model-side verification of numbers (section 5).

## 3. User flows

**Company report.** Research page, Company tab. The user types a symbol, a brand name or a company name (`SymbolCombobox.tsx`). The page posts the text to `/api/research/report`. The server resolves it to an NSE symbol (section 5). The chapters stream in, with the computed figures first (before any model call returns). When the stream ends the user can save the report to Notes, export it, or print it.

**Theme report.** Theme tab. `ThemeCombobox.tsx` calls `GET /api/research/themes?q=` as the user types (aborting the last request on each keystroke). A failed request replaces the previous list with "Suggestions could not load" (`loadThemeSuggestions.ts`, #890). The chosen theme is posted to `/api/research/sector-report`. The text the user typed is kept as the subject even when no suggestion is picked; the route then resolves it against the screener's sectors and industries (`sector/gather.ts`), and returns 404 when none match.

**Portfolio report.** Portfolio tab. No input. The server reads the holdings of the session user (`portfolio/gather.ts`, with at most 25 holdings, the largest by cost, `gather.ts:16` and `:46`). With no holdings it returns 404. A holding whose company figures or price history could not be read is named in a "Could not be loaded for this report" card and to the model (`portfolio/gaps.ts`); when nothing could be read for any holding the route answers 503 and makes no model call (#1059).

**Comparison.** Compare tab. Two to four symbols, with four one-click presets (`ResearchPageClient.tsx:26-31`). Duplicate companies are counted once in the streamed route (`compare/gather.ts:68-69`).

**Brief (API only).** The one-shot route accepts the four subjects and returns the figures, the summary and the thesis card. A reply that is not the requested JSON is shown as plain markdown (`src/app/api/research/route.ts:281-287`). The Research page does not reach it (finding R16), and the `ReportBody` component in the page appears unused.

**Save to Notes.** After a report finishes, `ReportActions.tsx` posts the report to `POST /api/notes` with `source: 'research'`. The body is the report content plus a footer, capped to fit the research body limit (`saveNote.ts:46-48`). The title carries the date so repeat runs are told apart (`saveNote.ts:34-43`). The button reads "Saved to Notes" after success. A second save is blocked in the UI.

**Notes vault.** `/notes` lists the user's notes (newest updated first), filtered into Saved research, Stock notes (a note with a symbol) and Sector and general (`vault.ts:26-29`). The reader shows the markdown. The editor (`NoteEditor.tsx`) limits the title to 140 characters and the body to 4,000 characters, or 100,000 for a saved research note (`NoteEditor.tsx:43-54`). A note can carry ticker tags (`NoteTags.tsx`).

**Export.** The report's Export menu offers PDF (opens the browser print dialog for "Save as PDF"), Word, Markdown and plain text (`exportReport.ts:10-15`, `:31-49`). A note's menu offers the same four formats (`exportNote.ts:7-14`).

## 4. Architecture

Component view. Solid lines are code calls. Dashed lines are browser calls.

```mermaid
flowchart LR
  Browser["Browser"]

  subgraph UI["Research and notes UI"]
    RPage["ResearchPageClient (tabs, presets)"]
    Stream["useCompanyReport (NDJSON reader)"]
    CRV["CompanyReportView and ChapterSection"]
    Actions["ReportActions (Save to Notes, Export PDF)"]
    NPage["NotesPageClient (list, reader, editor)"]
  end

  subgraph Routes["API routes (session user required)"]
    RBrief["POST /api/research (brief)"]
    RRep["POST /api/research/report"]
    RSec["POST /api/research/sector-report"]
    RPf["POST /api/research/portfolio-report"]
    RCmp["POST /api/research/compare-report"]
    RThm["GET /api/research/themes (public)"]
    RNotes["/api/notes and /api/notes/[id]"]
  end

  subgraph Domain["src/lib/research"]
    Gather["gather.ts per subject (null safe reads)"]
    Compute["computed.ts, statements, valuation (no model)"]
    Run["run.ts per subject (chapters, concurrency 2)"]
    Tasks["tasks.ts (prompts, budgets, parsing)"]
    Resolve["resolveSymbol.ts and symbolAliases.ts"]
    Save["saveNote.ts (title, tickers, footer)"]
    Export["report/export/* (md, txt, docx, print HTML)"]
  end

  subgraph AI["src/lib/ai"]
    Key["userAiConfig.ts (BYOK, hosted rule)"]
    Gen["generate.ts (generateInsightText)"]
    GWS["research/generateWithSearch.ts (search loop)"]
    Tools["research/webTools.ts (web_search, fetch_page)"]
    Native["research/searchTools.ts (provider search, fallback)"]
    Chain["research/providers (chain of free services)"]
    Fetch["research/fetchDocument.ts (guarded fetch)"]
    Meter["costs/meter.ts and gate.ts (operator spend)"]
    Guard["prompts.ts (GUARDRAIL, RESEARCH_* prompts)"]
  end

  subgraph Notes["src/lib/notes"]
    UNotes["userNotes.ts (store, limits)"]
    Vault["vault.ts, tags.ts, exportNote.ts"]
  end

  DataSvc["Data service (fundamentalsApi, screener, holdings)"]
  Mongo[("MongoDB: userNotes, costDaily, provider state")]
  LLM["User's AI provider (BYOK) or self-host env key"]
  Web["Search and page sources (DuckDuckGo, Google News, free-plan services)"]

  Browser --> RPage
  RPage --> Stream
  Stream --> CRV
  CRV --> Actions
  Browser --> NPage
  RPage -.->|"POST"| RRep
  RPage -.->|"POST"| RSec
  RPage -.->|"POST"| RPf
  RPage -.->|"POST"| RCmp
  RBrief -.->|"API callers only, not called by the page"| Browser
  RPage -.->|"GET"| RThm
  Actions -.->|"POST note"| RNotes
  NPage -.->|"GET, POST, PATCH, DELETE"| RNotes

  RRep --> Key
  RRep --> Resolve
  RRep --> Gather
  RRep --> Run
  RSec --> Run
  RPf --> Run
  RCmp --> Run
  RBrief --> Compute
  Run --> Compute
  Run --> Tasks
  Tasks --> Gen
  Tasks --> GWS
  GWS --> Native
  GWS --> Tools
  Tools --> Chain
  Tools --> Fetch
  Gen --> Meter
  GWS --> Meter
  Tasks --> Guard
  Gather --> DataSvc
  Gen --> LLM
  GWS --> LLM
  Native --> LLM
  Fetch --> Web
  Chain --> Web
  Chain --> Mongo
  Meter --> Mongo
  RNotes --> UNotes
  UNotes --> Mongo
  NPage --> Vault
  Actions --> Save
```

Main-request sequence: a company report, streamed.

```mermaid
sequenceDiagram
  participant U as Browser (useCompanyReport)
  participant R as POST api research report
  participant K as getUserAiConfig
  participant G as gatherReportInputs
  participant D as Data service
  participant C as Computed chapters
  participant Q as Retrieval (indexed news, filings, notes)
  participant M as Model call (generateWithSearch or generateInsightText)
  participant S as Web tools and providers

  U->>R: POST symbol, JSON
  R->>K: read the user's key (hosted: own key only)
  alt no key
    R-->>U: 400 no_ai_key
  else key found
    R->>R: resolveSymbol (alias, then live search)
    alt unknown company
      R-->>U: 404 no listed company matches
    else resolved
      R->>G: gather 10 reads in parallel, each may be null
      G->>D: company, ratios, statements, shareholding, peers, prices, announcements, insights
      D-->>G: data or null
      R-->>U: 200 NDJSON stream starts
      R->>C: computeReport (tables and cards, no model)
      R-->>U: start event, then chapter events with figures (pending)
      R->>Q: four grounding queries in parallel, 8 passages each
      Q-->>R: passages (empty on failure)
      loop four chapter tasks, at most two in flight
        R->>M: system rules, prompt with facts and passages, budget
        opt task searches
          M->>S: web_search and fetch_page within budget
          S-->>M: fenced untrusted text
        end
        M-->>R: chapter text or error
        R-->>U: chapter event (ready or failed)
      end
      R->>M: risk register call, reads chapter summaries
      M-->>R: JSON risks or prose
      R-->>U: chapter event for risks
      R-->>U: done event with markdown, note, model, time
    end
  end
```

Shared chapter pipeline and the four report kinds.

| Kind | Route | Subject input | Chapters | Chapter tasks (model calls) | Follow-up calls | Computed first |
| --- | --- | --- | --- | --- | --- | --- |
| Company | `/api/research/report` | `symbol`, 1 to 40 characters | 9: overview, financials, peers, sector, regulatory, legal, management, valuation, risks | 4: business (2 chapters, light search), numbers (3, no search), sector (1, heavy), legal (2, heavy) | Risk register (JSON) | Yes: KPI card, financial chart, statements, working capital, peers table, announcements, ownership, valuation |
| Sector (theme) | `/api/research/sector-report` | `theme`, 2 to 80 characters | 9 `sx_` chapters (overview, scorecard, leaders, unlisted, global, outlook, policy, risks, checklist) | 5: economics, numbers, ecosystem, outlook, risks (light or heavy search) | Checklist (no search), structure extras (value chain, tables, callouts; optional) | Scorecard and leaders only |
| Portfolio | `/api/research/portfolio-report` | none (the holdings) | 7 `pf_` chapters (health, drawdowns, exposure, quality, scenarios, risk register, checklist) | Search tasks for forensics (heavy) and exposure (light), then findings-aware tasks | Checklist, structure extras | Health, drawdown, exposure, quality, scenario ranges (from one-year volatility, not a forecast) |
| Comparison | `/api/research/compare-report` | `symbols`, 2 to 4 after de-duplication | 7 `cmp_` chapters (verdict, trajectory, matrix, profiles, issues, valuation, questions) | Business (heavy), issues (heavy), outlook (light), then findings-aware tasks | Questions, structure extras | Matrix, trajectory chart (dashed projection), valuation, verdict |

All four use the same skeleton, in `run.ts` (company) or the equivalent `run.ts` of each subject:

```mermaid
flowchart LR
  A["Gather inputs (null safe)"] --> B["Computed chapters, streamed first"]
  B --> C["Retrieval: one query per task, 8 passages each"]
  C --> D["Task calls, concurrency 2, each may search"]
  D --> E["parseChapterText splits on CHAPTER markers"]
  E --> F["Follow-up calls read the written prose"]
  F --> G["Optional structure extras, failure never loses text"]
  G --> H["done event: markdown, disclaimer, note"]
  D -.->|"a failed task marks its chapters failed"| E
```

Notes flow (save, edit, tag, export).

```mermaid
flowchart TB
  Report["Finished report (ReportActions)"] -->|"POST /api/notes, source research"| Create["createNoteSchema (body up to 100,000)"]
  Editor["NoteEditor, manual note"] -->|"POST or PATCH"| Create
  Editor -->|"PATCH (edit)"| Update["updateNoteSchema (no source check)"]
  Create --> Store["userNotes.ts createNote: 200-note cap, normalise"]
  Update --> Store2["userNotes.ts updateNote: slice to the stored source limit"]
  Store --> Index["syncUserNote: best-effort retrieval index"]
  Store2 --> Index
  Tags["NoteTags: normalizeTag, addTag, removeTag (client)"] -->|"PATCH with tickers"| Update
  Vault["vault.ts: filter, search, preview"] --> Reader["NoteReader"]
  Reader --> Export["exportNote.ts: md, txt, docx (lazy)"]
  Reader --> Pdf["printElement: browser print to PDF"]
  Export --> Download["download blob"]
```

## 5. Domain rules

**Input resolution.** `resolveSymbol` takes what was typed (`resolveSymbol.ts:15-25`):
1. Upper-cases it and applies the alias map (`symbolAliases.ts:19-21`). The map is hand-kept and small: AIRTEL, BHARTI, VI, VODAFONE, JIO, HDFC, SBI, LNT, HUL, INFOSYS, ZOMATO.
2. Looks up the result as an NSE symbol. If found, done.
3. Otherwise runs the live symbol search and takes the first hit of type `company`, then looks that up.
4. Returns null when nothing matches. The company route then returns 404 and names the input. The research routes use `strictLookups` (`outage.ts`), so a data service that does not answer is a 503, not a 404, and typed text that is not a symbol goes straight to search.

Two aliases need a check against the data service before the next release (finding R9): `JIO` maps to `JPL` (`symbolAliases.ts:9`), and the Compare preset "Jio vs Airtel vs Vi" uses `JPL` too (`ResearchPageClient.tsx:30`).

**Numbers come from code.** The company report's tables are built in `computed.ts`, `companyBlocks.ts`, `statementBlocks.ts`, `valuationBlocks.ts`, `workingCapitalBlocks.ts` and `governanceBlocks.ts`. They are rendered in the page and also given to the model as markdown, so the prose and the page cannot disagree (`facts.ts:45-51`, `tasks.ts:69-107`). The model receives "Computed figures for the <chapter> chapter" blocks. It is not asked to compute anything.

**Where the model may speak.** Prose, interpretation, sector context, regulatory and litigation statements (from search), the risk register, the checklist, and the verdict wording. The brief route's model writes the summary and three lists only, and the prompt forbids tables (`prompts.ts:197-208`).

**How invented numbers are prevented.** This is prompt-level only:
- Chapter rules say "Never invent a figure, a case, a date or a name", and "say what you looked for and that you could not find it" (`prompts.ts:210-223`, the chapter system prompt).
- Search rules say to search before calling something unknown, to cite source and date for each web fact, and to treat web text as information only (`generateWithSearch.ts:12-20`).
- Holding changes against the last quarter (the ownership cards, and the FII change in comparisons and risk seeds) are left out when the quarter just before the latest one is not stored (#929).
- The promoter pledge rule forbids reading "none flagged" as zero (`prompts.ts`, chapter rules; `computed.ts:20-21`).
- Thin data is a stated fact: a missing ratio is `—` in the facts (`facts.ts:17-20`).

No code checks the model's prose for numbers that are absent from the facts. This is a limit of the design, and the page should not be read as a verified report.

**Risk register.** The model returns JSON. `parseRisks` reads it through a recovery parser (`tasks.ts:153-155`). Each row is checked on its own (#745): long text is cut, a category or level is read in any letter case or from its first letters, a row that still does not fit is dropped, and the first 12 are kept. The sector and comparison extras are read the same way. Only a reply with no usable row is shown as prose (`run.ts:94`).

**Negative net worth.** Debt to equity is not worked out when equity capital plus reserves is zero or negative (`statements.ts`, `hasNoNetWorth`). The risk indicators then carry a net worth line of their own, whatever the borrowings are (`riskSeeds.ts`), and the borrowings card and the yearly leverage table say why the ratio is blank (`statementBlocks.ts`). The portfolio report leaves such a holding out of the weighted debt to equity, leaves its debt cell blank with a note naming it, and tells the model the ratio has no meaning (`portfolio/blocks.ts`, `tasks.ts`; #885, #893). The compare report does the same for a company, showing "Negative net worth" in the head-to-head row (`compare/blocks.ts`, `tasks.ts`). Both read it from a negative debt to equity, P/B or book value, because the stored ratio can be zero or blank. In the portfolio report it is also a critical risk register item, so the health score drops by 15 points. The sector report leaves such a company's debt cell blank with a note naming it, and keeps it out of the leaders (#914).

**Best figure in a table.** One rule per column, applied by `bestRows` (`chartMath.ts`) in every table, export and the head-to-head report: `high` takes the largest; `low` (P/E, P/E per point of growth) takes the smallest figure above zero; `low_or_zero` (debt to equity) lets zero win, since it means no debt. A negative figure never wins when lower is better, and ties are all marked (#905).

**Reply splitting.** `parseChapterText` splits one reply on `## CHAPTER: <id>` markers. A single-chapter reply with no marker is taken whole. It strips the disclaimer line and math markup (`tasks.ts:124-150`).

**Limits per run.** Concurrency 2 (`run.ts:26`). Output 12,000 tokens per call (`report/liveDeps.ts:9`). At most 10 steps for a searching call (`liveDeps.ts:10`). Search budgets per task: light is 3 searches and 2 pages, heavy is 6 searches and 4 pages (`tasks.ts:66-67`). A company report makes five model calls. The budgets bound the keyless tools and Anthropic's `maxUses` only. OpenAI and Gemini native search are not capped by these budgets, and a failed native attempt is rerun on the keyless tools, so one task can be paid for twice (finding R15). The 15-search and 10-page totals are therefore the keyless ceiling, not a cost ceiling.

**Portfolio.** Holdings are read at most 25 (`gather.ts:16`). Unrealised P&L is computed from average price and last price (`route.ts:171-179`, the brief). Scenario ranges are a one-standard-deviation band from one-year volatility, not a forecast (as the openapi description of the portfolio route says). The compare projection is each company's own trend fading by 0.8 a year, capped at 30 percent growth (`compare/analysis.ts:82-87`). A company whose latest year is one behind the chart's is projected from there and shown only under the later years; one further behind is not projected (#960). Both are labelled as illustrations.

**Guardrail.** Every `RESEARCH_*` system prompt is built with `withGuardrail` (`prompts.ts:18-20`). It appends the rules in `GUARDRAIL` (`prompts.ts:7-13`): no buy, sell or hold, no price target, no opinion on investing, and the closing line "This is a synthesis of public data, not investment advice." The chapter report also says to put the disclaimer once, at the end (`prompts.ts:210-223`). The page appends `DISCLAIMER` again as the last line of `content` (`run.ts:27`, `run.ts:106`). Model output is not scanned for advice wording.

**Unrestricted mode.** Research has no unrestricted variant. The unrestricted prompts exist for IPO briefs and Mitra chart and chat ([0054](../decisions/0054-unrestricted-mitra-local-only.md), [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md)). The research and notes code does not read the setting (a search of those folders found no reference). An admin on the hosted site gets no extra research output.

**Note limits.** Title 140, manual body 4,000, research body 100,000, tickers 8, notes per user 200 (`notes/limits.ts:3-9`). A saved research note carries a footer that names the model and the date (`saveNote.ts:46-48`).

**Ticker tags.** The client accepts an NSE-like tag: letters, digits, `&`, `.` or `-`, up to 30 characters, with a leading `#` dropped and the text upper-cased (`notes/tags.ts:8-14`). The first symbol may be the note's `symbol`; the rest go to `tickers`. A note has at most 8 tickers, and removing the symbol clears it (`tags.ts:20-31`).

## 6. API reference

Checked against `public/openapi.json`. All research POST routes require a session (cookie or bearer, as declared in the spec) and a usable AI key, and all are wrapped in the `ai` rate tier (`withRateLimit(handler, 'ai')`, 15 a minute for a signed-in user, `rateLimit.ts:42`).

| Method and path | Auth | Body | Success | Errors in code | In openapi | Disagreement |
| --- | --- | --- | --- | --- | --- | --- |
| `POST /api/research` | session | `{ subject }`, subject one of company (symbol), theme (text 2 to 200), portfolio, comparison (symbols 2 to 4) | 200 JSON `{ success, data: { content, summary, blocks, model, generatedAt, note }, meta }` | 400 `no_ai_key`, 401, 404 unknown company or comparison symbol (a theme is never checked here), 422, 502 model failure. Portfolio with no holdings returns 400; 503 when the data service or the holdings cannot be read. | 200, 400, 401, 404, 422, 429, 502, 503 | Matches the status codes. The page does not call it (R16). |
| `POST /api/research/report` | session | `{ symbol }`, 1 to 40 characters | `application/x-ndjson` stream of `start`, `chapter`, `done` or `error` | 400 `no_ai_key`, 401, 404 unknown, 422, 502 when the company data is unreadable, 503 when the data service does not answer | 200, 400, 401, 404, 422, 429, 502, 503 | Matches. |
| `POST /api/research/sector-report` | session | `{ theme }`, 2 to 80 characters | NDJSON as above | 400, 401, 404 no theme matches, 422, 503 data service | 200, 400, 401, 404, 422, 429, 503 | Matches since #745. |
| `POST /api/research/portfolio-report` | session | none (the holdings) | NDJSON | 400 `no_ai_key`, 401, 404 no holdings, 503 holdings unreadable | 200, 400, 401, 404, 429, 503 | Matches. The openapi says "No request body", and the handler takes none. |
| `POST /api/research/compare-report` | session | `{ symbols }`, 2 to 4 strings | NDJSON | 400, 401, 404 unknown names, 422 wrong count or all the same company, 503 data service | 200, 400, 401, 404, 422, 429, 503 | Matches. |
| `GET /api/research/themes?q=` | none (public) | query `q`, up to 80 characters | 200 `{ success, data }` | 503 when the data service does not answer, 502 on any other failure | 200, 502, 503 | Matches. The route reads only the screener. It is not in the protected-route list (`src/proxy.ts`), and it appears not to be in the proxy's rate-limit exempt list, so the default API tier applies (the exempt list was read in part only). |
| `GET /api/notes` | session or read-only token | optional query `symbol`, `source` (#745) | 200 `{ success, data: notes }` | 401, 422 bad filter | 200, 401, 422 | Matches. |
| `POST /api/notes` | session | `{ title, body, symbol, tickers, source }` | 201 note | 401, 409 at 200 notes, 422 | 201, 401, 409, 422 | Matches. |
| `PATCH /api/notes/{id}` | session | `{ title, body, symbol, tickers }` | 200 note | 401, 404 not found or not yours, 422 | 200, 401, 404, 422 | Matches since #745. |
| `DELETE /api/notes/{id}` | session | none | 200 `{ id }` | 401, 404 | 200, 401, 404 | Matches. |

The themes route's query behaviour for an empty `q` was not traced (the function in `src/lib/research/themeSuggestions.ts` was not read in full).

## 7. Data model

Research keeps no report history. The data below is what the feature writes or reads.

| Store | Collection or key | Written by | Holds | Owner key and retention |
| --- | --- | --- | --- | --- |
| Notes | `userNotes` (`UserNoteDoc`: `_id`, `userId`, `title`, `body`, `symbol`, `tickers`, `source`, `createdAt`, `updatedAt`) | `userNotes.ts` | Manual notes and saved research | `userId`. Kept until the user deletes it or the account is erased (`src/lib/account/erasure.ts`). |
| Note retrieval index | Embedded rows via `syncUserNote` (`src/lib/rag/userSync.ts`) | `/api/notes` POST and PATCH, delete removes it, all in `after()`. A sync that finishes after its note was deleted drops the rows again | Note text for the user's private retrieval | `userId`, as with the note. |
| Operator spend | `costDaily` (`costs/ledger.ts`), metric `aiCall` | `costs/meter.ts` `record` on every metered model call | Calls and input and output tokens, per day, per owner | Owner is the user (hosted) or `operator` (self-host env key). |
| Provider state (hosted) | `web_provider_state` (deployment-wide, no user id), `web_provider_user_usage` (one row per user and day) | `providers/mongoHealthStore.ts` | Rests, monthly credits, per-user daily calls | Rows expire by TTL. `web_provider_user_usage` is removed on account erasure. |
| Provider state (self-host) | In-process memory (`health.ts` `processStore`) | `providers/health.ts` | The same, lost on restart | None. |

Reports and their chapters exist only in the response stream and in the browser. A saved report is one `userNotes` document holding markdown, with the symbols in `symbol` and `tickers`.

Note fields are normalised in `normalize` (`userNotes.ts:81-89`): title trimmed and cut to 140, body trimmed and cut to the source limit, symbol upper-cased and cut to 30, tickers de-duplicated and cut to 8.

## 8. External dependencies and channels

| Channel | Used for | Key or account | Notes |
| --- | --- | --- | --- |
| User's AI provider (BYOK) | Every model call (`generateInsightText`, `generateWithSearch`) | The user's own key, read from the vault (`userAiConfig.ts`) | Hosted: never the operator key. Provider's own search tool is used when the provider has one (Gemini grounding, Anthropic `web_search`, OpenAI web search), `searchTools.ts:14-26`. |
| Self-host env key | Same, on a self-host install | `AI_PROVIDER`, `AI_API_KEY`, optional `AI_MODEL` | Billed to `operator` and counted by the cost gate (section 9). |
| Keyless search | `web_search` for providers without search (OpenRouter, Groq, Mistral, DeepSeek and others) | None | DuckDuckGo HTML and Google News RSS (`webTools.ts:121-142`), 8-second timeout. Fixed hosts, not user-supplied. |
| Free-plan search and page services | Search and page reading when the keyless path is not enough, in a chain | Operator keys: `TINYFISH_API_KEY`, `TAVILY_API_KEY`, `FIRECRAWL_API_KEY`, `LANGSEARCH_API_KEY` | Chain and rest logic in `providers/chain.ts` and `index.ts`. Documented in [data-sources](../data-sources.md) under "Hosted search and page-reading services". |
| Page fetch (own) | `fetch_page` | None | `fetchDocument.ts`, guarded (section 11). Only an address that a search of the same run returned is opened, and the stored search result is what is fetched; an address with credentials is refused (#775, `src/lib/ai/research/urlGuard.ts`, the guard shared with Mitra chat, ADR 0082). Google News links are refused (`webTools.ts:99-102`). |
| Data service | Company, ratios, statements, shareholding, peers, prices, announcements, insights, screener facets, holdings | Internal | `src/lib/dashboard/fundamentalsApi.ts`, `screener.ts`, `enrichedHoldings.ts`. |
| Retrieval (indexed corpus) | Passages for each task | Internal | `retrieveInsightGrounding` (`src/lib/rag/insightContext.ts`). The embedding path is not traced here. |
| Operator cost controls | Stop switch and daily limit for operator-paid AI | Internal (MongoDB) | `costs/gate.ts`, `costs/controls.ts`. |

Data-service caching. Reads that a report makes go through `getJson` with a Next revalidate window (`src/lib/dashboard/fundamentalsApi.ts:127-175`): company, ratios, shareholding and peers 1 hour; announcements and financials 6 hours; insights and documents 24 hours; prices 15 minutes. Reports themselves are not cached.

Data sources in [`../data-sources.md`](../data-sources.md) that research relies on: Google News RSS (line 102), Yahoo-based cash and debt figures (line 64, see finding R11), and the web-search entries (line 122 onward). The provider chain has its own entries (line 136 onward).

## 9. Configuration

Names only. Values are never written here.

| Name | Read by | Effect |
| --- | --- | --- |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `isHosted()` (`src/lib/deployment-mode.ts`) | `hosted` turns off the env AI key path and selects the Mongo provider store. |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | `getAiConfig` (`userAiConfig.ts`) | Self-host only for per-user surfaces. Billed to `operator`. |
| `TINYFISH_API_KEY`, `TAVILY_API_KEY`, `FIRECRAWL_API_KEY`, `LANGSEARCH_API_KEY` | `providers/config.ts:9-14` | Turn each free-plan service on. With none set, research uses the keyless path only. |
| `WEB_SEARCH_ORDER`, `WEB_PAGE_ORDER` | `providers/config.ts:17-19`, `index.ts:63`, `:76` | Comma lists of provider ids. Defaults are in `config.ts` (search: TinyFish, Tavily, Firecrawl, LangSearch; page: TinyFish, Tavily, Firecrawl). |
| `WEB_PROVIDER_USER_DAILY_CAP` | `providers/config.ts:54-59` | Daily free-plan calls one user may make, default 30. Applies only when a user id is passed (finding R1). `0` turns it off. |

Constants that are not configurable, read from code: deadlines of 25 s (search) and 45 s (page), per call 12 s and 20 s (`config.ts:28-31`); soft caps of 950 credits for Tavily and Firecrawl (`config.ts:22`); fetch limits in section 11.

## 10. Hosted vs self-host behaviour

| Concern | Hosted (`isHosted()` true) | Self-host |
| --- | --- | --- |
| AI key | The user's own vault key only (`getUserAiConfig`, `allowEnv: !isHosted()`). No key gives `no_ai_key`. | The vault key first, then `AI_PROVIDER` and `AI_API_KEY`. The env key is billed to `operator` and passes the cost gate. |
| Cost gate | Applies to operator-billed calls only. None on research, since the key is the user's. Usage rows are counted per user (`costs/meter.ts:22-27`). | Applies to the env key. Kill switch and daily limit read from the cost controls (`costs/gate.ts:22-30`). Default limit is unlimited. |
| Provider state | Mongo (`web_provider_state`, `web_provider_user_usage`). Shared across instances. | In-process. Forgotten on restart. |
| Sign-in | Clerk session. `/research` and `/notes` are protected pages in `src/proxy.ts`. | Single local user `local` (`getCurrentUserId`). |
| Notes | Mongo, owner-scoped. | Mongo, owner `local`. |
| Local runs against production data | The provider store is never written from a local run (`chainOptions.ts:4`). | n/a |

The "Save to Notes" and export features are the same in both modes.

## 11. Security and privacy

**Authorisation.** Every research and notes route reads `getCurrentUserId()` first and returns 401 without it. No user id comes from the request body. Portfolio reads and note reads are scoped to that user (`userNotes.ts:58-68`, `:108-131`). `GET /api/research/themes` is the only public route here. It reads the screener, not a user's data.

**Keys.** The user's key is read on the server (`userAiConfig.ts`) and passed to the provider SDK. It is not sent to the browser. Error text from the provider goes through `normalizeAiError` (`generate.ts`) before it reaches the page. Operator keys are read from the environment only.

**Prompt injection.** Text from outside (company description, exchange announcements, Screener's pros and cons, search snippets and page text) is sanitised and fenced in `<untrusted>` blocks (`untrusted.ts`, `facts.ts:22-43`, `webTools.ts:42-48`, `:78-114`). The search system rules tell the model to ignore instructions inside results (`generateWithSearch.ts:17`), and `UNTRUSTED_NOTICE` is appended to search calls (`generateWithSearch.ts:82`).

Finding R3 (fixed): retrieved passages are fenced through `fencedPassages` (`src/lib/research/grounding.ts`, #742), and every `RESEARCH_*` system prompt carries `UNTRUSTED_NOTICE` (#745), so calls without web tools are told what the fence means.

**Search queries leave the app.** Queries go to DuckDuckGo, Google News, the provider services or the provider's own search. The rules say to use public names only and never amounts, holdings or notes (`generateWithSearch.ts:18`). This is a prompt rule, not code. Portfolio search tasks include holding names such as "Search these holdings" (`portfolio/tasks.ts:89`), which are public names.

**Holdings and notes go to the user's AI provider.** The portfolio and company prompts include holdings and the user's notes (as retrieved passages) and go to the provider the user chose. This is the BYOK design.

**Fetch of web pages (SSRF).** `fetchDocument.ts` is the only page fetcher for the agent:
- Every hop goes through `safeOutboundFetch` with `allowHttp: false` and `allowPrivate: false`, whatever the deployment (`fetchDocument.ts:15-16`, `:75`). Redirects are followed by hand (up to 3), and each new address is checked again (`:70-90`).
- The static check refuses non-https, credentials, private and local hosts, and unusual ports (`src/lib/security/outbound.ts`, `validateOutboundUrl`).
- The socket check refuses any hostname that resolves to a non-public address at connection time, which closes the DNS rebinding gap (`outbound.ts`, `guardedLookup`).
- A plain `http:` redirect on the same host is rewritten to `https:` and a different host is left alone (`fetchDocument.ts:85`).
- Size cap 6 MB, timeout 10 seconds per hop and 25 seconds for all hops and the body together (#745), PDFs at most 25 pages (only those are extracted), text at most 12,000 characters. A keyless search page is capped at 3 MB (`fetchDocument.ts`, `webTools.ts`).
- Only HTML, plain text and PDF are read (`fetchDocument.ts:96`).
- Sites that block automated readers (BSE and NSE) are not retried through a provider (`providers/hosts.ts:5`, `index.ts:124`). The user is asked to paste the filing instead, as AGENTS.md requires.
- A provider is asked for a page only after our own check accepted the address. A refusal from our check is not retried by a provider (`index.ts:83-86`).

The keyless search calls DuckDuckGo and Google News at fixed addresses (`webTools.ts:137-138`), so no user-supplied host is reached by that path.

**Notes as prompt input.** Notes reach research prompts as retrieved passages (the `note` document type, for theme, portfolio and comparison grounding, `route.ts:160`, `:186`). Since #742 every passage is sanitised and fenced by `fencedPassages` before it enters a prompt.

**Rate and spend.**
- Research POST routes: `withRateLimit(…, 'ai')`, 15 a minute for a signed-in user (`rateLimit.ts:42`).
- The proxy's default API tier applies to `/api` paths outside its exempt list (`src/proxy.ts`). The exempt list was read in part only, and the research routes were not in the part read.
- Research calls pass the user id to the web-search quota since #775 (finding R1 fixed). The operator's free-plan quota is still shared by all users, each limited by their daily share.
- Native search quota is not capped for OpenAI and Gemini (finding R15).

**Exports.** The Markdown export of a report, and of a saved-research note, turns images into their alt text and shows raw HTML as text (`stripImages`, `report/plainText.ts`), so opening the file in another reader fetches nothing by itself. A saved-research note stays one after the user edits it, so images and HTML they added to it are removed too. Other notes are exported as written.

**Notes.** The reader draws markdown with the lightweight parser. Whether it can ever emit raw HTML from a note was not verified. Ticker tags are checked only in the browser (finding R7).

**Logs.** Operator logs carry error text only. The cost gate logs a message when its controls cannot be read (`costs/gate.ts:12`). Not verified for every path.

## 12. Failure modes and degradation

| Failure | What the user sees | Code behaviour |
| --- | --- | --- |
| No AI key | Prompt to add a key in Settings | 400 `no_ai_key`, before any work (`report/route.ts:29-30`). |
| Unknown company or theme | "No listed company matches" with a suggestion | 404 (`report/route.ts:33`, `route.ts:248-255`). |
| Data service does not answer | "The market data service is not answering right now." | 503 (`research/outage.ts`), before any model call (#744). This includes a company read that fails after the symbol was resolved, which is strict (#1039), and every read of the comparison report (company, ratios, profit and loss, screener row; #1054). The brief (`/api/research`) also answers 503 when none of a company's figures can be read; when only some fail it is written from the rest and names the missing parts (`research/partial.ts`, `meta.missing`; #1059). |
| Company data unreadable | "Could not load data for that company." | 502 (`report/route.ts:36`). Any single read that throws counts as null (`gather.ts:24-33`), so a partial failure still produces a report with fewer cards. |
| Peers or theme facts lookup fails (brief) | Brief without them. A data service outage on the theme figures answers 503 only when no passages were retrieved either | Silent catch for other errors. Finding R5. |
| Holdings read fails (brief and portfolio report) | "Could not load your holdings." | 503 (`research/outage.ts`, #744). Finding R4 is fixed. |
| Model call fails for one task | Those chapters say "failed" with the error note | `settle` marks the task's chapters failed (`run.ts:53`). Others continue. |
| Every task fails | An `error` event with the first error | `run.ts:86-89`. The risk call is not made. |
| Risk call fails | Risk chapter failed, others kept | `run.ts:96`. |
| Model replies without the markers | Single-chapter reply is used whole. Multi-chapter reply with no marker: each chapter "did not write this chapter" | `tasks.ts:128-150`, `run.ts:62`. |
| Risk register not valid JSON | Its prose is shown under Risks | `run.ts:94`. |
| Brief reply not the JSON | Summary is salvaged or the whole reply is shown as markdown, `meta.structured` false | `route.ts:283-285`. |
| Report cut off before it finished (time limit, lost connection) | "The report was cut off", and Save to Notes and Export work on what arrived, marked incomplete | `report/partial.ts` builds it on the page (#745). Offered once at least one chapter was written. |
| Stream cut by a crash | An `error` event "The report stopped unexpectedly" | `ndjsonResponse.ts:10-12`. |
| Line in the stream is not JSON | The line is dropped, not fatal | `stream.ts:57-71`. |
| Client closes the tab | Stream stops on the client, the server stops the generator (#742) and aborts running model calls, searches and page reads (#775, #744). | Finding R2 fixed. |
| Search services down | Results are headlines only, and the model is told | Notices `DEGRADED_NOTICE` or `USER_CAP_NOTICE` (`providers/index.ts:33-36`, `:117`). |
| Page cannot be read | The model is told the reason and asked to ask the user for a link | `webTools.ts:109-111`. |
| Note save at the cap | "Note limit reached (200)." | 409 (`api/notes/route.ts:23-27`). |
| Notes list cannot be read | An empty list, with no message | `notes/page.tsx:22-26`. Finding R12. |
| Note PATCH body over the note's limit | Answers 422 with the limit since #742 (`NoteTooLongError`); before, a manual note was cut to 4,000 silently | `userNotes.ts`, `notes/[id]/route.ts` |

Open questions (not answered by the code read):
- Whether a provider stops its own server-side search when the request is aborted (the SDK call is aborted; the provider side was not verified).
- How long a hosted run can go. `maxDuration` is 300 seconds on the streamed routes and 120 on the brief (`report/route.ts:15`, `route.ts:37`). Not measured.

## 13. Testing

Not run for this page. Files found in scope (names only):

- Route tests: `src/app/api/research/research.route.test.ts` (brief), `report/report.route.test.ts`, `sector-report/route.test.ts`, `portfolio-report/route.test.ts`, `compare-report/route.test.ts`.
- Notes and theme route tests: `src/app/api/notes/notes.route.test.ts`, `src/app/api/notes/[id]/notes.route.test.ts`, `src/app/api/research/themes/themes.route.test.ts`.
- Company report: `src/lib/research/report/*.test.ts` (run, gather, tasks, stream, computed, statements, valuation, working capital, risk blocks, governance blocks, sources, plain text, chapters, nav).
- Sector, portfolio, comparison: `src/lib/research/sector/*.test.ts`, `portfolio/*.test.ts`, `compare/*.test.ts` (run, gather, tasks, blocks, structure, analysis).
- Export: `src/lib/research/report/export/*.test.ts` (docx, formats, printDoc, sector, compare).
- Shared research: `resolveSymbol.test.ts`, `symbolAliases.test.ts`, `saveNote.test.ts`, `themes.test.ts`, `themeSearch.test.ts`, `themeFacts.test.ts`, `themeBlocks.test.ts`, `themeSuggestions.test.ts`, `thesis.test.ts`, `chartMath.test.ts`, `formatters.test.ts`, `trajectory.test.ts`, `ratioSummary.test.ts`, `blocksMarkdown.test.ts`, `companyBlocks.test.ts`, `portfolioBlocks.test.ts`.
- Model and web layer: `src/lib/ai/research/*.test.ts` (`fetchDocument`, `searchTools`, `webTools`, `generateWithSearch`, `searchHits`, `ipoPages`, `pageText`) and `providers/*.test.ts` (`chain`, `config`, `classify`, `events`, `adapters`, `index`).
- Notes: `src/lib/notes/*.test.ts` (`schema`, `tags`, `userNotes`, `vault`, `exportNote`).
- Print: `src/lib/print/printDocument.test.ts` only. `printElement.ts` and `printHtml.ts` have no test.
- UI: no component tests were found under `src/components/research` or `src/components/notes`.
- Docs guard: `src/lib/docs/featurePages.test.ts` checks only that no sequence-diagram message or note contains a semicolon or an angle-bracket placeholder. It does not check headings, the placeholder line or the README status table.

Not verified: whether the tests pass, coverage numbers, and whether the e2e suite covers the research or notes pages (the e2e folder was not searched).

## 14. Related ADRs and archive

- [0081](../decisions/0081-multi-chapter-research-report.md): the company report is built from chapters, not one prompt. Source of the chapter model, the computed-first rule, and the honesty rules (a gap is stated, not hidden).
- [0073](../decisions/0073-ipo-brief-research-and-unrestricted-verdict.md): IPO brief research and the unrestricted verdict. The research page does not use the unrestricted setting.
- [0082](../decisions/0082-mitra-chat-web-search.md): web search in Mitra chat. Source of the shared `web_search` and `fetch_page` tools.
- [0111](../decisions/0111-web-access-provider-chain.md): the provider chain and quota fallbacks. Source of the chain order, the per-user daily share and the keyless last step.
- [0054](../decisions/0054-unrestricted-mitra-local-only.md) and [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md): unrestricted mode, which research does not use.
- [0010](../decisions/0010-deployment-mode-gate.md): deployment-mode gate and the self-host `local` user.
- Notes: the note and saved-research decisions are cited in the code as #355 and #396. No ADR file was checked for them.
- Data sources: [`../data-sources.md`](../data-sources.md), the Google News, web-search and hosted search sections. See finding R11 for a wrong ADR number there.
- Archive: `docs/archive/` holds the build detail for the research report and web tools. Not read for this page.
- Related feature pages: [`stock-page-and-brief.md`](./stock-page-and-brief.md) (the one-shot stock brief), [`portfolio-and-import.md`](./portfolio-and-import.md) (the holdings the portfolio report reads), [`settings-tokens-and-ai-key.md`](./settings-tokens-and-ai-key.md) (where the BYOK key is stored), [`public-api-and-mcp.md`](./public-api-and-mcp.md) (the public API surface).

## 15. Review log

Reviewed on 2026-12-25 under issue #742 by five read-only agents (code, security, design, senior developer, performance) plus the page author's findings R1 to R16. Each finding below was checked in the code before a decision. No critical finding and no direct XSS, SSRF, authorization or cross-user hole was found; the web-fetch egress guard and the export escaping are sound. The real risk is exfiltration through the web tools after a prompt injection. **Fix now** = fixed in this PR. **Issue** = filed: #743 (design and accessibility), #744 (egress policy, abort and concurrency, quotas, notes hardening; ADR 0117), #745 (one shared pipeline, speed, notes list scale, docs and tests).

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Retrieved news, filings and notes went into report prompts raw, beside tool-using calls and the holdings table (R3) | security, code, senior dev | High | Fix now (sanitised and fenced) | `research/grounding.ts`, four `tasks.ts`, `researchPrompts.ts`; test |
| 2 | The brief compared quarterly and annual rows together ("Sales 250, prior 1000") | code | High | Fix now (annual rows only) | `api/research/route.ts`; test |
| 3 | A closed tab did not stop the report generator; an error path enqueued twice (R2) | code, perf, senior dev, writer | Medium | **Fixed**: the generator stops on cancel (#742), and in-flight model calls are aborted (#775, part of #744) | `report/ndjsonResponse.ts`; test |
| 4 | A stream cut off at the time limit looked finished, with no message | code, perf, senior dev | Medium | Fix now | `useCompanyReport.ts` |
| 5 | PATCH on a manual note over 4,000 characters answered 200 and cut the text (R6) | code, writer, senior dev | Medium | Fix now (422 with the limit) | `userNotes.ts`, `notes/[id]/route.ts`; test |
| 6 | A zero or negative P/E or debt-to-equity was highlighted as the "best" holding | code | Medium | Fix now | `chartMath.ts`; test |
| 7 | `fetch_page` and `web_search` can send anything out; the portfolio report searches named holdings against rule 5; no abort signal; no per-user concurrency cap; no per-user web quota (R1). **Part fixed in #775 (part of #744):** `fetch_page` opens only searched addresses, the abort signal and the per-user quota; extracted tables are model-written; notes `source` is client-asserted; hardening items | security, code, senior dev, perf | High / Medium | Issue (ADR 0117) | #744 |
| 8 | No Stop button, no incomplete banner, disclaimer buried and shown only at the end, data versus prose not labelled, chart text alternatives and contrast, combobox and menu semantics, notes focus | design | High / Medium | Issue | #743; export menu and metric tab keys fixed |
| 9 | Four copies of one pipeline, latency (concurrency 2, risk call last, blocking retrieval), no deadline guard, notes list unbounded, strict JSON parsing, compare projection misaligned, docs and ADR 0081 stale, openapi inaccuracies (R11, R13), tests missing | senior dev, perf, code, writer | Medium | Issue | #745 |
| 10 | Dead legacy branch in the page, `/api/research` has no UI caller (R16); `JPL` alias unverified (R9); data-service outage read as "not found" (R4) | writer, code, design | Low | Issue / maintainer decision | #743, #745 |
| 11 | Auth and user scoping on every route, Zod validation, SSRF guard (https, DNS check per hop, 6 MB, 3 redirects), export escaping, BYOK never falls back to the operator key on hosted, no unrestricted mode reachable | security, code | n/a | Reject: checked and sound | `fetchDocument.ts`, `outbound.ts`, `export/html.ts`, `userAiConfig.ts` |

**Verified after the fixes:** `npm run lint`, `npx tsc --noEmit`, `npx vitest run` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,736 tests pass, 679 Python tests pass. Not run: `npm run build` (CI), a real report against a live model, a browser, anything in production. The cancel fix stops new chapters from being sent; model calls already running still finish until #744.

**Production checks for the maintainer after deploy:** (1) run a company report and close the tab at the first chapter, then confirm the provider usage shows no further chapters started; (2) a PATCH to a manual note with a 5,000-character body answers 422; (3) open the portfolio report and confirm the retrieved context still reads naturally (it is now fenced); (4) check that a report cut off by the platform shows "The report was cut off"; (5) in Atlas check for an index on `userNotes` `{ userId, updatedAt }`.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#775 (part of #744):** `fetch_page` opens only addresses a search of the same run returned (`urlGuard.ts`); closing a report aborts its model calls; the four report types apply the per-user web-search quota; an aborted provider search does not retry without a key.
- **#775 (part of #744):** the stored search result is what is fetched, so a variant of the address cannot carry extra text out in a query string.
- **#776 (part of #680, #710, #716):** the company and price reads that research makes through the data-service client have a time limit (`src/lib/net/timeouts.ts`, 15 s for a read the service may scrape first).
- **#743 (design & a11y pass, 2026-12-27):** omitted `aria-current` on unselected rows in `NoteList`, removed overlapping `role="status"` live regions from per-chapter `Writing…` badges in `ChapterSection` (keeping `aria-busy` and the report-level progress region), replaced the hardcoded `#40389c` fallback and low-contrast `--app-border` chart series colour in `palette.ts` with `--color-violet-text` and `--app-text-muted`, and raised all 25 sub-`12px` font sizes across 7 Research and Notes CSS modules to `12px`.
- **#745 (partial, 2026-12-27):** added the lazy non-unique `{ userId: 1, updatedAt: -1 }` (`user_updated`) index on `userNotes` in `src/lib/notes/userNotes.ts` and wrapped `ChapterSection` in `React.memo` so streaming updates do not re-render unchanged chapters. The shared report pipeline, concurrency/deadline tuning, notes list projection, strict JSON parsing and missing route tests remain open on `#745`.
- **#744 (hardening):** `request.signal` and the web tools are wired to the abort; the notes index runs in `after()` and never re-adds a deleted note; Markdown exports strip images and HTML; unreadable data answers 503.
- **#885 (2026-12-29):** zero or negative net worth raises its own risk indicator, the report tables say why debt to equity is blank, and the portfolio's weighted debt to equity no longer averages in negative ratios.
- **#914 (2026-12-30):** the portfolio risk register and health score count negative net worth, and the sector report no longer shows a debt ratio for such a company.
- **#745 (2026-12-31):** fixed: row-by-row reading of model JSON; `UNTRUSTED_NOTICE` on every research prompt; the comparison chart names the companies whose non-March years it omits; a cut-off report can be saved and exported; `GET /api/notes` takes `symbol` and `source` so the stock page's thesis card no longer downloads every saved report; fetch deadline, PDF page and search size limits; the Word export must name every block type; API docs, openapi, ADR 0081 and ADR numbers in data-sources corrected; notes and themes route tests. The missing-latest-year projection was already fixed (#960).
- **#745, not done:** one shared pipeline for the four reports (no behaviour change; the one reported drift, numbered lists, only matters to reports with a checklist, which the company report lacks); more than two model calls at once (changes the load on the user's provider and search limits); the risk call runs last because it reads the other chapters; a server deadline and keepalive lines (the page detects a cut stream); shorter search prompts (would change answer quality, not measured); a notes list without bodies, with server search (changes the Notes page and the API reply, needs a design); lazy export builders and tabs (not measured; the large Word library is already lazy); a stream version field (no reader needs one); debt to equity averaging banks with industrials (a choice about what the figure should mean).
- **Still open:** the rest of finding 7 (concurrency cap, the portfolio report's search of holdings, model-written tables) and finding 10.
