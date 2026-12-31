# Auth and hosted gate

## 1. Summary

MarketMitra runs in one of two modes, chosen by one environment variable. In **self-host** mode there is no login: every request is served for the single local user `local`, and nothing is rate limited. In **hosted** mode, Clerk signs people in, the proxy protects the app pages and the data API, every API route resolves the caller to a Clerk user id or to the owner of a personal access token (PAT), and the public API is rate limited per caller. This page covers the gate itself, the sign-in and sign-up screens, personal access tokens, admin-only areas, the cross-site (CSRF) check and the shared security helpers that sit beside them.

| Item | Value |
| --- | --- |
| Owner area | Auth and hosted gate (`src/proxy.ts`, `src/lib/deployment-mode.ts`, `src/lib/currentUserId.ts`, `src/lib/routes.ts`, `src/lib/rateLimit.ts`, `src/lib/security`, `src/lib/auth`, `src/lib/tokens`, `src/components/auth`, `src/app/sign-in`, `src/app/sign-up`, `src/app/api/settings/tokens`) |
| ADRs | [0005](../decisions/0005-clerk-auth.md) (Clerk), [0010](../decisions/0010-deployment-mode-gate.md) (deployment mode gate), [0019](../decisions/0019-phase-9-api-surface-mcp-rate-limiting.md) (rate limiting), [0032](../decisions/0032-security-hardening-pass.md) (hardening pass), [0053](../decisions/0053-personal-access-tokens.md) (personal access tokens), [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md) (admin users on hosted). Related: [0035](../decisions/0035-mitra-advisor.md), [0054](../decisions/0054-unrestricted-mitra-local-only.md). |
| Issue | #664 |
| Last reviewed | 2026-12-24 (read from code; no database, network or environment calls were made for this page). Updated 2026-12-25 for #763 to #775 (proxy, rate limiter and paused-account changes), read from code on origin/main. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Hosted gate (Clerk) | Built. Active only when `NEXT_PUBLIC_DEPLOYMENT_MODE` is `hosted`. |
| Self-host open mode | Built. Default when the variable is unset. A Vercel build refuses to start in this mode unless `ALLOW_SELFHOST_ON_VERCEL=1` (#664). |
| Route protection (proxy) | Built. Page list and API default tier are enforced in `src/proxy.ts`. |
| Rate limiting (Upstash) | Built. A no-op when no Upstash REST credentials are set. |
| CSRF (cross-site write check) | Built. Runs in both modes. |
| Personal access tokens | Built (hosted only). Read-only, on a listed set of routes (ADR 0119). Create, list and revoke in the API. |
| Admin gating (`ADMIN_USER_IDS`) | Built. Closed by default on hosted. |
| Self-host Host allow list (DNS rebinding) | Built (#764, [ADR 0117](../decisions/0117-self-host-host-allow-list.md)). Self-host only, and not on Vercel. |
| Paused account, API writes and AI routes | Built (#771, [ADR 0120](../decisions/0120-paused-accounts-cannot-write-or-use-ai.md)). Hosted only, enforced in the proxy. |
| Account deactivation and deletion | Separate page, see [account-lifecycle](./account-lifecycle.md). Only the pause hooks are described here. |

## 2. Goals and non-goals

Goals:

- One switch decides whether auth runs at all, and every module reads that same switch (`isHosted()`).
- Hosted users sign in with Clerk. Their data is keyed by the Clerk user id and never by a fallback id.
- Every API route asks one function, `getCurrentUserId()`, who the caller is. Routes do not read Clerk or headers directly.
- A personal access token gives an owner's own data to scripts and agents, without the browser session and without the ability to manage tokens or settings.
- Admin-only surfaces are closed unless the user id is on an explicit allowlist.
- Unknown or malformed credentials never fall through to a browser session.

Non-goals (as implemented today):

- No own password store, no OAuth provider of our own. Clerk owns sign-in, sign-up, sessions and multi-session UI.
- No roles beyond "signed in" and "admin". There is no per-feature permission model.
- No token scopes finer than `read` (GET, HEAD, OPTIONS) and `write` (all methods).
- No IP allowlisting and no MFA enforcement in MarketMitra code. Those, if any, are Clerk settings and were not checked.
- No billing or plan gate. Access is never limited by plan (see [`AGENTS.md`](../../AGENTS.md), no paid tier).

## 3. User flows

**Self-host open access.** With `NEXT_PUBLIC_DEPLOYMENT_MODE` unset, `proxy.ts` first refuses a `Host` it does not know (403, #764), then runs the CSRF check, and passes every other request through. `getCurrentUserId()` returns `local`. `/sign-in` and `/sign-up` redirect to `/dashboard`. The Settings token card and token routes report that tokens are not used in self-host mode (section 6).

**Hosted sign-in.** A visitor opens `/sign-in` (`src/app/sign-in/[[...sign-in]]/page.tsx`). It renders Clerk's `SignIn` inside `AuthLayout` with the shared `clerkAppearance`. `/sign-up` does the same with `SignUp`. Both layouts wrap their children in `HostedClerkProvider`, so Clerk's JavaScript loads only on these routes and the app routes, not on the public pages.

**Reaching an app page.** The browser requests, for example, `/portfolio`. The proxy matches the page in its protected list and calls `auth.protect()`. A signed-out visitor is sent to Clerk's sign-in. A signed-in visitor reaches `src/app/(app)/layout.tsx`, which calls `getCurrentUserId()` (it never throws, it falls back to `null`), checks the account lifecycle (see [account-lifecycle](./account-lifecycle.md)), resolves the onboarding gate, and renders `AppShell` inside `HostedClerkProvider`.

**Paused account.** A deactivated or pending-deletion account can still open its pages and read data. The proxy answers API writes with `423` and the AI routes (`/api/ai*`, `/api/insights*`) with `423` for any method. Account, export, unsubscribe, MCP and cron routes stay open (#771).

**Quick sign-in hint on public pages.** `hasClerkSession()` in `src/lib/auth/clientSession.ts` reads the `__client_uat` cookie to pick a "Dashboard" or "Get Started" button. It is a display hint only. Real access is decided on the server.

**Switch accounts (Settings).** Settings > Account & security uses the pure helpers in `src/lib/auth/accounts.ts`. They list only active Clerk sessions, put the current account first, and report whether Clerk's `singleSessionMode` is on, off or unknown. The React card that calls Clerk was not read for this page.

**Create a personal access token.** In hosted mode, the user opens Settings and creates a token with a name and an expiry (`never`, `30d`, `90d` or `365d`, default `90d`). Every token is read-only. The browser calls `POST /api/settings/tokens`. The plaintext is shown once in the response. The user copies it into a script.

**Use a token.** A script sends `Authorization: Bearer mm_pat_r_...` to a listed data route such as `GET /api/holdings`. The proxy checks the method and path without a database call. The handler resolves the owner through `getCurrentUserId({ allowPat: true })`. Section 4 shows the request path.

**Revoke a token.** The user clicks revoke in Settings. The browser calls `DELETE /api/settings/tokens/{id}`. The token stops working on the next request, because revocation is a field update checked on every lookup.

**Admin areas.** Admins see the System pages (`/system`, `/system/users`, `/system/costs`, `/system/emails`). Non-admins get a 404 from `notFound()`, so the page does not reveal that it exists. Admin API routes answer 403. The admin list is `ADMIN_USER_IDS` on hosted. On self-host the one local user is always admin.

## 4. Architecture

Component view. Solid boxes are code paths; the Clerk box is an external service.

```mermaid
flowchart LR
  Browser["Browser or script"]

  subgraph Edge["Next.js request edge"]
    Proxy["src/proxy.ts proxy()"]
    HostG["security/hostGuard.ts (self-host only)"]
    CSRF["security/csrf.ts isCrossSiteWrite"]
    PatGate["tokens/pat.ts checkPatRequest (no database)"]
    ClerkMW["clerkMiddleware (hosted only)"]
    PausedG["account/pausedGate.ts refusePaused (hosted only)"]
    RL["rateLimit.ts checkRateLimit"]
  end

  subgraph Pages["Pages and layouts"]
    SignIn["sign-in and sign-up pages"]
    AuthLayout["components/auth AuthLayout, clerkAppearance"]
    HCP["components/auth HostedClerkProvider"]
    AppLayout["app (app) layout.tsx"]
  end

  subgraph Routes["Route handlers under src/app/api"]
    TokenRoutes["settings/tokens GET, POST, DELETE"]
    DataRoutes["data routes (holdings, alerts, notes and others)"]
    CronRoutes["cron routes (authorizeCron)"]
    AdminRoutes["system routes (isAdminUser)"]
  end

  subgraph Core["Identity and policy"]
    Mode["deployment-mode.ts isHosted"]
    UserId["currentUserId.ts getCurrentUserId"]
    Store["tokens/store.ts resolveToken, createToken, revokeToken"]
    Pause["account/lifecycleStore isUserPaused"]
    Admin["auth/admin.ts isAdminUser"]
    Priv["auth/privilegedModes.ts canUsePrivilegedModes"]
    Secrets["security/secrets.ts bearerMatches"]
    Routes2["routes.ts APP_PAGE_SEGMENTS"]
  end

  subgraph Ext["External"]
    Clerk["Clerk (sessions, sign-in UI)"]
    Upstash["Upstash Redis (rate limit store)"]
    Mongo[("MongoDB apiTokens")]
  end

  Browser --> Proxy
  Proxy --> HostG
  Proxy --> CSRF
  Proxy --> Mode
  Proxy --> PatGate
  Proxy --> ClerkMW
  ClerkMW --> RL
  ClerkMW --> PausedG
  RL --> Upstash
  ClerkMW --> Clerk
  PausedG --> Pause
  Browser --> SignIn
  SignIn --> AuthLayout
  SignIn --> HCP
  AppLayout --> HCP
  AppLayout --> UserId
  AppLayout --> Pause
  TokenRoutes --> UserId
  DataRoutes --> UserId
  UserId --> Mode
  UserId --> Store
  UserId --> Clerk
  UserId --> Pause
  Store --> Mongo
  CronRoutes --> Secrets
  AdminRoutes --> Admin
  Priv --> Admin
  Admin --> Mode
  Proxy --> Routes2
```

Request path for one protected API call through the proxy:

```mermaid
sequenceDiagram
  autonumber
  participant C as "Client"
  participant P as "proxy.ts"
  participant CS as "csrf.ts"
  participant PG as "pat.ts checkPatRequest"
  participant CK as "Clerk middleware and auth()"
  participant RL as "rateLimit.ts"
  participant PZ as "pausedGate.ts refusePaused"
  participant H as "Route handler"
  participant GU as "getCurrentUserId"
  participant DB as "MongoDB apiTokens"

  C->>P: "GET or POST /api/... (with Cookie or Bearer)"
  alt "self-host and Host not on the allow list"
    P-->>C: "403 Unrecognised Host"
  end
  P->>CS: "isCrossSiteWrite (method, Origin, Host, Sec-Fetch-Site)"
  alt "state-changing and cross-site"
    P-->>C: "403 Cross-site request blocked"
  end
  alt "not hosted"
    P-->>H: "NextResponse.next (no auth, no limit)"
  else "hosted"
    P->>PG: "checkPatRequest (no database)"
    alt "bearer mm_pat_ and not GET or HEAD on a listed route"
      P-->>C: "403 with a fixed message"
    end
    alt "default tier and not exempt"
      P->>CK: "auth() for the Clerk user id"
      opt "bearer is a well-formed PAT"
        P->>RL: "IP guard at signed-in rate (pip key, IPv6 by /64)"
      end
      P->>RL: "checkRateLimit default (token key or user id or IP)"
      alt "budget spent"
        RL-->>C: "429 with Retry-After"
      end
      P->>PZ: "paused check for writes and AI routes"
      alt "account paused"
        PZ-->>C: "423 paused"
      end
      alt "account state unreadable"
        PZ-->>C: "503 fail closed"
      end
      P-->>H: "NextResponse.next with RateLimit headers"
    else "exempt (mcp, insights, ai, cron) or page"
      opt "bearer is a well-formed PAT on an exempt route"
        P->>RL: "IP guard at signed-in rate (added in #775)"
      end
      P->>PZ: "paused check for writes and AI routes"
      P->>CK: "page: auth.protect() when the path is a protected page"
      P-->>H: "pass through"
    end
  end
  H->>GU: "getCurrentUserId(allowPat, default false)"
  alt "bearer mm_pat_ and the handler passes allowPat true"
    GU->>DB: "resolveToken (hash lookup, best effort lastUsedAt)"
    GU->>GU: "isUserPaused check"
    GU-->>H: "owner id, or null when unknown, revoked, expired or paused"
  else "any other request"
    GU->>CK: "auth() session"
    GU-->>H: "Clerk user id or null"
  end
  alt "null"
    H-->>C: "401 Not authenticated"
  else "user id"
    H-->>C: "200 or 201 with { success, data }"
  end
```

Note on the diagram: the proxy does not call `auth.protect()` for `/api/*` paths. API routes answer 401 themselves when `getCurrentUserId()` returns `null`. Only page paths get the redirect to sign-in.

Token lifecycle. The plaintext exists only in the create response.

```mermaid
sequenceDiagram
  autonumber
  participant U as "User (browser session)"
  participant R as "POST /api/settings/tokens"
  participant PAT as "pat.ts generateToken, hashToken"
  participant S as "tokens/store.ts"
  participant DB as "MongoDB apiTokens"
  participant X as "Script (bearer)"
  participant G as "getCurrentUserId"

  U->>R: "{ name, scope, expiry }"
  R->>R: "getCurrentUserId({ allowPat: false }) must be a browser session"
  R->>S: "createToken(userId, input)"
  S->>DB: "count live tokens for user (cap 10)"
  S->>PAT: "generateToken(scope, 32 random bytes)"
  S->>PAT: "hashToken: SHA-256 hex"
  S->>DB: "insert { userId, name, scope, prefix, hash, expiresAt, lastUsedAt null, revokedAt null }"
  S->>DB: "recount, remove the new row if over the cap"
  S-->>R: "plaintext token and view (no hash)"
  R-->>U: "201 with token, shown once"
  Note over U,R: "The plaintext is not stored and cannot be read again"
  X->>G: "request with Bearer mm_pat_..."
  G->>S: "resolveToken(token)"
  S->>DB: "findOne by hash"
  S->>S: "isUsable: not revoked and not expired"
  S->>DB: "update lastUsedAt at most every 5 minutes (errors ignored)"
  S-->>G: "owner id"
  G-->>X: "owner id, or null (401 in the route)"
  U->>R: "DELETE /api/settings/tokens/{id}"
  R->>S: "revokeToken(userId, id)"
  S->>DB: "set revokedAt where owner matches and not already revoked"
  S-->>U: "200 revoked, or 404"
```

Token status, as shown in the list (`statusOf` in `src/lib/tokens/store.ts`):

```mermaid
stateDiagram-v2
  [*] --> active : "create"
  active --> expired : "expiresAt passes"
  active --> revoked : "DELETE by owner"
  expired --> [*]
  revoked --> [*]
```

Hosted versus self-host gate (the single switch is `isHosted()` in `src/lib/deployment-mode.ts`):

```mermaid
flowchart TD
  Env{"NEXT_PUBLIC_DEPLOYMENT_MODE equals hosted?"}
  Env -->|"no (default)"| SH["Self-host: proxy passes everything, getCurrentUserId returns local, no rate limit, /sign-in and /sign-up redirect to /dashboard"]
  Env -->|"yes"| HO["Hosted: clerkMiddleware, page protection, PAT check, rate limit, Clerk UI"]
  HO --> Clerk["Clerk session via auth()"]
  HO --> PAT["PAT via bearer, resolved in the database"]
```

## 5. Domain rules

### 5.1 Route protection

| Surface | Routes | Browser (Clerk session) | Personal access token | Rule and source |
| --- | --- | --- | --- | --- |
| Public pages | `/`, `/privacy`, `/terms`, `/status`, `/changelog`, `/unsubscribe`, `/sign-in`, `/sign-up` (hosted) | Open | Not applicable | Not in the proxy matcher, so no Clerk middleware. Sign-in and sign-up redirect to `/dashboard` when self-hosted. |
| Protected pages | `/dashboard`, `/portfolio`, `/markets`, `/screener`, `/funds`, `/ipos`, `/news`, `/research`, `/agents`, `/notes`, `/alerts`, `/mitra`, `/mitra-activity`, `/advisor`, `/settings`, `/system`, `/stock`, `/index`, `/api-docs`, `/onboarding` | Clerk `auth.protect()` (redirect to sign-in) | Not applicable | `isProtectedRoute` in `src/proxy.ts`. A test in `src/lib/routes.test.ts` checks that every `(app)` folder is registered. |
| Data API | `/api/*` except the exempt list below | Clerk session cookie | `GET`/`HEAD` on the listed routes only (section 5.2) | Handler calls `getCurrentUserId()`. No `auth.protect()` for API paths. Unknown caller gets 401 from the handler. A paused account gets 423 on writes from the proxy (#771); reads stay open. |
| MCP | `/api/mcp*` | Not used | Not used | Anonymous and public by design. Exempt from the default tier and from CSRF. Uses the `mcp` tier. |
| Insights and AI | `/api/insights*`, `/api/ai*` | Clerk session | Refused (403) | Exempt from the default tier. Use the `ai` tier inside the handler (section 5.3). Refused with 423 for a paused account, whatever the method (#771). |
| Cron | `/api/cron*` | Not used | Refused by the proxy (not listed) | Bearer `CRON_SECRET` via `authorizeCron` (section 5.4). |
| Settings and token management | `/api/settings/*` | Clerk session | Refused (not listed) | A handler refuses a token unless it opts in, so these stay closed even if the proxy rule changes. |
| Operator | everything under `/api/system` (logs, revalidate, users, costs, emails) | Admin only | Refused (not listed) | Admin check in each handler. |
| Advisor | `/api/advisor*` | Clerk session | Refused (not listed) | Mitra Advisor is local-only by ADR 0035 and admin-only on hosted by ADR 0070. |

Exempt from the default `/api/*` rate limit, by the proxy's `isRateLimitExempt` list: `/api/mcp`, `/api/insights`, `/api/ai`, `/api/cron`. A well-formed PAT on those routes still gets the IP pre-guard at the signed-in budget before any database lookup (#775).

### 5.2 Personal access token rules

| Rule | Value | Source |
| --- | --- | --- |
| Format | `mm_pat_r_<43 base64url characters>` (32 random bytes). Tokens made before ADR 0119 may carry `w`; they behave the same. | `TOKEN_PREFIX`, `TOKEN_RE`, `generateToken` in `src/lib/tokens/pat.ts` |
| Storage | SHA-256 hex hash only. The first 13 characters are kept as a display `prefix`. | `hashToken`, `PREFIX_LENGTH` in `src/lib/tokens/store.ts` |
| Scope | Read only. `write` is refused at creation (422). | `createTokenSchema` |
| Expiry | `never`, `30d`, `90d` or `365d`. Default `90d` when omitted. | `createTokenSchema` |
| Active cap | 10 per user, counted with `countDocuments` (revoked and expired tokens do not count). Re-checked after insert. | `MAX_ACTIVE_TOKENS`, `createToken` |
| Name | 1 to 60 characters after trimming. | `createTokenSchema` |
| Revocation | Immediate. Owner only. | `revokeToken` |
| Where a token is refused | Anything but `GET`/`HEAD` on a listed route, non-`/api` paths included (403). Malformed or unknown token (401 from the route, never a browser fallback). Revoked or expired token (401). Owner paused (401, from `getCurrentUserId`, not the 423 of the proxy). | `checkPatRequest`, `getCurrentUserId` |
| Routes that accept a token | Holdings, watchlists, wishlists, alerts, notes, notifications, tax, cash, bullion, journal, conviction, what-if scenarios, and the public stock, screener, fund, news, market and status routes. Full table in [ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md). | `PAT_SESSION_ROUTES`, `PAT_PUBLIC_ROUTES` in `src/lib/tokens/patPolicy.ts` |
| Path matching | The raw path, split on `/`. Nothing is decoded, lower-cased or collapsed, so an unusual spelling matches nothing and is refused. A trailing slash is allowed; dot segments are not. | `isPatReadRoute` |
| `lastUsedAt` | Written at most every 5 minutes. A failed write is ignored. | `LAST_USED_REFRESH_MS` |

### 5.3 Rate-limit tiers

Applies only in hosted mode with Upstash credentials set. Budgets are per 60-second sliding window, from `TIERS` in `src/lib/rateLimit.ts`. The source comment says the numbers are a starting point.

| Tier | Signed-in budget | Anonymous budget (by IP) | Where it applies |
| --- | --- | --- | --- |
| `default` | 120 | 30 | Proxy, for every `/api/*` route not in the exempt list. Key: `u:<userId>`, else `ip:<ip>`. PAT key: `pat:<first 16 hex of token hash>`. |
| `ai` | 15 | 6 | `withRateLimit(…, 'ai')` or `checkRateLimit` in token-spending handlers, for example `/api/ai/chat`, `/api/insights/*`, `/api/research*`, `/api/analysts/*`, `/api/portfolio-import/*`, `/api/mitra/conversations/*` messages and title, `/api/mitra/files`, `/api/settings/ai/*`, `/api/onboarding`. The list is from a search of call sites; the tier argument of each handler was not re-checked. |
| `mcp` | 120 | 60 | `withRateLimit(…, 'mcp')` in `/api/mcp`. |
| `testEmail` | 3 per 60 minutes | 1 per 60 minutes | `withRateLimit(…, 'testEmail')` on `POST /api/analysts/dispatch`, the "send test" email, since each request sends a real email (#775). |

Other rules:

- For a well-formed PAT on a default-tier route, the proxy first checks the caller's IP at the signed-in budget (key `pip:<ip>`). Only then does it check the per-token bucket. This stops random token strings from getting free buckets or free database lookups.
- The IP comes from the platform headers (`x-vercel-forwarded-for`, then `x-real-ip`) only when the process runs on Vercel (`VERCEL` is set). Elsewhere it is the last `x-forwarded-for` hop, because a client can only prepend to that header (#763). Otherwise `unknown-ip`.
- IPv6 callers are keyed by their /64 prefix, and an IPv4-mapped address keeps its IPv4 key (#775). One provider gives a whole /64, so a per-address key would give a fresh budget per address.
- Over budget: `429` with `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`.
- Limiter or store error: fail open (request allowed), with one System-log warning per process (`source: rate-limit`, added in #664).

### 5.4 Cross-site (CSRF) rule

`isCrossSiteWrite` in `src/lib/security/csrf.ts`, applied in `proxy.ts` to every `/api/*` route except `/api/mcp`, in both modes:

- Safe methods (GET, HEAD, OPTIONS) are never blocked.
- A write is blocked when `Sec-Fetch-Site` is `cross-site` or `same-site`. This includes sibling subdomains.
- Otherwise, a write with an `Origin` header is blocked when the Origin host differs from the request `Host` (port included) or when the Origin cannot be parsed.
- A write with neither header is allowed. The rule's comment says these are non-browser clients (curl, SDKs, cron), which are then checked by their own bearer or session.

Response: `403 { success: false, data: null, error: 'Cross-site request blocked' }`.

In self-host mode `proxy.ts` first refuses a `Host` it does not know (`security/hostGuard.ts`, [ADR 0117](../decisions/0117-self-host-host-allow-list.md)), because this comparison cannot see DNS rebinding.

### 5.5 Cron authorisation

`authorizeCron` in `src/lib/security/cronAuth.ts`. The bearer must equal `CRON_SECRET` (constant-time comparison through `bearerMatches` in `src/lib/security/secrets.ts`). If the secret is unset, the answer is `503`. There is no development bypass. Ten route files use it.

### 5.6 Admin and privileged modes

- `isAdminUser(userId)` in `src/lib/auth/admin.ts`. Self-host: any user id is admin (there is one operator). Hosted: only an exact match in the comma-separated `ADMIN_USER_IDS`. Empty or unset means nobody is admin.
- `canUsePrivilegedModes(userId)` in `src/lib/auth/privilegedModes.ts` is `isAdminUser` for the opt-in modes that can give investment-style verdicts: Unrestricted Mitra and Mitra Advisor. The id must come from the server session. The preferences route (`src/app/api/settings/preferences/route.ts`) answers 403 when a non-admin turns on unrestricted mode. The Mitra message route chooses the prompt mode from the same check.
- The Settings page receives `isAdmin` from `isAdminUser(userId)` to decide which admin panels to show.

## 6. API reference

Checked against `public/openapi.json` (paths and `security` fields read from the file). All three token operations use `cookieAuth` (the Clerk `__session` cookie) only. A token cannot call them.

| Method and path | Purpose | Auth | Responses (openapi) | Code responses |
| --- | --- | --- | --- | --- |
| `GET /api/settings/tokens` | List the caller's tokens. Never returns a token or hash. | Browser session | 200 (`{ success, data: { enabled, tokens[] } }`), 401 | Also 200 with `enabled: false` in self-host. Sends `Cache-Control: no-store`. Code can return 500 `Could not load your tokens`, which is not in the openapi. |
| `POST /api/settings/tokens` | Create a token. Body `{ name, scope, expiry? }`. The plaintext `token` is in the 201 response only. | Browser session | 201, 400, 401, 409, 422 | 500 `Could not create the token` is not in the openapi. 400 is returned in self-host mode. |
| `DELETE /api/settings/tokens/{id}` | Revoke one token owned by the caller. | Browser session | 200, 401, 404 | 400 in self-host mode and 500 on error are returned by code but not listed in the openapi. |

Response envelope: `{ success, data }` on success and `{ success: false, error }` on failure, as in the other routes. A 409 means the 10-token cap was reached.

Authentication endpoints: MarketMitra exposes none of its own. Sign-in, sign-up, sessions and the Clerk proxy path `/__clerk/*` (in the proxy matcher) belong to Clerk. The app pages `/sign-in` and `/sign-up` are UI only.

Bearer scheme: the openapi `bearerAuth` scheme (`mm_pat_r_…`) is attached only to the `GET` operations on the owner's data that a token can read ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)); a test keeps the two in step.

## 7. Data model

Collection `apiTokens` (`TokenDoc` in `src/lib/tokens/store.ts`):

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | ObjectId | Returned as the token `id`. |
| `userId` | string | Owner, a Clerk user id. Every query filters on it. |
| `name` | string | 1 to 60 characters. |
| `scope` | `read` or `write` | Also encoded in the token prefix. |
| `prefix` | string | First 13 characters of the token. Not secret. |
| `hash` | string | SHA-256 hex of the full token. Never returned by the API. |
| `createdAt` | Date | |
| `expiresAt` | Date or null | `null` for `never`. |
| `lastUsedAt` | Date or null | Refreshed at most every 5 minutes. |
| `revokedAt` | Date or null | Set on revoke. Rows are not deleted, except one that loses a parallel-create race. |

Indexes, created once per process (on the create path and, since #664, on the lookup path too) by `ensureIndexesOnce`: unique `{ hash: 1 }` (`hash_unique`) and `{ userId: 1, createdAt: -1 }` (`user_created`). A failure is logged and retried on the next create.

No other collection is written by this area. Pause state for an account is read from the lifecycle store (`src/lib/account/lifecycleStore.ts`), which is covered by the account page.

## 8. External dependencies and channels

| Dependency | Use | Notes |
| --- | --- | --- |
| Clerk (`@clerk/nextjs`, `@clerk/nextjs/server`) | Sign-in and sign-up UI, sessions (`auth()`), `clerkMiddleware`, `auth.protect()`, `ClerkProvider` | Hosted only. ADR 0005. The Clerk dashboard settings (for example session policy, MFA) are not in this repo. |
| Upstash Redis (`@upstash/ratelimit`, `@upstash/redis`) | Sliding-window rate limits and the health ping | Only when REST credentials are set. |
| MongoDB (`getDb` from `src/lib/mongodb`) | `apiTokens` collection, lifecycle reads | Same database as the rest of the app. |
| Node `crypto` | Random bytes, SHA-256, constant-time compare | No external call. |
| `zod` | Body validation for token creation | |
| `undici` and `node:dns` | Outbound URL checks in `src/lib/security/outbound.ts` (user-supplied webhooks) | Not an auth feature, but it sits in the same security folder. See section 11. |

No auth call reaches a third party other than Clerk and Upstash.

## 9. Configuration

Names only. Values are never written in docs.

| Variable | Used by | Effect |
| --- | --- | --- |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `isHosted()`, `next.config.ts` | `hosted` turns on Clerk, page protection, PAT and rate limits. Unset or any other value is self-host. A Vercel build with any other value fails (`hostedBuildProblem`). |
| `ALLOW_SELFHOST_ON_VERCEL` | `next.config.ts` | `1` lets a Vercel build run in self-host mode on purpose. |
| `ADMIN_USER_IDS` | `isAdminUser` | Comma-separated Clerk user ids. Hosted admin list. Empty means no admins. |
| `CRON_SECRET` | `authorizeCron` | Bearer for cron routes. Unset makes cron routes return 503. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | `rateLimit.ts` | Upstash REST credentials (Vercel integration names). |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `rateLimit.ts` | Upstash REST credentials (native names). Either pair enables limits. |
| `SELF_HOST_ALLOWED_HOSTS` | `isAllowedSelfHostName` in `security/hostGuard.ts` | Self-host only. Extra host names the app answers to, comma separated (#764). `NEXT_PUBLIC_APP_URL`'s host is always allowed too. |
| `NEXT_PUBLIC_APP_URL` | `hostGuard.ts` | Also allowed as a self-host name (#764). |
| `ADVISOR_MODE` | `src/lib/advisor/flag.ts` | Advisor feature flag. Combined with the admin check. Not an auth switch. |
| Clerk keys | Read by the Clerk SDK | Names were not checked in this pass (`process.env` reads in the scanned folders did not include them). |

Changing any of these needs a redeploy. Values for hosted deployments are set in Vercel, not in this repo.

## 10. Hosted vs self-host behaviour

| Behaviour | Hosted (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`) | Self-host (unset or other) |
| --- | --- | --- |
| Current user | Clerk user id, or PAT owner | Fixed id `local` (`getCurrentUserId`) |
| Proxy | Clerk middleware, page protection, PAT check, rate limits, paused-account refusal | Host allow list (#764) and CSRF check only; everything else passes |
| Sign-in and sign-up pages | Clerk widgets | Redirect to `/dashboard` |
| Clerk provider | Mounted on app, sign-in and sign-up layouts | Not mounted (children rendered as-is) |
| Personal access tokens | Create, list, revoke; used for the data API | List returns `enabled: false`; create and revoke return 400 |
| Rate limits | Upstash if configured; otherwise no-op | No-op (no Upstash in the self-host path, and the proxy skips it) |
| Admin | `ADMIN_USER_IDS` only | Everyone is admin (single operator) |
| Unrestricted Mitra and Advisor | Admin users only | Available (local operator) |
| Account lifecycle gate | Applies (page gate and API write refusal) | Not applicable (the app layout checks `isHosted()` first) |

## 11. Security and privacy

- Unknown bearer tokens are rejected with 401 and never fall back to a Clerk session. A PAT on a page path is refused.
- Token plaintext is shown once. Only the SHA-256 hash is stored. The hash is never returned by any route. Logs record the token id and scope, never the secret (`createToken`, `revokeToken` log calls).
- Tokens are 256-bit random values. The hash is fast on purpose, because there is nothing to brute-force (ADR 0053).
- The proxy's token check needs no database, and it refuses every route that is not listed, so a random string cannot cost a lookup on the AI or MCP routes.
- Token management is reachable only from a browser session. A stolen token cannot create or list tokens.
- Constant-time comparison for `CRON_SECRET` (`bearerMatches`, `secretsEqual`), with both sides hashed first so length does not leak.
- Cron routes fail closed: no secret means 503, and the comment says there is no development bypass.
- CSRF check in both modes, so self-host also gets it.
- Admin routes and pages return 403 or 404 to non-admins. The System pages return 404 so their existence is not advertised.
- Self-host Host allow list (#764, ADR 0117): an IP address, `localhost`, `*.localhost`, `*.local`, the host of `NEXT_PUBLIC_APP_URL` and `SELF_HOST_ALLOWED_HOSTS` pass. Any other name gets 403 until listed. Not applied on Vercel or in hosted mode.
- Paused accounts (#771, ADR 0120): API writes get 423 from the proxy, and so do `/api/ai*` and `/api/insights*` for any method. The account, export, unsubscribe, MCP and cron routes stay open. If the account state cannot be read, the request is refused with 503.
- Privileged AI modes come from the server session, never from a request body.
- `src/lib/security/outbound.ts` blocks user-supplied URLs that resolve to private or metadata addresses, checks the socket address to defeat DNS rebinding, and allows plain http and private targets only in self-host mode (per its comment). Its tests are in `outbound.test.ts`. The outbound check was not re-read for this page beyond its header and the IPv4 range rules.
- `src/lib/security/safeHref.ts` allows only http and https links in untrusted content.
- Personal data: MarketMitra stores the token name and timestamps, and the Clerk user id as owner. No email or name is stored in `apiTokens`.

## 12. Failure modes and degradation

| Failure | What happens (from code) | Status |
| --- | --- | --- |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` unset or mistyped on a Vercel build | The build fails with an explanation (`hostedBuildProblem`, #664). Before, the app went live in self-host mode: no login, everyone the local admin. | Handled. A non-Vercel host is still not checked. |
| Clerk unavailable | `auth()` in `getCurrentUserId` has no catch, so the caller throws. The app layout catches and renders with `null`. Page protection depends on Clerk middleware. Behaviour under a real Clerk outage was not tested. | Open question. |
| Upstash missing or wrong | `rateLimitEnabled` is false, so every request passes (nothing is logged for a missing config; a store error now logs once per process). A limiter error also fails open. `pingRedis` throws when the store is unreachable or unconfigured; its callers (the status health check) were not read. | By design (ADR 0019). |
| Upstash slow or down during a request | `checkRateLimit` catches the error and passes the request. | Fail open, by design. |
| `CRON_SECRET` missing | Cron routes return 503. | Fail closed. |
| `ADMIN_USER_IDS` missing | Nobody is admin on hosted. Admin pages return 404 and admin routes return 403. | Fail closed. |
| MongoDB unavailable during token create | Logged as `Token create failed`, 500 to the caller. | Handled. |
| MongoDB unavailable during token lookup | `resolveToken` throws. `getCurrentUserId` does not catch it, so the route fails with an error, not a clean 401. | Open question. |
| Index creation fails | Logged as a warning and retried on the next create. Token creation still runs. | Handled. |
| Parallel creates pass the cap check | Recount after insert removes the extra row and returns 409. | Handled. |
| `lastUsedAt` write fails | Ignored. The request still succeeds. | Handled. |
| Account paused or pending deletion | A token resolves to `null` (401) in `getCurrentUserId`. A browser session's API writes and AI routes get 423 from the proxy, and reads stay open (#771). If the state cannot be read, the proxy answers 503 for those requests. The app layout shows the account gate. | Covered by unit tests (`pausedGate.test.ts`, `proxyPaused.test.ts`). Not checked in a browser or against production. |
| Self-host opened under a name not on the allow list | 403 `Unrecognised Host` with a message naming `SELF_HOST_ALLOWED_HOSTS` (#764). | Handled. Not applied on Vercel. |
| Rate-limit key for an IPv6 caller | Keyed by /64, so one provider block shares one budget (#775). | Handled. |
| Clerk session cookie forged | `__client_uat` only drives a UI hint. Server checks use `auth()`. | By design. |

Open questions (not resolved from the code read):

1. **Unthrottled token lookups on exempt routes.** Closed by ADR 0119: the proxy refuses a token on those routes before any lookup.
2. **OpenAPI conflict.** Closed: `/api/cron/advisor-review` is now labelled `cronBearer`.
3. **Admin check on `POST /api/system/emails/test`.** Confirmed in the review: the handler returns 403 for a non-admin.
4. **Root layout.** ADR 0010 says `src/app/layout.tsx` mounts `ClerkProvider`. This page did not read the root layout. The current code mounts `HostedClerkProvider` in the (app), sign-in and sign-up layouts.
5. **Clerk session check on API.** The proxy calls `auth()` on default-tier API requests but does not enforce it. Handlers do. Since #664 `src/app/api/apiGuard.test.ts` fails when a route file has no guard and is not in its short public list.
6. **Clerk outage behaviour** (section 12, first table) is untested.
7. **Browser API calls for a paused account.** Answered by #771: writes and AI routes are refused with 423, reads stay open (unit tests only; not checked in a browser).
8. **Token list response on the error path.** Code returns 500 for a failed list. The openapi does not list 500, and the DELETE and POST responses differ slightly from the openapi (section 6).
9. **Clerk account settings.** Session lifetime, MFA and sign-up policy live in Clerk, outside this repo. They are not described here.

## 13. Testing

Tests next to the code (names read from the files; all are unit tests, none run for this page):

| File | What it covers |
| --- | --- |
| `src/lib/currentUserId.test.ts` | Self-host `local` id, Clerk fallback, token resolution, opt-out routes, unknown token never falls through, paused account refused, browser session left alone |
| `src/lib/rateLimit.test.ts` | Disabled path passes, anonymous and signed-in keys, 429 with `Retry-After`, headers, fail-open on limiter error |
| `src/lib/routes.test.ts` | Every `(app)` folder is registered for protection and redirects; `/dashboard` home; `/api` untouched; matcher is a static literal and protects `/dashboard`, every app page and `/api-docs` |
| `src/lib/security/csrf.test.ts` | Safe methods, same-origin, cross-site via Origin and `Sec-Fetch-Site`, non-browser clients, bad Origin, host with port |
| `src/lib/security/cronAuth.test.ts` | Right secret, missing or wrong secret, no secret fails closed, Host header cannot bypass |
| `src/lib/security/hostGuard.test.ts`, `proxyHost.test.ts` | Self-host Host allow list (#764): names, IP addresses, configured names, hosted and Vercel left alone |
| `src/lib/account/pausedGate.test.ts`, `proxyPaused.test.ts` | Paused-account refusal for writes and AI routes, reads and open routes, 503 on unreadable state (#771) |
| `src/lib/security/proxyTokenGuard.test.ts` | Proxy token guard, including the IP pre-guard on exempt routes (#775) |
| `src/lib/security/secrets.test.ts` | Constant-time equality, bearer matching, unset secret never matches |
| `src/lib/security/outbound.test.ts` | Outbound URL rules (not read in detail for this page) |
| `src/lib/tokens/pat.test.ts` | Generation and entropy, hash and scope prefix, bearer parsing, scope methods, blocked paths |
| `src/lib/tokens/store.test.ts` | Index creation once, plaintext once, expiry, cap, parallel-create back-out, list and revoke ownership, logs without secret |
| `src/lib/tokens/display.test.ts` | Expiry, last-used and scope labels |
| `src/app/api/settings/tokens/route.test.ts` | 401 without user, list and no-store, self-host `enabled: false`, create 201, 422, 400 in self-host, 409 at cap, delete 200, 404, 401 |
| `src/lib/auth/admin.test.ts` | Self-host admin, hosted allowlist, closed by default, exact match, missing user |
| `src/lib/auth/accounts.test.ts` | Single-session state, display name fallback, active sessions, current first, no mutation |
| `src/lib/auth/clientSession.test.ts` | `__client_uat` parsing, signed-out zero, suffixed names, unrelated cookies ignored |
| `src/lib/system/sharedData.test.ts` | Who may write status history, hosted and local data kept apart |

Gaps (from the file list):

- `src/proxy.ts` has partial behavioural tests since #775 (`proxyTokenGuard.test.ts`, `proxyPaused.test.ts`, `proxyHost.test.ts`). No single test covers the whole order of CSRF, PAT, rate limit, paused check and Clerk wiring. `routes.test.ts` covers only the matcher list.
- `apiGuard.test.ts` (#664) checks that every API route has a guard. `patPolicy.test.ts` checks every documented operation against the token list and that only the listed `GET` handlers opt in. `deploymentGuard.test.ts` covers the build guard.
- No test for `HostedClerkProvider`, the sign-in and sign-up pages, or the `(app)` layout gate.
- No test that `public/openapi.json` token paths match the route handlers. The openapi test (if any) was not read.
- No end-to-end test (Playwright) of sign-in or token use. The project rules require E2E for critical flows.
- No test for the exempt-route token lookup in open question 1.

## 14. Related ADRs and archive

- ADRs: [0005](../decisions/0005-clerk-auth.md), [0010](../decisions/0010-deployment-mode-gate.md), [0019](../decisions/0019-phase-9-api-surface-mcp-rate-limiting.md), [0032](../decisions/0032-security-hardening-pass.md), [0053](../decisions/0053-personal-access-tokens.md), [0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md), [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md), [0035](../decisions/0035-mitra-advisor.md), [0054](../decisions/0054-unrestricted-mitra-local-only.md).
- ADR conflicts with code (code is treated as the truth here):
  - ADR 0010 names `DEPLOYMENT_MODE`. The code and `AGENTS.md` use `NEXT_PUBLIC_DEPLOYMENT_MODE`.
  - ADR 0010 says `src/app/layout.tsx` mounts `ClerkProvider` and that `/dashboard` is middleware-protected. The code uses `HostedClerkProvider` in nested layouts and `src/proxy.ts` protects a list of routes.
  - ADR 0053 describes the proxy gate with `checkPatRequest` and the database check in `getCurrentUserId`. The code matches.
  - ADR 0070 describes the admin-only hosted rule. The code matches (`isAdminUser`, `canUsePrivilegedModes`).
- Account lifecycle (deactivate, deletion grace period, account purge cron `/api/cron/account-purge`, the account gate page): see [`account-lifecycle.md`](./account-lifecycle.md). The parts used here are `isUserPaused` in `getCurrentUserId`, the proxy's `refusePaused`, and `getLifecycle` in the app layout.
- ADR 0117 (self-host Host allow list) and ADR 0120 (paused accounts cannot write or use AI) are the decisions behind sections 5.4 and 12.
- Archive: `docs/archive/` was not searched for this page.
- Related pages: [`../CODEMAP.md`](../CODEMAP.md) (where files live), [`../architecture.md`](../architecture.md), [`../api-surface.md`](../api-surface.md).

## 15. Review log

Reviewed 2026-12-24 by five read-only reviewers (code, security, design, senior developer, optimizer). Every finding was checked at its line before a decision.

### Decisions

| # | Finding (reviewer) | Verified | Decision | Where |
| --- | --- | --- | --- | --- |
| 1 | The hosted gate fails open: an unset or mistyped `NEXT_PUBLIC_DEPLOYMENT_MODE` on a production build makes everyone the local admin (security, senior dev) | Yes (`deployment-mode.ts:5`, `admin.ts:19`, `proxy.ts` self-host path) | **Fixed**: a Vercel build outside hosted mode fails (`hostedBuildProblem`, tested) | commit e8a02b3 |
| 2 | Token policy is default-allow; `/api/system` mostly open to an admin token, e.g. `emails/test` (security, senior dev) | Yes | **Fixed** for `/api/system` (whole tree blocked, tested, openapi text) | commit e8a02b3 |
| 3 | Same default-allow for `/api/mitra/*`, `/api/ai/chat`, `/api/notifications` (security) | Yes, but openapi documents them as token-reachable | New issue (a product decision, needs ADR 0053 amendment) | [#665](https://github.com/AnkushGitRepo/marketmitra/issues/665) |
| 4 | API auth is by convention; a new route that forgets the guard is public (code, senior dev) | Yes; today every route is guarded | **Fixed**: a test walks all route files (`apiGuard.test.ts`). Shared `requireUser` helper and auth-failure logging go to #671 | commit e8a02b3 |
| 5 | Six cron routes have their own `authorize()` open outside production (senior dev) | Yes | New issue | [#666](https://github.com/AnkushGitRepo/marketmitra/issues/666) |
| 6 | Self-host never validates Host, so DNS rebinding can read a local install (security) | Yes | **Fixed** in #764 (ADR 0117, closes #667) | #764 |
| 7 | Repeated user and token lookups, uncached lifecycle read, serial layout reads, proxy double work (optimizer, senior dev) | Yes | **Fixed**: layout reads in parallel, token index ensured on lookup. Rest to a new issue | commit e8a02b3, [#668](https://github.com/AnkushGitRepo/marketmitra/issues/668) |
| 8 | `proxy.ts` has no behavioural test; three route lists can drift (code, senior dev) | Yes | Partly fixed in #775 (proxy token guard test); route-list drift and the rest stay in the issue | [#669](https://github.com/AnkushGitRepo/marketmitra/issues/669) |
| 9 | Rate limiter fails open silently; trusts spoofable IP headers (code, security, senior dev) | Yes | **Fixed**: logs once per process (e8a02b3). Header trust fixed in #763 (headers read only on Vercel) and IPv6 keys by /64 in #775. Status page now reports `degraded` ("Rate limiting is off") when hosted has no Upstash credentials (#670) | e8a02b3, #763, #775, #670 |
| 10 | Token cap loads every document and the unique index is only ensured on create (code, optimizer) | Yes | **Fixed** (`countDocuments`, ensure on lookup, store test updated) | commit e8a02b3 |
| 11 | Token 422 returns raw Zod JSON (code) | Yes | **Fixed** | commit e8a02b3 |
| 12 | Carousel cannot be stopped; no reduced-motion handling for the timer; no aria; dots under 24px (design) | Yes | **Fixed** | commit 7a606cc |
| 13 | Token list says "No tokens yet" after a failed load; silent copy failure; copy not announced (design) | Yes | **Fixed** | commit 7a606cc |
| 14 | `never` expiry without step-up; paused account's browser session still calls APIs; Teredo; auth failures unlogged; inconsistent error shape (security, senior dev) | Yes | Paused-session part **fixed** in #771 (423 for writes and AI routes). Teredo and other special-use IPv6 ranges (`2001::/32`, `2001:2::/48`, `2001:10::/28`, `2001:20::/28`, `64:ff9b:1::/48`, `100::/64`, `fec0::/10`, `::/96`) blocked in `outbound.ts` (#671). Expiry/step-up, auth-failure logging and error shape stay open | #771, [#671](https://github.com/AnkushGitRepo/marketmitra/issues/671) |
| 15 | Clerk load failure and DB outage states, `error.tsx`, tokens, sample-data label, skip link, framer-motion weight (design, optimizer) | Yes | New issue | [#672](https://github.com/AnkushGitRepo/marketmitra/issues/672) |
| 16 | Redirect a hosted visitor without a user in the app layout (security) | Partly: the proxy already protects pages; a redirect could loop if Clerk fails | Deferred into #669 with the loop risk noted | [#669](https://github.com/AnkushGitRepo/marketmitra/issues/669) |
| 17 | Unsubscribe HMAC falls back to `CRON_SECRET` (alerts review) | Already tracked | Stays in #661 | [#661](https://github.com/AnkushGitRepo/marketmitra/issues/661) |
| 18 | `lastUsedAt` write awaited on the request path (code, optimizer) | Yes, but it runs at most every 5 minutes per token, and `after()` is not available outside a request scope | Deferred into #668 | [#668](https://github.com/AnkushGitRepo/marketmitra/issues/668) |

Rejected outright: none. Two security checks found nothing: no IDOR (every token query is scoped by `userId`), and the token format and storage are sound (32 random bytes, SHA-256 hash, never returned, path normalisation fails closed).

### Outcome

- Fixes: 11 items, with tests where logic changed (4,597 tests pass; lint and typecheck clean).
- Follow-ups: #665 to #672.
- Later fixes on this page (not in the table above): #764 (finding 6), #771 (paused browser session), #775 (exempt-route token pre-guard and IPv6 /64 keys, open question 1 above). Tests for these were run by the authors; this page did not re-run them.
- To confirm after the maintainer deploys (not verified yet): the next production build still succeeds with `NEXT_PUBLIC_DEPLOYMENT_MODE=hosted` (the new guard reads it); a read or write token now gets 403 on `/api/system/users`; the carousel Pause button and reduced-motion behaviour on `/sign-in`; and a System-log warning appears only if the rate-limit store fails. From #764 and #771: a self-host opened under an unlisted name gets 403 until `SELF_HOST_ALLOWED_HOSTS` lists it, and a paused account's Settings page still shows the gate with writes refused.

**Update, 2026-12-25 (#665):** row 3 is fixed. Token access is now a listed set of read routes, enforced in the proxy and in `getCurrentUserId` ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)). Not checked against production.

**Update, 2026-12-27 (#669):** row 8 is fixed. `src/proxy.test.ts` adds 11 behavioural unit tests covering every branch of `src/proxy.ts` (self-host Host check, `VERCEL` skip, CSRF refusal, `/api/mcp` exemption, self-host pass-through, PAT denial, PAT IP pre-guard + per-token limit + headers, paused-account refusal on rate-limited and exempt routes, and `auth.protect()`). `src/lib/routes.test.ts` now parses `isProtectedRoute` and `config.matcher` in `src/proxy.ts` and asserts exact bidirectional sync with `APP_PAGE_SEGMENTS`, `dashboard`, `api-docs`, and `onboarding`.

**Update, 2026-12-27 (#668):** `hostedProxy` now checks `patDecision(req)` before calling Clerk `auth()`, so allowed personal access token requests skip the session lookup and browser-only paused check (route handlers still enforce token lookup and pause via `getCurrentUserId`). `getCurrentUserId` now wraps its primitive-boolean resolver in React `cache()` to deduplicate repeated calls within one Server Component render.

**Update, 2026-12-27 (#672, design-kit pass):** added `aria-label="MarketMitra home"` on the `AuthLayout` logo link, marked `FeatureCarousel` visuals `aria-hidden="true"` with a `"Sample illustration — figures shown are examples."` note, bumped both `--text-2xs` rules in `FeatureCarousel.module.css` to `--text-xs` (`12px`), replaced `#eceff2` with `--color-text-on-dark`, and replaced raw `AuthLayout` background gradient stops with `--app-bg-top`/`--app-bg-mid`/`--app-bg-bottom`.

**2026-12-31, #671 (partial).** The proxy's own refusals (unknown Host, cross-site write, token on a closed route) now use the full envelope with `data: null` (`src/lib/http/apiError.ts`). Refused tokens and cross-site writes leave a sampled line in the server log, one per reason per minute on each instance, with the method and the first part of the path and no token, id or address (`src/lib/security/authFailureLog.ts`). It is not written to the System log, because anonymous requests must not drive database writes. Rejected: rewriting the route handlers' 401 answers through a shared helper (they already send one text, `Not authenticated`; only `data: null` differs). Already done: paused sessions (#771) and the IPv6 ranges (#837). Still open: the `never` expiry (a maintainer choice between a 365-day cap and a recent sign-in) and an email to the owner when a token is created (needs an email design). Checked with unit tests only.
