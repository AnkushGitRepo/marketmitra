# Public API and MCP

## 1. Summary and status table

MarketMitra exposes its data to other programs in two ways. Both are described here.

- **The MCP server at `/api/mcp`.** A stateless Streamable HTTP endpoint with ten read-only tools over public Indian-market reference data (symbols, quotes, fundamentals, price history, news, IPOs, indices, a screener, and IPO arithmetic). It needs no key and is rate limited by IP or by signed-in user. It is the endpoint the API reference recommends for agents (`public/openapi.json` info description; `docs/api-surface.md` MCP section).
- **The REST API under `/api/*`.** 149 route files, each documented as a path in `public/openapi.json` (207 operations in total). Most are session-scoped (the browser's Clerk cookie in hosted mode, the single `local` user in self-host). Some are public, some are cron routes with a bearer secret, and hosted mode also accepts a personal access token (PAT, ADR 0053) on the data routes. `src/proxy.ts` gates every `/api` request before the route runs.

The API reference page at `/api-docs` (signed-in on hosted) renders the MCP hub, a REST explorer built from `public/openapi.json`, and a schema tab. It is the only UI for this surface.

Read this page with one rule in mind: the code is the source of truth. Where `public/openapi.json` or `docs/api-surface.md` disagree with the code, section 15 records the disagreement. Nothing here was changed to match the docs.

| Item | Value |
| --- | --- |
| Owner area | MCP: `src/app/api/mcp/route.ts` (handler), `src/lib/mcp/server.ts` (registers tools, `MCP_SERVER_INFO`), `src/lib/mcp/tools.ts` (ten tool definitions), `src/lib/mcp/tools.test.ts`. Request gate: `src/proxy.ts`. Rate limits: `src/lib/rateLimit.ts`. PAT policy and format: `src/lib/tokens/pat.ts` (pure), `store.ts` (MongoDB), `display.ts`. Identity: `src/lib/currentUserId.ts`. API reference UI: `src/app/(app)/api-docs/` (`page.tsx`, `ApiExplorerClient.tsx`, `McpHub.tsx`, `TryIt.tsx`, `RestReference.tsx`, `SchemasTab.tsx`, `AuthSection.tsx`, `ChecksPanel.tsx`, `RunOutput.tsx`, `ParamTable.tsx`, `agentPrompt.ts`, `restDocs.ts`, `openapi.test.ts`, `restDocs.test.ts`, `page.module.css`). Shared API-docs logic: `src/lib/api-docs/` (`mcpTools.ts`, `mcpClients.ts`, `categories.ts`, `checks.ts`, each with a test). Spec: `public/openapi.json`. Human reference: `docs/api-surface.md`. Discovery: `public/llms.txt`. |
| ADRs | [0019](../decisions/0019-phase-9-api-surface-mcp-rate-limiting.md) (API surface, MCP server, rate limiting), [0052](../decisions/0052-api-reference-redesign.md) (API reference: MCP hub, categorised REST view), [0053](../decisions/0053-personal-access-tokens.md) (personal access tokens), [0010](../decisions/0010-deployment-mode-gate.md) (deployment mode, self-host `local` user), [0036](../decisions/0036-mitra-chat-workspace.md) (Mitra's deny-list, which the PAT blocked list mirrors). Full list in section 14. |
| Issue | [#725](https://github.com/AnkushGitRepo/marketmitra/issues/725) |
| Last reviewed | 2026-12-25 under issue #725: read from code, then five read-only reviewers, then the fixes listed in section 15. The page describes the code after those fixes. No database, network, build or browser run was made for the page; unit tests were run for the fixes. No `.env` file was read. The MCP SDK (`mcp-handler`, `@modelcontextprotocol/server`) and Upstash were not read, so SDK behaviour (argument validation, GET handling, CORS headers) is marked unverified where it matters; the code reviewer ran the SDK in-process with stub tools and confirmed stateless operation, `initialize` negotiating 2025-06-18, 202 for notifications, 400 for bad JSON, 406 without `Accept`, 405 for GET and DELETE, and the 100-message batch cap. ADR files were read by title, status and grep only. `public/openapi.json` was inspected with scripts and not read in full. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| MCP endpoint, Streamable HTTP, stateless, `POST` for tool calls | Built (`route.ts`). `GET` is exported too and answers 405 (the spec documents it). |
| Ten read-only tools with zod input schemas | Built (`tools.ts`). Registered by `server.ts`. Also reused by Mitra chat (`src/lib/ai/chatTools.ts:59`) and by the status page's registry check (`src/lib/system/health.ts`). |
| MCP rate limit (`mcp` tier, per IP or per signed-in user) | Built (`rateLimit.ts`, `route.ts:27`). Active only when Upstash credentials are set. |
| REST rate limit (`default` tier, per IP, per user, per token) | Built in `src/proxy.ts`. Hosted only, and active only when Upstash credentials are set. |
| AI routes with the `ai` tier | Built (31 route files call `withRateLimit` or `checkRateLimit`; `ai` tier on the insight, research and key-test routes). |
| Personal access tokens: format, expiry, listed read routes, 10-token cap | Built (`pat.ts`, `patPolicy.ts`, `store.ts`). Hosted only, read-only (ADR 0119). Section 5. |
| PAT accepted on the public MCP endpoint | No. The proxy refuses a token on `/api/mcp` with 403; the endpoint needs none. |
| OpenAPI document `public/openapi.json` (3.1.0, info version 0.7.0) | Built. Tests hold it to the routes in both directions, to the MCP tool list, to the 429, 502 and 503 answers and to a small structural lint (`openapi.test.ts`). |
| API reference page `/api-docs` with MCP hub, REST explorer, Try it, schemas, agent prompt | Built. |
| Public tokens for MCP, OAuth, per-user MCP tools (portfolio, alerts) | **Not built.** ADR 0019 and `api-surface.md` defer per-user MCP tools until an MCP auth design exists. |
| CORS for browsers on other origins | **Not built in app code.** Section 11. |
| Versioned REST path (`/api/v1`) or a versioned MCP server name | **Not built.** Section 9 on versioning. |

## 2. Goals and non-goals

Goals (as implemented):

- Let an agent or script read public market data with no key. The ten MCP tools are all reads of public data, and each result carries a short "not investment advice" note where the data could be mistaken for a signal (`tools.ts:36`, `NOT_ADVICE`; news and IPO notes).
- Give one place for the data behind the dashboard. MCP tools call the same `src/lib/dashboard/*` clients as the pages, so a `GET /api/stock/{ticker}` and `get_company_fundamentals` return the same picture (`api-surface.md`, stock section).
- Keep per-user data out of the public surface. The MCP tool list has no portfolio, alert, settings or key tool (`tools.ts:12-13`).
- Let a signed-in user give a script a token that can read their own data and nothing else (ADR 0053, 0119).
- Keep the spec and the code in step, so a route cannot ship undocumented (`openapi.test.ts`).

Non-goals (as implemented today):

- No MCP tool writes anything. No MCP tool reads a user's data.
- No MCP session state, no SSE stream of server events, no server-initiated messages (`api-surface.md` MCP section: "No SSE, no sessions").
- No OAuth, no API keys issued to anonymous callers, and no per-IP allow-list.
- No paid tier and no metered billing. Rate limits are fair-use limits only (AGENTS.md, ADR 0019).
- No token scopes narrower than `read` and `write`, and no per-route token allow-lists (ADR 0053 leaves these out on purpose).
- No generated client SDKs. `public/openapi.json` is the contract; `restDocs.ts` renders curl, JavaScript and Python samples from it in the browser.

## 3. User flows

**An agent connects to MCP.** The user copies `https://<host>/api/mcp` from the MCP hub on `/api-docs` (`McpHub.tsx`), or pastes it into a client config. `mcpClients.ts` produces ready configs for Cursor, Claude Code, Claude Desktop and Windsurf. No key is requested. The client sends `initialize`, then `tools/list`, then `tools/call` requests, each as a JSON-RPC `POST` (section 4, sequence A).

**A developer tries a tool in the browser.** On `/api-docs`, the MCP tab runs a real `tools/list` call on load, so the "reachable" badge is measured and not hard-coded (`McpHub.tsx:31-44`). The Try It panel posts a `tools/call` with the example arguments from `MCP_EXAMPLE_ARGS` (`mcpTools.ts:26`). Output shows the status, headers, the raw body and the time taken (`RunOutput.tsx`).

**A developer calls a REST route.** The REST tab (`RestReference.tsx`) groups the 207 operations into categories (`categories.ts`). Public routes run with no header. Session routes use the browser cookie when the page is open. `AuthSection.tsx` explains how each kind of caller authenticates (the cron bearer and PAT entries were read; the rest of the array was not). The Try It panel runs the request from the browser, so for a session route it uses the signed-in cookie (hosted) or the local user (self-host).

**A user creates a PAT (hosted).** Settings, Account, API access tokens (ADR 0053 and the settings feature page, section 3). The token is shown once. It begins `mm_pat_r_` and is read-only. The user copies it into a script's `Authorization: Bearer` header.

**A script calls a data route with a PAT.** The request goes through `src/proxy.ts`. Only `GET` and `HEAD` on a listed route pass; everything else is refused with 403 before any database lookup (section 4, sequence B).

**A user revokes or the account is paused.** Revoking a token takes effect on the next request, because `resolveToken` reads the database each time. A paused or pending-deletion account has its tokens refused as well (`currentUserId.ts:35-37`, `isUserPaused`).

**An operator checks the MCP tool count.** The status page (`/status`, `/system`) shows "N tools registered" from the same `tools` array (`health.ts`, `checkMcp`). It checks only that the array is not empty. It does not call the endpoint.

## 4. Architecture

Component view. Solid boxes are code paths and the request gate. The MCP path and the REST path both start at `src/proxy.ts`, which is the only place that decides who may call what.

```mermaid
flowchart LR
  Agent["Agent or script (MCP client, curl, Python)"]
  Browser["Browser (/api-docs: McpHub, TryIt, RestReference)"]

  subgraph Gate["src/proxy.ts (every /api request, Next middleware)"]
    Csrf["isCrossSiteWrite (lib/security/csrf.ts), skipped for /api/mcp"]
    PatGate["checkPatRequest (lib/tokens/pat.ts), hosted only, no database"]
    HostedProxy["hostedProxy: Clerk middleware, default tier for /api/* except mcp, insights, ai, cron"]
  end

  subgraph McpSide["MCP (/api/mcp)"]
    Route["route.ts: createMcpHandler, withRateLimit(mcp)"]
    Server["lib/mcp/server.ts: registerMarketMitraTools, MCP_SERVER_INFO"]
    Tools["lib/mcp/tools.ts: 10 tool definitions (name, config, run)"]
  end

  subgraph RestSide["REST (/api/*)"]
    Routes["153 route.ts files"]
    Ident["lib/currentUserId.ts: getCurrentUserId (PAT or Clerk or local)"]
    Tok["lib/tokens/store.ts: resolveToken, touchToken"]
    Limit["lib/rateLimit.ts: checkRateLimit, withRateLimit, tiers default, ai, mcp"]
  end

  subgraph Data["lib modules the tools wrap"]
    Dash["lib/dashboard/fundamentalsApi.ts, stockAggregate.ts, newsApi.ts, iposApi.ts, quotes, screener.ts"]
    ScrMitra["lib/screener/mitra.ts (screenForModel)"]
    Ipo["lib/ipo/verifiedMetrics.ts (validateIpoMetrics)"]
  end

  subgraph Docs["API reference"]
    Spec["public/openapi.json (3.1.0, info 0.7.0)"]
    Page["app/(app)/api-docs: page.tsx loads spec and describeTools"]
    DocLib["lib/api-docs: mcpTools, mcpClients, categories, checks"]
    Test["openapi.test.ts (vitest, reads spec and route files)"]
  end

  Ext[("fundamentals-api (FastAPI) and other upstream sources, not traced here")]
  DB[("MongoDB: apiTokens")]
  Redis[("Upstash Redis: rate-limit counters, only when configured")]
  Mitra["Mitra chat (lib/ai/chatTools.ts) reuses the same tools"]

  Agent --> Gate
  Browser --> Gate
  Gate --> Route
  Gate --> Routes
  Route --> Limit
  Route --> Server
  Server --> Tools
  Tools --> Dash
  Tools --> ScrMitra
  Tools --> Ipo
  Dash --> Ext
  Routes --> Ident
  Ident --> Tok
  Tok --> DB
  Limit --> Redis
  Limit --> Ident
  Browser --> Page
  Page --> Spec
  Page --> DocLib
  DocLib --> Tools
  Test --> Spec
  Test --> Routes
  Tools --> Mitra
```

MCP tool call, from the agent to the response envelope. Sequence A.

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent (MCP client)
  participant P as proxy.ts
  participant R as api/mcp/route.ts
  participant L as rateLimit.ts (mcp tier)
  participant I as getCurrentUserId (only if Upstash on)
  participant S as lib/mcp/server.ts
  participant T as tools.ts (one tool)
  participant F as lib/dashboard/* client
  participant X as fundamentals-api or upstream

  A->>P: POST /api/mcp (JSON-RPC tools/call)
  P->>P: hosted only: cross-site check is skipped for /api/mcp
  P->>P: PAT gate: no bearer, so pass. A bearer is checked here (section 5)
  P->>R: forward (mcp is exempt from the default tier)
  R->>L: withRateLimit(handler, mcp) before the handler
  alt Upstash not configured (self-host, or hosted before provisioning)
    L-->>R: PASS, no headers
  else Upstash configured
    L->>I: getCurrentUserId() (a PAT bearer costs one database lookup here)
    I-->>L: userId or null
    L->>L: key u:userId (authed 120/min) or ip:address (anon 60/min)
    alt over the limit
      L-->>A: 429 JSON-RPC error (code -32000) with Retry-After
    end
  end
  R->>S: mcp-handler dispatches to the registered tool
  S->>S: SDK checks args against zod inputSchema (not verified in this read)
  S->>T: tool.run(args)
  T->>F: wrapped call (for example getQuotes, getNews)
  F->>X: fetch with timeouts, or the caller gets null or []
  X-->>F: data or failure
  F-->>T: typed result
  T-->>S: plain JSON object (note added for market data)
  alt success
    S-->>A: content text (compact JSON) plus structuredContent, a batch is refused first (-32600)
  else tool threw
    S-->>A: content "Error: (tool) could not complete ..." with isError true (detail written to the system log)
  end
  R-->>A: HTTP 200 for a JSON-RPC response, with RateLimit-* headers when a limit applied
```

REST call with a PAT, through `src/proxy.ts`. Sequence B. This covers a hosted request to a `/api/*` data route that is not on the MCP path.

```mermaid
sequenceDiagram
  autonumber
  participant C as Script (Authorization: Bearer mm_pat_...)
  participant P as proxy.ts
  participant PAT as lib/tokens/pat.ts (checkPatRequest)
  participant CL as Clerk middleware (hostedProxy)
  participant RL as rateLimit.ts
  participant Rt as route.ts handler
  participant I as getCurrentUserId
  participant DB as MongoDB apiTokens

  C->>P: GET or POST /api/... with bearer
  P->>P: isCrossSiteWrite (browser-only check, a script sends no Origin)
  P->>P: isHosted()? no: NextResponse.next(), the PAT gate is never reached
  P->>PAT: checkPatRequest(method, path, authorization)
  PAT->>PAT: parseBearer: regex mm_pat_[rw]_43 chars. No match: kind none, pass to Clerk
  alt path does not start with /api/
    PAT-->>P: deny 403 "Access tokens only work on /api endpoints"
    P-->>C: 403 {success:false, error}
  end
  PAT->>PAT: isPatReadRoute: GET or HEAD, raw path on the list
  alt anything else
    PAT-->>P: deny 403 "not available to access tokens"
    P-->>C: 403
  end
  PAT-->>P: allow, rateKey pat:(first 16 hex of SHA-256)
  P->>CL: hostedProxy (Clerk middleware)
  alt listed routes are all on the default tier
    CL->>RL: checkRateLimit(ip, default, ipAtAuthedRate) (guard before any lookup)
    RL-->>CL: ok or 429
    CL->>RL: checkRateLimit(default, userId = pat:(hash prefix))
    RL-->>CL: ok or 429 with RateLimit-* headers
  end
  CL->>Rt: forward
  Rt->>I: getCurrentUserId (allowPat true only on listed GET handlers)
  I->>DB: resolveToken (hash lookup, revoked, expired or unknown gives null)
  DB-->>I: userId or none
  I->>I: isUserPaused? a paused account gives null
  alt userId is null
    I-->>Rt: null, route answers 401
  else userId
    I-->>Rt: userId, route runs as that user
  end
  Rt-->>C: JSON envelope {success, data, error}
  Note over DB,I: lastUsedAt is written at most every 5 minutes (store.ts:55)
```

OpenAPI spec kept in step with the routes. Sequence C. This is a test, not a build step, so it runs in CI with the other vitest suites.

```mermaid
sequenceDiagram
  autonumber
  participant Dev as Developer
  participant Routes as src/app/api/**/route.ts
  participant Spec as public/openapi.json
  participant Test as openapi.test.ts (vitest)
  participant CI as npm test (CI)
  participant UI as /api-docs (reads the spec at request time)

  Dev->>Routes: add or change a route file and its exported methods
  Dev->>Spec: add the path, method, tags, security, responses by hand
  Note over Dev,Spec: no generator writes the spec, it is maintained by hand
  CI->>Test: run tests
  Test->>Spec: read paths
  Test->>Routes: walk every route.ts, map [id] to {id}
  Test-->>CI: fail if a documented path has no route file
  Test->>Routes: regex each documented method against the export lines
  Test-->>CI: fail if a documented method is not exported
  Test-->>CI: fail if a route.ts has no documented path
  Test->>Spec: deprecated /api/wishlists aliases mirror /api/watchlists
  Test-->>CI: fail if an alias is not marked deprecated
  UI->>Spec: readFile at request time, dynamic page
  Note over Test,UI: the test does not check response shapes
```

Key modules and their roles:

| Module | Role | Notes |
| --- | --- | --- |
| `src/app/api/mcp/route.ts` | Binds `createMcpHandler(registerMarketMitraTools, {serverInfo, instructions})`, wraps it in `withRateLimit(…, 'mcp')`, exports the wrapped handler as `GET` and `POST`. | `dynamic = 'force-dynamic'`, `maxDuration = 60`. The handler's `instructions` string tells clients to resolve company names with `search_symbols` first (`route.ts:20-21`). |
| `src/lib/mcp/server.ts` | Registers each tool with `server.registerTool(name, config + annotations, handler)` (`readOnlyHint` and `openWorldHint` on every tool since #725). Converts a result into `content` (compact JSON text) and `structuredContent`. Converts a throw into generic `isError` text and logs the detail. `batchGuard.ts` (`withoutBatches`) refuses JSON-RPC batches before the handler; `rateLimitError.ts` rewrites the limiter's 429 body as a JSON-RPC error. A result marked `unavailable: true` (the screener) becomes `isError`. | `MCP_SERVER_INFO` reports the product version (`server.ts`). |
| `src/lib/mcp/tools.ts` | Ten `{ name, config, run }` definitions. `run` returns a plain object. | Tests exercise `run` directly (`tools.test.ts`), so the MCP SDK is not needed to test a tool. |
| `src/lib/api-docs/mcpTools.ts` | Turns the tool list into docs (`describeTools`, first sentence of each description, example arguments). | Used by `/api-docs`. |
| `src/lib/api-docs/mcpClients.ts` | Builds client config snippets for four clients from the URL. | `mcpUrl(origin)`. |
| `src/proxy.ts` | Single gate for `/api/*` and the app pages. Holds the cross-site write check, the PAT gate (hosted), Clerk middleware (hosted), and the default rate-limit tier. | Self-host returns early at `proxy.ts:98`, so no PAT gate, no Clerk and no limit run. |
| `src/lib/rateLimit.ts` | Tiers, the Upstash sliding window, the per-IP key for anonymous and pre-check calls, and the 429 body. | No-op when no Upstash credentials (`rateLimit.ts:25`, `137`). |
| `src/lib/tokens/pat.ts`, `patPolicy.ts` | Pure policy: token format, SHA-256 hash, the listed read routes, the proxy decision. | No database, no network. |
| `src/lib/tokens/store.ts` | MongoDB `apiTokens`: create (10-token cap), list, revoke, resolve, touch. | Section 7. |
| `src/lib/currentUserId.ts` | One identity function for route handlers. Accepts a PAT only when the handler opts in, else the Clerk session, else `local` in self-host. | Default deny, so a token is refused even if the proxy rule changes. |

## 5. Domain rules

**Tools.** Every tool is read-only. A tool calls a `lib/dashboard` client or a pure function and returns a JSON-serialisable object. A tool never returns a secret, a user id or a stored key, because none of its inputs carry a user (no tool takes a user id).

**Input rules (zod, `tools.ts`).** A symbol (`SYMBOL`, `tools.ts:40`) is trimmed and must pass `parseTicker` (`src/lib/stock/ticker.ts`): letters, digits, `& . _ -`, 1 to 20 characters, upper-cased. This is the same rule the REST routes use, so a symbol cannot change a URL path. `get_quote` takes `QUOTE_NAME` (`tools.ts:47`): a symbol or an index name such as `NIFTY 50`, 1 to 30 characters of letters, digits, `& . _`, space or `-`. Arrays are bounded: `get_quote` 1 to 25 names (`MAX_QUOTE_SYMBOLS`), `get_news` up to 10 symbols (`MAX_NEWS_SYMBOLS`), `search_symbols` queries 1 to 80 characters. `limit` is an integer from 1 to 50 with default 20. `get_price_history` takes `1mo`, `6mo`, `1y` or `5y`, default `1y`.

**Errors inside a tool.** A thrown error becomes `content: [{type:'text', text:'Error: <tool> could not complete. Check the arguments and try again.'}]` with `isError: true` (`server.ts:29-41`). When the cause is `DataServiceUnavailableError`, the text says the data service is not answering and that this does not mean there is no data (#775). The detail (the error text, capped at 300 characters) goes to the system log under source `mcp` (`server.ts:31-36`), so anonymous callers do not see upstream host names or driver text. This is a working-tree change (section 1).

**Missing data and outages (#775).** The data clients have strict variants (`getCompanyStrict`, `getPricesStrict`, `getIndicesStrict`, `searchSymbolsStrict`) that throw `DataServiceUnavailableError` when the service does not answer, while a 404 still means not found. The MCP tools use the strict variants, so an outage is an error and not an empty answer. `get_quote` lists symbols it could not check under `unavailable` when the fallback failed, and under `missing` only when the symbol is unknown (`tools.ts:109`). `get_price_history` and `get_market_indices` return `count: 0` only when the service answers with no data. A symbol the service does not know is still reported as not found. Since #726, `get_company_fundamentals` and `GET /api/stock/{ticker}` name a section they could not read under `unavailable` and leave its key out (not `[]`); when the company itself cannot be asked for, the tool errors and the route answers 502. An unanswered `run_screener` is `isError` over MCP (Mitra's chat still gets the result with its hint).

**Screener.** `run_screener` takes `screenerFiltersSchema` (`src/lib/dashboard/screenerSchema.ts`, not read in full here) and returns the true count and at most 20 compact rows. Fundamentals filters only match companies already scraped (`coverage` in the result). The same schema is shared with Mitra and the screener page (`api-surface.md`).

**IPO arithmetic.** `validate_ipo_metrics` is deterministic. It takes subscription multiples and valuation inputs and returns `reportable_total` (null when the total is outside the category range or was read on another day), market cap, enterprise value, price to sales, EV to sales, and P/E. P/E is the text `N/A (Loss-making)` when profit after tax is negative. Anything it cannot compute is null (`tools.ts`, `lib/ipo/verifiedMetrics.ts`, not read in full).

**PAT format.** `mm_pat_r_<43 base64url characters>`, from 32 random bytes (`pat.ts`). Tokens made before ADR 0119 may carry `w`. `parseBearer` accepts only the `Bearer` scheme with exactly that shape.

**PAT scope.** Read only. Expiry is `never`, `30d`, `90d` (default) or `365d`. A token is usable when it is not revoked and not past expiry.

**PAT allow-list.** `PAT_SESSION_ROUTES` and `PAT_PUBLIC_ROUTES` in `patPolicy.ts`; the table and everything a token can no longer do are in [ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md). The raw path is matched without decoding, so an unusual spelling is refused.

**PAT limits.** At most 10 active tokens per user (`MAX_ACTIVE_TOKENS`, `pat.ts:11`), re-checked after the insert (ADR 0053). Last-used is written at most every 5 minutes (`store.ts:55`).

**Where limits apply.** The proxy's `default` tier covers every `/api/*` route except `/api/mcp`, `/api/insights*`, `/api/ai*` and `/api/cron*` (`proxy.ts:37-43`). Those four families get their limit inside the handler, through `withRateLimit`. Routes that are not in the exempt list, such as `/api/research/*` and `/api/settings/ai/*`, are limited twice: the proxy's `default` bucket, and their handler's `ai` bucket. Those are different buckets, so one call uses one unit of each. `portfolio-import/confirm` is the exception: its handler uses the `default` tier too, so the same user key is charged twice in one bucket (section 15).

**Rate-limit tiers (`rateLimit.ts:40-44`).**

| Tier | Signed in (per minute) | Anonymous, by IP (per minute) | Used by |
| --- | --- | --- | --- |
| `default` | 120 | 30 | every `/api/*` route in the proxy, except `/api/mcp`, `/api/insights`, `/api/ai`, `/api/cron` |
| `ai` | 15 | 6 | AI, research, key-test and portfolio-extract routes (31 route files call `withRateLimit` or `checkRateLimit`, most of them with the `ai` tier; `portfolio-import/confirm` uses the default tier) |
| `mcp` | 120 | 60 | `/api/mcp` only |

The window is a 60-second sliding window (Upstash `slidingWindow`). The key is the user id when signed in, else the client IP. Headers are `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (seconds) and, on 429, `Retry-After`.

**Client IP.** On Vercel the trusted headers are `x-vercel-forwarded-for` and `x-real-ip`, which the platform sets. Elsewhere, and when neither is present, the last `x-forwarded-for` hop is used. With no usable header the key is the shared bucket `unknown-ip`. IPv6 callers share a budget per /64 (`ipKey` and `clientIp` in `rateLimit.ts`).

**PAT per-token key.** A token request gets the `default` tier keyed `pat:<first 16 hex chars of SHA-256>`. Before that, the proxy checks the IP at the signed-in rate (`pip:<ip>`), so that random token strings cannot each get a fresh bucket (`proxy.ts:55-59`, ADR 0053).

**Response envelope.** REST routes answer `{ success, data, error }` (AGENTS.md; `api-surface.md` conventions). Some public routes answer bare JSON (`/api/screener`, `/api/search`, `/api/funds`) and document it. The MCP endpoint answers JSON-RPC: a success is `result.content` and `result.structuredContent`, and a tool error is `result.isError` (section 4). The 429 body is `{ success: false, data: null, error: 'Rate limit exceeded. Slow down and try again shortly.' }`, except on `/api/mcp`, where it is a JSON-RPC error with the same message. A proxy refusal is `{ success: false, error }`.

**Error codes in use.** 200 success. 201 created where a route creates a resource (the status code for tokens was not checked). 401 not signed in or unknown token. 403 proxy refusal or cross-site write. 404 not found or someone else's token. 409 the 10-token cap, or one run already in progress on some routes. 422 bad body. 429 rate limit. 502 an upstream failed. 503 a required secret or key is not configured (for example the settings encryption key, `api-surface.md` and the settings page).

**CORS.** There is no `Access-Control-*` header and no CORS handler in `src/` (searched by name; none found). `next.config.ts:56-95` sets security headers on `/(.*)` (CSP in production, HSTS, nosniff, frame deny, referrer policy and permissions policy), not CORS. A browser on another origin therefore cannot call `/api/mcp` with JSON `POST`, because the preflight gets no allow header. Server-side clients and desktop MCP clients are not affected. Whether `mcp-handler` adds CORS headers itself was not verified.

**Versioning.** The product version is one SemVer in `package.json` (0.7.0), and `public/openapi.json` `info.version` matches it (ADR 0051). REST paths are unversioned. The MCP server name is `marketmitra` and its `version` is the product version (`APP_VERSION`). The MCP protocol version is negotiated by the SDK. The TryIt code notes that the endpoint follows the 2026-07-28 spec and needs both `application/json` and `text/event-stream` in `Accept` (`TryIt.tsx:49-51`). A breaking tool change is not versioned; a removed tool simply disappears from `tools/list`.

## 6. API reference

**MCP.** One documented operation: `POST /api/mcp` (`public/openapi.json:2433`), tag `Market data`, no security (public). The route also exports `GET`, which the spec does not list (section 15).

**MCP tools.** The table below is the authoritative list for this page, taken from `tools.ts`. None writes. "Wraps" names the lib function the tool's `run` calls. Input schemas are the zod objects in `tools.ts`.

| Tool | Input (zod) | Wraps | Read-only | Output (top level) |
| --- | --- | --- | --- | --- |
| `search_symbols` | `query` string, trimmed, 1 to 80 (no symbol rule) | `fundamentalsApi.searchSymbolsStrict` | yes | `{ query, count, results }`, at most 15 matches |
| `get_quote` | `symbols` array of 1 to 25 names: symbols or index names (`QUOTE_NAME`, 1 to 30 chars) | `fundamentalsApi.getQuotes` | yes | `{ count, quotes, missing, note }` |
| `get_company_fundamentals` | `symbol` (`SYMBOL` rule), optional `sections` (enum: `company`, `quote`, `ratios`, `shareholding`, `peers`, `documents`, `financials`) | `stockAggregate.getStockAggregate` | yes | the aggregate, plus `note` |
| `get_price_history` | `symbol`, `period` enum `1mo`, `6mo`, `1y`, `5y` (default `1y`) | `fundamentalsApi.getPrices` | yes | `{ symbol, period, count, points }`, newest first |
| `get_news` | optional `symbols` (max 10, `SYMBOL` rule), `limit` int 1 to 50 (default 20), optional `cursor` | `newsApi.getNews` | yes | `{ count, items, next_cursor, note }` |
| `list_ipos` | optional `status` enum `upcoming`, `open`, `closed`, `listed` | `iposApi.getIpos` | yes | `{ count, ipos, note }` (GMP caveat) |
| `get_market_indices` | none (empty object) | `fundamentalsApi.getIndices` | yes | `{ count, indices, note }` |
| `run_screener` | the shared `screenerFiltersSchema` (fixed fields, min and max pairs, `board`, `sector`, `industry`, `q`, `sort_by`, `order`, `limit` capped at 20, `offset`) | `screener/mitra.screenForModel` | yes | the screen result plus `note` |
| `get_screener_options` | optional `sector` string, 1 to 128 | `dashboard/screener.getScreenerFacets` | yes | `{ sectors \| industries: [{name, companies}], note }` |
| `validate_ipo_metrics` | optional `subscription` object and optional `valuation` object (numbers, all nullable) | `ipo/verifiedMetrics.validateIpoMetrics` | yes (pure arithmetic, no I/O) | the computed fields, nulls where not computable |

Tools with the same wrapper pattern: `get_company_fundamentals` is also `GET /api/stock/{ticker}` (`api-surface.md`). `get_quote` and `get_price_history` have REST counterparts under `/api/stock/{ticker}/live` and `/prices` (both public in the spec).

**Discovery.** `public/llms.txt` points agents at `/api/mcp` (static file, not read here). `agentPrompt.ts` builds a copyable prompt that names the MCP URL and the tool list for an agent.

**REST.** 153 paths and 225 operations in `public/openapi.json`. The count is by a script, not a read. Every operation has an `operationId` built from its method and path (`getFundsByCodeNav`), and every tag used is declared. Most operations list `cookieAuth`, `bearerAuth` (PAT) or `cronBearer`. Every operation the proxy rate limits references `components.responses.RateLimited` (the `Retry-After` and `RateLimit-*` headers and the envelope body). The `/api/wishlists` paths are deprecated aliases of `/api/watchlists`, enforced by a test; their responses carry `Deprecation` and a successor `Link` header (`next.config.ts`), with no `Sunset` date. The `Advisor` routes are cookie-only in the spec, and PAT is blocked for them by code, so the spec and the code agree there.

**Public operations.** The count of 30 below uses "no `security` key, or an empty array". The spec has an empty array for most of them. Three have no `security` key at all: `/api/stock/{ticker}/prices`, `/candles` and `/live`. Since #725 the explorer's `isPublic` reads a missing key as public (the spec has no global security), so those three are labelled public. The list: `GET /api/search`, `/api/search/universe`, `/api/stock/{ticker}`, `/api/news`, `/api/screener`, `/api/screener/sip`, `/api/screener/facets`, `/api/screener/export`, `/api/research/themes`, `/api/status`, `/api/funds`, `/api/funds/export`, `/api/funds/facets`, `/api/funds/{code}`, `/nav`, `/peers`, `/api/funds/compare` (not `/{code}/xray`, which needs auth), `/api/stock/{ticker}/sip-history`, `/api/markets/overview`, `/api/stock/{ticker}/prices`, `/candles`, `/live`, `/api/commodities`, `/api/github/repo`, `/api/version`, `/api/changelog`, `/api/cost-controls/operator-ai` (a public yes or no for the data service, by design), `POST /api/email/unsubscribe`, and `GET` and `POST /api/mcp`.

**Explorer.** `/api-docs` loads `public/openapi.json` on the server (`page.tsx:11`) and renders three tabs (`ApiExplorerClient.tsx:16-20`): AI Agents and MCP (`McpHub`), REST API Reference (`RestReference`, grouped by `categories.ts`), and Schemas and OpenAPI (`SchemasTab`). The agent prompt is not a tab: a copy button calls `buildAgentPrompt` (`ApiExplorerClient.tsx:41`). `restDocs.ts` builds curl, JavaScript and Python samples; the host defaults to a placeholder domain (`restDocs.ts:142`) until the page knows its origin. `ChecksPanel.tsx` is a checks editor over `lib/api-docs/checks.ts` (not read in full).

## 7. Data model

No MCP tool reads or writes MongoDB. The tools go to the fundamentals service and the other `lib/dashboard` sources.

Personal access tokens (`store.ts`, collection `apiTokens`, MongoDB):

| Field | Meaning |
| --- | --- |
| `userId` | owner (Clerk user id) |
| `name` | label, 1 to 60 characters |
| `scope` | `read` or `write` |
| `prefix` | the first 13 characters, shown in the list (`PREFIX_LENGTH`) |
| `hash` | SHA-256 hex of the full token; unique index |
| `createdAt`, `expiresAt`, `lastUsedAt`, `revokedAt` | lifecycle; `expiresAt` null means never |

The plaintext is never stored. `ensureTokenIndexes` creates the indexes (`store.ts:73-85`). Create and revoke write to the system event log with the token id and scope, never the secret (ADR 0053).

Rate-limit counters live in Upstash Redis under the prefix `mm:rl:<tier>:<authed|anon>` (`rateLimit.ts:82`). They are not in MongoDB and are not kept after the window ends.

## 8. External dependencies and channels

| Dependency | Used for | Where |
| --- | --- | --- |
| `mcp-handler` (`^2.6.0`) | Streamable HTTP MCP transport, stateless | `package.json:74`, `route.ts:11` |
| `@modelcontextprotocol/server` (`^2.6.0`) | `McpServer` type and `registerTool` | `package.json:59`, `server.ts:6` |
| `@upstash/ratelimit` (`^2.2.4`), `@upstash/redis` (`^1.41.0`) | Sliding-window limiter and Redis REST client | `package.json:61-62`, `rateLimit.ts:17-18` |
| `zod` | Tool input schemas, PAT create schema | `tools.ts:15`, `pat.ts:5` |
| `@clerk/nextjs` | Session identity on hosted, through the proxy and `getCurrentUserId` | `proxy.ts:2`, `currentUserId.ts:39-40` |
| `mongodb` (native driver) | `apiTokens` | `store.ts:5` |
| `services/fundamentals-api` | Quotes, prices, indices, search, screener, IPO data | `dashboard/fundamentalsApi.ts` (base URL from config, section 9) |
| Other upstream sources (news, IPO grey-market premium, live quotes) | Behind the `lib/dashboard` and `lib/ipo` clients | not traced here; see `docs/data-sources.md` and the dashboard and IPO feature pages |

The MCP endpoint does not call an AI provider. Mitra chat does, and it reuses the same tools (`chatTools.ts:59`), so a Mitra answer can cite the same data. No MCP tool uses the user's AI key.

## 9. Configuration

Names only. Values are not in this page and were not read.

| Name | Read in | Effect |
| --- | --- | --- |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `src/lib/deployment-mode.ts:5` | `hosted` turns on Clerk, the PAT gate and the default tier. Anything else is self-host. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | `rateLimit.ts:21-22` | Upstash REST credentials, set by the Vercel integration. Without them the limiter passes every request. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `rateLimit.ts:21-22` | The same credentials under Upstash's own names. Either pair works. |
| `FUNDAMENTALS_API_URL` | `dashboard/fundamentalsApi.ts:12` | Base URL of the data service. Default is a local port in code. |
| Clerk keys (names not read here) | Clerk middleware | Hosted sign-in and session identity. |
| MongoDB connection (name not read here) | `getDb` | `apiTokens` and the other stores. |

`docs/decisions/0019` line 121 names `RATE_LIMIT_PER_MINUTE` (default 120). No code reads that name. The tier numbers are constants in `rateLimit.ts:40-44` (section 15).

## 10. Hosted vs self-host behaviour

| Behaviour | Hosted (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`) | Self-host |
| --- | --- | --- |
| `/api/mcp` | Public. Rate limited when Upstash is configured. | Public. Never rate limited (no Upstash in a typical self-host, `rateLimit.ts:25`). |
| `/api/*` PAT gate | Runs. Tokens accepted on data routes, refused on blocked paths and by scope. | Does not run (`proxy.ts:98` returns early). A bearer PAT is not parsed. |
| Clerk middleware | Runs on app pages and `/api/*`. `/api-docs` requires sign-in (`proxy.ts:28`). | Not run. Pages and `/api-docs` open without a login. |
| Identity in `getCurrentUserId` | PAT, then Clerk session. Null means 401. | Always `local`. |
| Default rate tier | On `/api/*` except exempt paths. Per IP for anonymous, per user or per token otherwise. | Not run. |
| Cross-site write check | Runs on `/api/*` except `/api/mcp`. | Runs too: it is above the mode check (`proxy.ts:85-96`). |
| Explorer examples | Host is the deployment origin. | Host is the local origin. |

Self-host therefore has no PAT and no limit. The MCP tools still call the same fundamentals service, so an unthrottled self-host can make as many calls as the service allows.

## 11. Security and privacy

- **No secret in any tool result.** Tools take no user id and read no key. Reviewed by reading `tools.ts`; no tool returns a user field.
- **Public data only.** The MCP tool list has no per-user tool. Adding one needs the MCP auth design that ADR 0019 defers.
- **Default deny.** A token reaches only the listed read routes, so a new route is closed to it until someone adds it (ADR 0119).
- **Tokens are hashed.** SHA-256 of the full token, with 256 random bits, so a database leak does not reveal a usable token (ADR 0053).
- **Cross-site writes.** The CSRF check (`isCrossSiteWrite`) runs on `/api/*` except `/api/mcp`, which is deliberately anonymous (`proxy.ts:84`). The MCP route has no cookie-based identity to protect. Batched JSON-RPC requests are refused (`withoutBatches`), because the limiter counts HTTP requests and the SDK allows 100 messages per POST.
- **Random bearer strings.** On a listed route the proxy's IP guard runs before any token lookup; on every other route the proxy refuses the token without one.
- **Headers.** Global security headers come from `next.config.ts:56-95`. CSP is production only.
- **No CORS.** Browsers on other origins cannot call the MCP endpoint (section 5). This limits browser-based abuse, but it is not an access control.
- **Privacy.** The rate-limit key holds an IP or user id for one window. The `apiTokens` document holds the user id and hash, not the token. The export route (`/api/settings/export`) is blocked for tokens.

## 12. Failure modes and degradation

| Situation | What happens | Where |
| --- | --- | --- |
| Upstash not configured | Limiter passes every request, no headers. Logged once as a System event when the store fails at run time (`reportLimiterFailure`). | `rateLimit.ts:137`, `:113-130` |
| Upstash fails at run time, or does not answer within the library's 5 s | Fails open: the request passes and one warning is written per outage, at most one every 10 minutes. | `rateLimit.ts`, `checkRateLimit` and `reportLimiterFailure` |
| Fundamentals service down | Tools that call it throw; MCP returns `isError` text saying the data service is not answering (no result, not an empty one), and logs the detail (#775). `get_quote` reports the symbols as `unavailable`. | `server.ts:29-41`, `tools.ts` |
| Fundamentals service starting from zero | Search and the quote fallback wait up to 15 s, the same as every data-service read, so a typical Cloud Run cold start (about 9.5 s) is waited out (#894). A slower start, up to about 20 s, still fails: `/api/search` answers 503 and `search_symbols` errors (#907). | `fundamentalsApi.ts`, `timeouts.ts` |
| Tool name not found | Handled by the MCP SDK (not verified here). | `route.ts` |
| A token is sent to `/api/mcp` | Refused 403 by the proxy, although the endpoint is public: the client must drop the header. | `proxy.ts`, `patPolicy.ts` |
| Revoked, expired or unknown token on a data route | `resolveToken` returns none, so `getCurrentUserId` returns null and the route answers 401. | `currentUserId.ts:33-34` |
| Paused or pending-deletion account | Its tokens return null, so 401. | `currentUserId.ts:35-37` |
| 10 active tokens | Creation returns 409 (`TokenLimitError`). | `store.ts:46-51`, ADR 0053 |
| Token `lastUsedAt` write | At most every 5 minutes; a write failure should not fail the request (not traced). | `store.ts:55` |
| `openapi.json` edited by hand and wrong | The test catches a missing route file or a missing export, not a wrong schema or a wrong security label. | `openapi.test.ts` |
| `/api-docs` spec load fails | The page errors on the server (`page.tsx` has no catch). | `page.tsx:10-13` |
| Browser on another origin | Blocked by the browser (no CORS). | section 5 |

Open questions (not resolved by this read):

- Whether `mcp-handler` returns 404 or 405 for an unknown method, and whether its `GET` answers with an SSE stream. The docs say "no SSE", so `GET` may return an error. Not verified.
- Whether the SDK enforces `inputSchema` before calling `run`. The tool definitions depend on it.
- Whether an upstream timeout inside `fundamentalsApi` is bounded. Not traced here.

## 13. Testing

Tests were **not run** for this page (the rules for this task forbid it). What exists, by reading file names and their top lines:

| Test | Covers |
| --- | --- |
| `src/lib/mcp/tools.test.ts` (367 lines) | tool `run` functions against mocked clients (the file mocks `fundamentalsApi` and related modules) |
| `src/lib/tokens/pat.test.ts` (166 lines) | format, hash, scope, blocked paths, bearer parsing, the proxy decision |
| `src/lib/tokens/store.test.ts` (180 lines), `display.test.ts` (30 lines) | store and display helpers (store test contents not read) |
| `src/lib/rateLimit.test.ts` (107 lines) | tiers, no-op without credentials, keys, headers, 429 body |
| `src/app/(app)/api-docs/openapi.test.ts` | every documented path and method exists and every exported method is documented; `bearerAuth` only where tokens work; 429, 502 and 503 are listed; the spec, `llms.txt` and `api-surface.md` name every MCP tool; unique `operationId`s, summaries and path parameters; `/api/wishlists` aliases are deprecated and mirror `/api/watchlists` |
| `src/app/(app)/api-docs/restDocs.test.ts` (56 lines) | sample generation |
| `src/lib/api-docs/*.test.ts` | categories, checks, MCP tool docs, MCP client configs |

Gaps (from reading the tests' scope, not from a run):

- No test exercises the proxy's PAT branch end to end with a real request.
- No test checks real responses against `openapi.json`, and many operations have no response schema. The spec has no MCP tool schemas.
- No test checks `/api/mcp` with a PAT, so section 15 finding 1 has no test.
- `src/lib/mcp/tools.test.ts` has uncommitted edits on this branch (not read in full). Its assertions on the new symbol rules and the generic error text were not checked.
- No E2E test covers `/api-docs`.

## 14. Related ADRs and archive

- [0019 Phase 9: API surface formalization, MCP server, rate limiting](../decisions/0019-phase-9-api-surface-mcp-rate-limiting.md). Accepted (scoping). Source of the MCP design, the public-first scope and the tier budgets. Its line 121 names an env var that does not exist in code (section 15).
- [0052 API reference redesign: MCP hub, categorised REST view, `/watchlists` rename](../decisions/0052-api-reference-redesign.md). Accepted 2026-11-11. Source of the explorer tabs and the watchlists alias.
- [0053 Personal access tokens for the session-scoped API](../decisions/0053-personal-access-tokens.md). Accepted 2026-11-11. Format, scopes, blocked paths, per-token limits, the 10-token cap.
- [0010 Deployment-mode gate](../decisions/0010-deployment-mode-gate.md). Self-host `local` user and the mode check.
- [0119 Access tokens reach only listed read routes](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md). Accepted 2026-12-25. Replaces 0053's deny-list and `write` scope.
- [0036 Mitra chat workspace](../decisions/0036-mitra-chat-workspace.md). The deny-list that the PAT blocked list mirrors.
- [0051 Version management](../decisions/0051-version-management.md) and [0059 deploys do not imply a version](../decisions/0059-deploys-do-not-imply-a-version.md). The product version the spec follows.
- [0024 live quotes and the stock aggregate endpoint](../decisions/0024-live-quote-yahoo-finance2-and-stock-aggregate-endpoint.md). The REST and MCP stock data.
- Settings feature page [settings-tokens-and-ai-key.md](./settings-tokens-and-ai-key.md) for the token UI and key handling. The dashboard page [dashboard-home.md](./dashboard-home.md) for the quote path.
- `docs/data-sources.md` for each upstream source (update when a source changes). `docs/api-surface.md` for the human-readable endpoint reference (section 15 lists where it is stale).
- Archive: no archive entry for the MCP server was checked for this page.

## 15. Review log

Reviewed on 2026-12-25 under issue #725 by five read-only agents (code, security, design, senior developer, performance) plus the page author's own findings. Every finding was checked in the code before a decision. **Fix now** = fixed in this PR; **Issue** = filed for later; **Reject** = not a defect. No critical finding was reported; the highest were one high (batched MCP calls bypassing the limiter) and one high-rated architecture finding (Mitra's platform tool reaching operator routes), both fixed.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | The limiter counts HTTP requests but the SDK accepts a 100-message batch per POST: one request could carry 100 tool calls | code | High | Fix now | `mcp/batchGuard.ts`, route; tests |
| 2 | Mitra's `call_platform_api` blocked only `/api/system/logs`; a hosted admin's chat could read `/api/system/users` (every user's name and email), `/costs`, `/emails/status` into a model | senior dev | High | Fix now | `ai/platformApi.ts`; test |
| 3 | MCP symbols accepted any 1 to 30 characters and the company URLs were not encoded (path traversal on the data service); quote and news fan-out unbounded | code, security, senior dev | Medium | Fix now | `mcp/tools.ts` (`parseTicker`, caps 25 and 10), `fundamentalsApi.ts`; tests |
| 4 | A throwing tool returned the raw error text to anonymous callers | security, code | Low | Fix now | `mcp/server.ts`; test |
| 5 | Code samples told developers to send a session cookie for every signed-in route although tokens exist | design | High | Fix now | `restDocs.ts`, `tokens/patPolicy.ts`; tests |
| 6 | Unauthenticated routes with no `security` key read as signed-in in the explorer | code, doc writer | Medium | Fix now | `restDocs.ts` `isPublic`; test |
| 7 | MCP tools had no read-only annotations; results were pretty-printed JSON beside `structuredContent` (about three times the tokens) | perf, code, senior dev | Medium | Fix now | `mcp/server.ts`; test |
| 8 | Token lookups before rate limits on exempt routes; limiter weaknesses (IPv6, XFF, no timeout, fail-open flag); self-host DNS rebinding; upstream failure read as empty; 429 as JSON-RPC; read token refused on POST `/api/mcp`; spec accuracy; public exports and `/api/status` uncached; cron dev-open; explorer confirm for DELETE | security, code, senior dev, perf | Medium / Low | **Partly fixed** in #775 (and #763, #764): the token pre-guard on exempt routes, IPv6 keys by /64, upstream failure reported as an error in MCP, and the Host allow list. The rest stays in #726 | #775, #763, #764, #726 |
| 9 | Platform catalog as an allow-list; AI-spending routes reachable by write tokens; tier table and weighted cost; llms.txt and discovery text; shallow contract test; stability policy, idempotency, envelope `code` | senior dev | Medium | Issue (ADR) | #726 |
| 10 | First-run path, tab semantics, search and deep links, targets and tokens, MCP setup steps, agent prompt; spec payload in the client, caching headers, proxy round trips, MCP cold start | design, perf | High / Medium | Issue | #727 |
| 11 | No route, proxy or protocol tests for MCP; stale `api-surface.md`, ADR 0019 env var, `portfolio-import/confirm` double charge, unthrottled handlers | code, doc writer | Medium / Low | Issue | #728 |
| 12 | Public spec lists operator routes and secret names | security | Info | Reject: the repo is open source and the routes are auth-gated; nothing secret is disclosed | `public/openapi.json` |
| 13 | Explorer Try-it, PAT format and storage, path policy, CSRF and CORS, public-route ticker regexes, cron comparison | security | n/a | Reject: checked and sound | `TryIt.tsx`, `pat.ts`, `csrf.ts`, `cronAuth.ts` |

The page author's own list (18 items) is covered by the rows above: items 1, 2 and 11 by rows 8 and 9, 3 and 4 and 16 and 6 and 15 by rows 9 and 11, 5 to 7 and 10 by row 11, 12 and 13 by row 11, 14 by row 6, 17 (token location) was checked: tokens are on the Account tab in hosted mode (`SettingsTabs.tsx`), so "Settings > Account" is correct, and 18 (uncommitted work) is resolved by the commits in this PR.

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,695 tests pass, 679 Python tests pass. Not run: `npm run build` (CI), a browser, a live MCP client, anything against production. There is still no route-level test for `/api/mcp` or test for `src/proxy.ts` (#728).

**Production checks for the maintainer after deploy:** (1) `POST /api/mcp` with `tools/list` returns ten tools with `readOnlyHint`; (2) a JSON-RPC batch to `/api/mcp` answers 400 with code -32600; (3) `get_quote` with `../x` is refused; (4) as an admin in Mitra chat, ask for the user list: the platform tool must not offer `/api/system/users`; (5) the API reference sample for `GET /api/holdings` shows `Authorization: Bearer $MARKETMITRA_TOKEN`; (6) the Upstash variables are set (without them rate limiting is silently off).

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#775 (part of #726, #670):** MCP tools report a data outage as an error and not as an empty result (see the outage paragraph above); the proxy applies the IP pre-guard to tokens on the AI, insights and MCP routes; limiter keys for IPv6 are the /64 prefix; `POST /api/analysts/dispatch` has its own `testEmail` tier.
- **#727 (design-kit & copy pass, 2026-12-27):** renamed `"Cron bearer"` to `"Scheduled-job secret"` in `AuthSection`, replaced hardcoded `#fff` and method-chip hex colours in `api-docs/page.module.css` with high-contrast theme tokens (`--color-text-on-dark`, `--app-teal-strong`, `--app-ink`, `--app-warn-text`, `--color-violet-text`), and raised all 16 sub-`12px` font sizes to `12px`.
- **#728 (tests & stale docs, 2026-12-27):** added route tests for `/api/mcp` (`src/app/api/mcp/route.test.ts` covering the `mcp` rate-limit tier, `GET`/`POST` exports, JSON-RPC batch refusal `400`/`-32600`, and valid single requests) and corrected the stale MCP tool count in `docs/api-surface.md` (7 → 10). (`src/proxy.test.ts` was added in `#669`.)
- **#775 (part of #712):** the public stock routes (live, candles, sip-history) answer 404 `unknown_symbol` for a symbol the data service does not know, and `openapi.json` lists that 404.
- **#763 and #764 (before this range and inside it):** the rate limiter reads client-address headers only on Vercel (#763), and self-hosted installs refuse unknown Host names (#764). See [`auth-and-hosted-gate.md`](./auth-and-hosted-gate.md).
- **Still open:** finding 8's other items, the explorer confirm for DELETE and the public spec items in #726.

**Update, 2026-12-25 (#665):** the token part of rows 8 and 9 is decided and built: an allow-list of read routes ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)). Write tokens reach no AI route, and a token is refused on `/api/mcp`, which replaces the #775 pre-guard for tokens on the AI, insights and MCP routes. Not checked against production.

**Update, 2026-12-29 (#726):** the spec now lists the cron and MCP `GET` handlers, all ten tools, the 429 headers and the 502 and 503 outages; `run_screener` applies `limit` and `offset`; the MCP server reports the product version; the limiter logs every store outage and not only the first. Still waiting for a decision: an allow-list for Mitra's platform catalog, rate-limit tiers and weighted cost, a stability and idempotency policy, an error `code` field, MCP output schemas and result size caps.

- **#907:** `GET /api/search` answered `[]` when the data service could not be asked. It now answers 503 `{ error }`, and every search box says search is unavailable instead of showing no match. Verified by unit tests only; the UI was not checked in a browser.

**Update, 2026-12-31 (#726):** fixed: outages in `get_company_fundamentals`, `run_screener` and `GET /api/stock/{ticker}` read as empty or not found; the MCP 429 was not JSON-RPC; the spec lacked MCP's 400 and 403; `llms.txt` misdescribed `get_screener_options`. Not checked against production or a live MCP client. Result size caps still need a decision.

**2026-12-31, #726 (partial):** a limiter store that was too slow let requests through without saying so; it now writes the same warning as a store that errors. A test now keeps every route that checks for an operator out of Mitra's chat catalog (the catalog is still a deny-list, ADR 0036). Checked with unit tests only.
