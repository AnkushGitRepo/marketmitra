# Settings, tokens and AI key

## 1. Summary and status table

Settings is the signed-in hub at `/settings`. It has five tabs (Account, AI and Models, Preferences, Alerts and Channels, Data and Privacy) and stores the user's own AI provider keys, preferences, notification channels, email and guardrail switches, and the account lifecycle controls. Three things on this surface need special care, and this page covers them:

- **The BYO AI key.** Up to 25 provider keys per user are stored in `userAiKeys`, encrypted with AES-256-GCM under `SETTINGS_ENC_KEY`. A key is validated with a live provider call before it is saved. The browser never receives a stored key back: only a masked preview.
- **Personal access tokens (ADR 0053, 0119).** Hosted only. A token is `mm_pat_r_<43 chars>`, shown once, stored as a SHA-256 hash, and read-only: it can only `GET` a listed set of data routes. Settings is not on the list, so a token can never read or change the key, the tokens, or the account.
- **Who may use the opt-in unrestricted Mitra mode.** Self-host always. Hosted only for a user id listed in `ADMIN_USER_IDS` (ADR 0070). The check is on the server, against the session id.

Settings pages render on the server with `force-dynamic`. The tabs are client components that call the `/api/settings/*` routes directly. Nothing here calls an external service except the live key checks and model listings (section 8).

| Item | Value |
| --- | --- |
| Owner area | Page: `src/app/(app)/settings/` (`page.tsx`, `SettingsTabs` wiring, `AccountSection.tsx`, `DataAndAboutSections.tsx`, `TokensSection.tsx`, `usePreferenceSaver.ts`, CSS modules). Components: `src/components/settings/` (`SettingsTabs`, `AiPanel`, `AiKeyVaultCard`, `ModelPicker`, `PreferencesPanel`, `ExperiencePanel`, `ShortcutsEditor`, `MemoryPanel`, `DataPanel`, `AlertsSummaryPanel`, `AiUsageNote`). Routes: `src/app/api/settings/` (17 route files, section 6). Key vault: `src/lib/ai/keyVault.ts`, `keyVaultLogic.ts`. Config resolution: `src/lib/ai/userAiConfig.ts`. Model choice: `modelRouter.ts`, `modelRouterLogic.ts`, `modelList.ts`, `modelAvailability.ts`. Providers: `providerCatalog.ts`, `providers.ts`, `inlineKeySetup.ts`. Crypto: `src/lib/crypto.ts`. Tokens: `src/lib/tokens/pat.ts` (pure), `store.ts` (MongoDB), `display.ts`. Preferences: `src/lib/preferences/schema.ts`, `store.ts`. Settings helpers: `src/lib/settings/tabs.ts`, `exportData.ts`, `exportSources.ts`, `confirm.ts`. Account and notification settings: `src/lib/userSettings.ts`. Identity: `src/lib/currentUserId.ts`, `src/lib/auth/admin.ts`, `src/lib/auth/privilegedModes.ts`. Request gate: `src/proxy.ts`. |
| ADRs | [0038](../decisions/0038-settings-and-preferences.md) (settings and preferences), [0050](../decisions/0050-settings-tabbed-hub.md) (tabbed hub, key card, fenced danger zone), [0053](../decisions/0053-personal-access-tokens.md) (personal access tokens), [0092](../decisions/0092-multi-provider-byok-router-and-skills.md) (multi-key BYOK vault and router), [0018](../decisions/0018-ai-insights-scope.md) (AI key handling and the env fallback), [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md) (admin gating on hosted), [0010](../decisions/0010-deployment-mode-gate.md) (deployment mode and the self-host `local` user). Full list in section 14. |
| Issue | [#720](https://github.com/AnkushGitRepo/marketmitra/issues/720) |
| Last reviewed | 2026-12-25, read from code. No database, network, test or environment calls were made. No `.env` file was read. ADR files were identified from their titles and status lines and not read in full. `public/openapi.json` was compared by path and method, and spot-checked for response codes. Live provider behaviour and production data were not inspected. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Tabbed hub with five tabs, `?tab=` and legacy `#anchor` support | Built (`lib/settings/tabs.ts`, `SettingsTabs.tsx`). The server reads only `?tab=`; the hash is read in the browser (`SettingsTabs.tsx:39`). |
| Multi-key AI vault: add, edit, enable, reorder, delete, test, up to 25 keys | Built (`keyVault.ts`, `/api/settings/ai/keys*`). |
| Legacy single-key endpoint `/api/settings/ai` | Built and still live. It writes into the same vault (section 6). |
| Key health: active, cooldown, invalid, disabled, with daily request count | Built (`keyVaultLogic.ts` `deriveKeyStatus`). Cooldown is set on provider rate limits (the setter was not traced). |
| Model picker with live model list and curated fallback | Built (`ModelPicker.tsx`, `/api/settings/ai/models`, `modelList.ts`). |
| Auto model router across keys | Built (`modelRouter.ts`, `modelRouterLogic.ts`). Its behaviour is not traced in this page. |
| Personal access tokens: create once, list, revoke, expiry | Built (hosted only). Read-only. |
| Token lifetime count and last-used stamp | Built. Last-used is written at most every 5 minutes. |
| Account activate, deactivate, schedule deletion, delete | Built (`AccountSection.tsx`, `/api/settings/account`). Lifecycle is covered in [auth-and-hosted-gate.md](./auth-and-hosted-gate.md). |
| Export all data as one JSON download | Built (`/api/settings/export`): every exported registry collection, streamed, 5 per hour (section 5). |
| Notification channels: Slack, Telegram, WhatsApp, custom webhook; test send | Built (`/api/settings/notifications*`). Delivery is covered in [alerts-and-notifications.md](./alerts-and-notifications.md). |
| Email alert switch, opt-in mailings | Built (`/api/settings/email-alerts`, `/api/settings/mailings`). |
| Auto-guardrails switch (ADR 0030) | Built (`/api/settings/guardrails`). |
| Usage note: 30-day model calls on the user's keys | Built (`/api/settings/usage`, `AiUsageNote.tsx`). |
| Mitra memory and learned habits, shown in Settings | Built as panels (`MemoryPanel.tsx`, `ExperiencePanel.tsx`). They call `/api/mitra/*`, not `/api/settings/*`, and are not covered here. |
| Key rotation, key versioning, or a re-encryption job | **Built** (#765, [ADR 0118](../decisions/0118-encryption-key-rotation.md)). Ciphertext carries a key id, `SETTINGS_ENC_KEY_PREVIOUS` keeps retired keys readable, and `scripts/reencrypt-secrets.mjs` moves stored values to the current key (dry run unless `--apply`). A value that cannot be read shows **Re-enter key**. |
| Per-token route selection | **Not built.** Every token reads the same listed routes (ADR 0119). |
| Token use shown in the UI beyond last-used | **Not built.** There is no per-token request log. |

## 2. Goals and non-goals

Goals (as implemented):

- The user brings their own key, and every per-user AI call uses it. Hosted deployments never spend the operator's key on a per-user surface (`userAiConfig.ts:79-87`).
- A key is never shown again after it is saved, and is never returned to the browser, even to its owner. Only the masked form (the last four characters, `maskApiKey`) and a status are returned.
- A key is checked before it is stored, so a typo is reported at once instead of failing later in a chat.
- A personal access token is useful for scripts and agents on the read-only API, and cannot manage itself or reach the account, the keys, or the admin surfaces.
- Each preference is saved on its own and rolls back on failure (`usePreferenceSaver.ts`).

Non-goals (as implemented today):

- No sharing of keys between users, and no team or organisation keys.
- No token for anything but the listed read routes (`patPolicy.ts`, ADR 0119).
- No recovery of a lost token. The plaintext is not stored.
- No email or SMS confirmation for key changes or token creation.
- No key import or export. The data export never includes keys (section 9).

## 3. User flows

**Add an AI key.** Settings, AI and Models tab, Add key. The card (`AiKeyVaultCard.tsx`) posts the provider, the key, an optional label and model to `POST /api/settings/ai/keys`. The server checks the key with one short live call to the provider, encrypts it, and returns the masked view. The input is cleared after a successful save (`AiKeyVaultCard.tsx:82`). `inlineKeySetup.ts` holds the pasted-key check and the wording for a setup flow, with Gemini as the set-up provider (`INLINE_KEY_PROVIDER`). Its use in the first-run wizard was not traced.

**Test a key.** The Test button posts to `/api/settings/ai/keys/{id}/test`. It sends a live call with the stored key, returns the latency, and updates the key's health (section 5).

**Pick a model.** `ModelPicker` lists models for the provider. It calls `POST /api/settings/ai/models`, which asks the provider for its live list when a key is available. Any failure answers with the curated list (`modelList.ts`), never an error. The choice is saved on the key as `model`; blank means the provider's default (`providers.ts` `DEFAULT_MODELS`). Model ids are limited to letters, digits and `. _ : / -`, at most 120 characters, and never contain `..` (`providers.ts:21-29`).

**Reorder or disable keys.** Priority decides which key a per-user call uses first. Reorder sends the full ordered list to `PATCH /api/settings/ai/keys`. Disabling a key keeps it stored but out of selection.

**Enable unrestricted Mitra.** `AiPanel` shows the switch only when `!hosted || isAdmin` (`SettingsTabs.tsx:96`). Turning it on asks for confirmation. The server refuses it for anyone else (section 10).

**Create a token (hosted).** Data and Account tabs, then the Tokens section. The user gives a name (1 to 60 characters) and an expiry (`never`, `30d`, `90d` (default), `365d`). The response carries the token once. The UI offers Copy and says the token cannot be retrieved later (`TokensSection.tsx:35`). Creation is refused at 10 live tokens (HTTP 409).

**Revoke a token.** Delete on the token row calls `DELETE /api/settings/tokens/{id}`. The token stops working on the next request. Revoking a token that is already revoked, or belongs to someone else, returns 404.

**Change a notification channel.** Alerts and Channels tab. A save sends only the fields the user changed. An empty string clears that channel. A test button sends one real test message through the saved channel (section 8).

**Export data.** Data and Privacy tab, Export. The button is a plain link to `/api/settings/export` with the `download` attribute (`DataPanel.tsx:76`). The browser session cookie is sent with it.

**Delete or deactivate the account.** Account tab. The two destructive actions need the typed word `DELETE` (`lib/settings/confirm.ts`). The state machine is in [auth-and-hosted-gate.md](./auth-and-hosted-gate.md) and the lifecycle rules in ADR 0097.

## 4. Architecture

Component view. Solid boxes are code paths. Dashed lines are calls made from the browser.

```mermaid
flowchart LR
  Browser["Browser"]

  subgraph Proxy["src/proxy.ts (every /api request)"]
    Csrf["isCrossSiteWrite (csrf.ts)"]
    PatGate["checkPatRequest (tokens/pat.ts)"]
    RL["checkRateLimit default tier (hosted only)"]
  end

  subgraph Page["/settings (server)"]
    SPage["page.tsx"]
    Tabs["SettingsTabs (client)"]
    Acc["AccountSection, DataAndAboutSections"]
    Tok["TokensSection (hosted)"]
    Ai["AiPanel: AiKeyVaultCard, ModelPicker, AiUsageNote"]
    Prefs["PreferencesPanel, ExperiencePanel, ShortcutsEditor, usePreferenceSaver"]
    Alerts["AlertsSummaryPanel"]
    Data["DataPanel (export, memory, danger zone)"]
  end

  subgraph Routes["/api/settings/*"]
    RKeys["ai/keys, ai/keys/[id], ai/keys/[id]/test"]
    RAi["ai (legacy), ai/models, ai/test"]
    RTok["tokens, tokens/[id]"]
    RPref["preferences"]
    RChan["notifications, notifications/test, email-alerts, mailings, guardrails"]
    RAcc["account"]
    RExp["export"]
    RUse["usage"]
  end

  CurUser["lib/currentUserId.ts getCurrentUserId"]
  Vault["ai/keyVault.ts (vault CRUD, toSecret)"]
  Logic["ai/keyVaultLogic.ts (views, status, selectPrimaryKey)"]
  Crypto["lib/crypto.ts (AES-256-GCM)"]
  Cfg["ai/userAiConfig.ts (getUserAiConfig, resolveHasAiKey)"]
  Gen["ai/generate.ts validateAiKey"]
  Models["ai/modelList.ts, modelAvailability.ts"]
  Router["ai/modelRouter.ts, modelRouterLogic.ts"]
  Catalog["ai/providerCatalog.ts, providers.ts"]
  TokStore["tokens/store.ts (apiTokens)"]
  TokPat["tokens/pat.ts (format, hash, scope, blocked paths)"]
  Usr["lib/userSettings.ts (userSettings: legacy key, channels, flags)"]
  PrefStore["preferences/store.ts (userPreferences)"]
  Priv["auth/privilegedModes.ts, auth/admin.ts"]

  DB[("MongoDB")]
  Provider["AI provider (user's key)"]

  Browser --> SPage
  SPage --> Tabs
  Tabs --> Acc
  Tabs --> Tok
  Tabs --> Ai
  Tabs --> Prefs
  Tabs --> Alerts
  Tabs --> Data
  Ai -.->|"fetch"| RKeys
  Ai -.->|"fetch"| RAi
  Tok -.->|"fetch"| RTok
  Prefs -.->|"PATCH"| RPref
  Alerts -.->|"fetch"| RChan
  Acc -.->|"GET, POST"| RAcc
  Data -.->|"link"| RExp
  Data -.->|"fetch"| RUse

  Browser --> Csrf
  Csrf --> PatGate
  PatGate --> RL
  RL --> Routes

  RKeys --> CurUser
  RAi --> CurUser
  RTok --> CurUser
  RPref --> CurUser
  RChan --> CurUser
  RAcc --> CurUser
  RExp --> CurUser
  RUse --> CurUser
  CurUser --> TokStore
  RKeys --> Vault
  RAi --> Vault
  Vault --> Logic
  Vault --> Crypto
  Vault --> DB
  RKeys --> Gen
  RAi --> Gen
  RAi --> Models
  RKeys --> Models
  Cfg --> Vault
  Cfg --> Usr
  Cfg --> Router
  Gen --> Provider
  Models --> Provider
  Gen --> Catalog
  RTok --> TokStore
  TokStore --> TokPat
  TokStore --> DB
  RChan --> Usr
  Usr --> Crypto
  Usr --> DB
  RPref --> PrefStore
  PrefStore --> DB
  RPref --> Priv
  SPage --> Priv
  PatGate --> TokPat
  CurUser -.->|"PAT: resolveToken, isUserPaused"| TokStore
```

Main-request sequence: saving a BYO key, then a per-user AI surface using it.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (AiKeyVaultCard)
  participant P as proxy.ts
  participant R as POST /api/settings/ai/keys
  participant C as getCurrentUserId (session only)
  participant G as validateAiKey
  participant X as AI provider (user's key)
  participant K as keyVault.addUserAiKey
  participant E as crypto.encrypt
  participant M as MongoDB userAiKeys
  participant S as Later: chat or insight route
  participant U as getUserAiConfig

  B->>P: POST {provider, apiKey, label?, model?}
  P->>P: cross-site write check, default rate limit (hosted)
  P->>R: forward (not a bearer token: PAT gate ignores session calls)
  R->>R: ai rate-limit tier (15 per minute signed in)
  R->>C: allowPat false
  C-->>R: userId (or 401)
  R->>R: isEncKeyConfigured? (no: 503)
  R->>R: zod: apiKey 10 to 400 chars, model rules
  R->>G: validateAiKey(provider, key, model)
  G->>X: one call, "Say OK.", 16 output tokens
  X-->>G: ok or error
  G-->>R: {ok} or normalised error (400)
  R->>K: addUserAiKey (25-key cap, label, priority = max + 1)
  K->>E: encrypt(trimmed key), maskApiKey
  K->>M: insertOne {encryptedKey, maskedKey, ...}
  M-->>K: _id
  K-->>R: UserAiKeyView (no key, no ciphertext)
  R-->>B: 201 {data: view}
  B->>B: clear the input, show the masked key

  Note over S,U: Later, a per-user surface (chat, stock or portfolio brief)
  S->>U: getUserAiConfig(userId)
  U->>M: find userAiKeys by userId (priority order)
  M-->>U: documents
  U->>E: decrypt each key (a key that cannot be read is marked undecryptable and logged once)
  U->>U: selectPrimaryKey: active, then cooling, then any enabled
  alt a stored key is found
    U-->>S: {provider, apiKey, model, billTo: userId}
  else none, self-host
    U-->>S: env AI_PROVIDER, AI_API_KEY, AI_MODEL (billTo operator)
  else none, hosted
    U-->>S: null (the UI shows "add your key")
  end
  S->>X: model call with the decrypted key (server only)
```

Personal access token lifecycle. Creation and revocation are browser-session actions. Use is a bearer call.

```mermaid
flowchart TD
  subgraph Create["Create (browser session, hosted only)"]
    C1["POST /api/settings/tokens {name, expiry}"]
    C2{"getCurrentUserId allowPat false: signed in?"}
    C3{"live tokens under 10?"}
    C4["randomBytes(32) -> mm_pat_r_ + base64url"]
    C5["store {prefix (first 13 chars), SHA-256 hash, scope read, expiresAt, revokedAt null}"]
    C6["201: plaintext shown once, never stored"]
    C1 --> C2
    C2 -- no --> E401["401"]
    C2 -- yes --> C3
    C3 -- no --> E409["409 at most 10 active tokens"]
    C3 -- yes --> C4 --> C5 --> C6
  end

  subgraph Use["Use (Authorization: Bearer mm_pat_...)"]
    U1["proxy: parseBearer, shape check"]
    U2{"path starts with /api/ ?"}
    U3{"GET or HEAD on a listed route? (raw path)"}
    U5["rate limit keyed pat:<hash prefix> after per-IP guard"]
    U6["getCurrentUserId: resolveToken (hash lookup, usable?)"]
    U7{"account paused? (isUserPaused)"}
    U8["route runs as userId"]
    U1 --> U2
    U2 -- no --> D403a["403 only on /api"]
    U2 -- yes --> U3
    U3 -- no --> D403b["403 not available to tokens"]
    U3 -- yes --> U5 --> U6
    U6 -- unknown, revoked, expired --> D401["401 (no fall-through to session)"]
    U6 -- live --> U7
    U7 -- paused --> D401
    U7 -- active --> U8
  end

  subgraph Revoke["Revoke (browser session)"]
    R1["DELETE /api/settings/tokens/{id}"]
    R2["set revokedAt = now (only if still active)"]
    R1 --> R2
  end

  C6 -.-> U1
  R2 -.->|"next use"| U6
```

State diagram for one token:

```mermaid
stateDiagram-v2
  [*] --> Active: created (expiresAt set from expiry, or null for never)
  Active --> Expired: now passes expiresAt (passive, no write)
  Active --> Revoked: DELETE by owner (revokedAt set, permanent)
  Expired --> Revoked: DELETE by owner (still listed, revokedAt set)
  Revoked --> [*]
  Expired --> [*]
```

Expired and revoked tokens stay in the list, so the user can see them. They do not count toward the 10-token limit (`store.ts` `countLive`).

## 5. Domain rules

**Key health.** A stored key has a status derived on read (`deriveKeyStatus`, `keyVaultLogic.ts:96-104`):

| Status | Rule |
| --- | --- |
| `disabled` | `isEnabled` is false. |
| `invalid` | `lastError` is `invalid_key`. Set when a test or a live call is refused. |
| `cooldown` | `cooldownUntil` is in the future. Intended for provider rate limits; the length is `RATE_LIMIT_COOLDOWN_MS`, 15 minutes (`keyVaultLogic.ts:6`). |
| `active` | none of the above. |

Saving a new key for an existing row, or clearing the cooldown, clears `lastError` and `cooldownUntil`.

**Which key a per-user call uses** (`selectPrimaryKey`, `keyVaultLogic.ts:143-152`). Enabled keys only, sorted by priority (1 is first). The first `active` key wins. If none is active, the key whose cooldown ends first is used, skipping `invalid_key` rows. Otherwise the first enabled key is used, even an invalid one. The router (`modelRouter.ts`, `modelRouterLogic.ts`) may pick among keys and models differently for a chat turn; that logic is not traced here.

**Priority.** A new key gets `max priority + 1`. A reorder rewrites priorities 1..N in the order sent; ids the user does not own are ignored, and owned ids not sent go to the end (`keyVault.ts:226-254`). A single-key patch accepts priority 1 to 100 (route schema).

**Daily count.** `requestCountToday` resets when `requestDateUtc` differs from today's UTC date (`utcDayKey`). `recordKeyUsage` (`keyVault.ts:321-344`) does the increment; its callers were not traced.

**Labels and models.** Labels are trimmed, whitespace-collapsed and cut to 60 characters. An empty label becomes `<Provider> — Primary` or `<Provider> — Key N`.

**Key count.** At most 25 keys per user (`MAX_KEYS_PER_USER`). A legacy migration (below) counts as one of them.

**Legacy single key.** Before the vault, one key sat on `userSettings`. On first vault read, `ensureMigratedLegacyKey` copies it into `userAiKeys` once with `source: 'legacy_migration'`, then clears the legacy field (`keyVault.ts:66-99`). The migration runs on any vault read, not only on the Settings page.

**Token format and hashing** (`pat.ts`). `mm_pat_` + scope tag (`r`; `w` on tokens made before ADR 0119) + `_` + 43 base64url characters (32 random bytes). The scope tag is part of the string, so it is part of the hash and cannot be changed without changing the hash. The hash is SHA-256 hex. The token list shows the first 13 characters (`mm_pat_r_` plus four more).

**Token scope.** Read only: `GET` and `HEAD` on the listed routes. Tokens stored as `write` behave and are listed as read.

**Token routes** (`patPolicy.ts`): an allow-list, matched on the raw path, so an unusual spelling is refused. The proxy checks it, and `getCurrentUserId` accepts a token only from the listed `GET` handlers (ADR 0119).

**Token expiry.** `never`, `30d`, `90d` (default), `365d`. The expiry is checked on each use. There is no refresh.

**Token limit.** 10 live tokens per user. Creation counts, inserts, then counts again and removes its own row if a parallel create pushed the total over the limit (`store.ts:110-140`).

**Token last-used.** `lastUsedAt` is written on use, at most once every five minutes, and a write failure is ignored (`store.ts:152-164`). The stamp is therefore up to five minutes stale by design.

**Usable.** A token is usable when it is not revoked and either has no expiry or the expiry is in the future (`isUsable`).

**Unrestricted mode and advisor.** Unrestricted Mitra is opt-in and off by default. A preference write with `chat.unrestricted: true` is refused with 403 unless `canUsePrivilegedModes(userId)` (section 10). Turning it off is always allowed.

**Preferences defaults.** Stored per user in `userPreferences`. Missing or invalid fields fall back to defaults (`resolvePreferences`). Reads never throw; a database error returns the defaults (`preferences/store.ts:16-24`). A patch is validated against a strict schema, so an unknown key is a 422. The `onboarding.riskProfile` field falls back to null on an invalid value.

**Guardrails.** Adding a holding auto-creates the default trailing-stop and drawdown alerts (ADR 0030) unless this switch is off. On by default.

**Email alerts.** On by default. A test sends one real email through the same route a real alert takes (`notifications/test/route.ts:37-49`).

**Opt-in mailings.** All off until the user turns one on (ADR 0115). Only categories that have a sender are offered.

**Export.** One loader per `exported` entry of the account data registry ([0123](../decisions/0123-data-export-derived-from-the-erasure-registry.md)), streamed as compact JSON. Internal `userId` fields and anything named like a credential are stripped; dates become ISO strings. The flow is drawn in [account lifecycle](./account-lifecycle.md).

## 6. API reference

Checked against `public/openapi.json`. Every route below has `cookieAuth` as its security scheme in the spec, which matches the code: all `/api/settings/*` routes refuse a bearer token (proxy path block, plus `allowPat: false` in each handler).

| Method and path | Auth | Rate tier | Purpose | Notes |
| --- | --- | --- | --- | --- |
| GET `/api/settings/ai` | session | default | Legacy view: provider, model, last-four hint of the primary key | Reads the vault first, then the legacy field. Returns `encConfigured`. |
| PUT `/api/settings/ai` | session | default | Legacy save: one key per provider, into the vault | Validates the key live. 503 without `SETTINGS_ENC_KEY`. See section 12 for the missing error handling. |
| DELETE `/api/settings/ai` | session | default | Remove every stored key and the legacy field | Destructive. The UI does not use it. |
| GET `/api/settings/ai/keys` | session | default | List key views (masked, status, priority, daily count) | Returns `encConfigured` in `meta`. |
| POST `/api/settings/ai/keys` | session | default and `ai` | Add a key | Live check, then encrypt. 201, 400 (check failed), 422, 503, 429 from the `ai` tier. |
| PATCH `/api/settings/ai/keys` | session | default | Reorder the keys | Body `{orderedIds}`, 1 to 25 ids. |
| PATCH `/api/settings/ai/keys/{id}` | session | default | Label, model, enabled, priority, cooldown reset, or new key | Strict schema (unknown fields are 422). A new key is checked live first. |
| DELETE `/api/settings/ai/keys/{id}` | session | default | Remove one key | 404 if not the owner's. |
| POST `/api/settings/ai/keys/{id}/test` | session | default and `ai` | Live test of one stored key | Updates health. Returns latency and the view. 409 when the stored value can no longer be read (#765; openapi lists it). Provider error text is cut and stripped of the key before it is returned (#765). |
| POST `/api/settings/ai/test` | session | default and `ai` | Live test of the key the app would use | 404 `no_ai_key` when none. |
| POST `/api/settings/ai/models` | session | default and `ai` | Model list for a provider | Uses a typed key, else a stored key, else the configured key. Never errors on provider failure. |
| GET, POST `/api/settings/tokens` | session | default | List tokens (GET) and create one (POST) | Hosted only. Self-host GET returns `enabled: false`; POST is 400. `Cache-Control: no-store`. |
| DELETE `/api/settings/tokens/{id}` | session | default | Revoke one token | Hosted only. 404 when not the owner's or already revoked. |
| GET, PATCH `/api/settings/preferences` | session | default | Read and partly update preferences | PATCH 422 on a bad shape, 403 for unrestricted without privilege, 500 on a write error. |
| GET, POST `/api/settings/account` | session | default | Account status (GET); activate, deactivate, schedule deletion, or delete (POST) | Owner only. A bearer token is refused. Deletion needs the typed phrase and, on hosted, a recent sign-in (403, ADR 0121). Lifecycle in [auth-and-hosted-gate.md](./auth-and-hosted-gate.md). |
| GET `/api/settings/export` | session | default | One JSON download of the user's data | Streamed `Content-Disposition` attachment. 429 over 5 per hour. 500 with a generic message if loading fails. |
| GET `/api/settings/usage` | session | default | 30-day model call count and token totals on the user's own keys | 503 on a read error. |
| GET, PUT `/api/settings/notifications` | session | default | Channel view (secrets never returned) and save | PUT 503 without `SETTINGS_ENC_KEY`. Webhook URLs checked against the outbound rules. |
| POST `/api/settings/notifications/test` | session | default | One real test message on one saved channel | 409 when the channel is not set up. |
| GET, PUT `/api/settings/email-alerts` | session | default | Email-alert switch and last result | On by default. |
| GET, PUT `/api/settings/mailings` | session | default | Opt-in mailing switches | All off until turned on. |
| GET, PUT `/api/settings/guardrails` | session | default | Auto-guardrails switch | On by default. |

Spec comparison. Every route file under `src/app/api/settings/` has a matching path and method in `public/openapi.json`, and no spec path lacks a route file. The response codes were spot-checked: the keys, tokens, account, export and usage entries match what the handlers return. The spec for `POST /api/settings/ai/keys` lists 429, which comes from the `ai` tier. Every response code of every route was not diffed, so any remaining mismatch is unverified. The spec does not say that the legacy `PUT /api/settings/ai` can return a 500 when the key limit is reached (section 12).

## 7. Data model

Collections are named as in code. Field names are as stored. Nothing here is copied from a live database.

| Collection | Owner key | Fields (secrets marked) | Indexes in code |
| --- | --- | --- | --- |
| `userAiKeys` | `userId` | `provider`, `label`, `encryptedKey` (secret, AES-GCM), `maskedKey`, `model`, `priority`, `isEnabled`, `cooldownUntil`, `lastError`, `requestCountToday`, `requestDateUtc`, `lastUsedAt`, `source` (`vault` or `legacy_migration`), `createdAt`, `updatedAt` | `{userId, priority, createdAt}` (created once per process, `keyVault.ts:23-33`). |
| `userSettings` | `userId` | Legacy `aiKeyEnc` (secret), channel secrets `slackWebhookEnc`, `telegramBotTokenEnc`, `whatsappWebhookEnc`, `customWebhookEnc` (all secret, AES-GCM), Telegram chat id, email-alert switch and last result, guardrail switch, mailing switches. | Not traced here. |
| `apiTokens` | `userId` | `name`, `scope` (`read`; `write` on rows made before ADR 0119), `prefix`, `hash` (SHA-256 hex, the secret is not stored), `createdAt`, `expiresAt` (null for never), `lastUsedAt`, `revokedAt` | `hash` unique (`hash_unique`), `{userId, createdAt}` (`store.ts:73-79`). |
| `userPreferences` | `userId` | `prefs` (object, validated on read), `updatedAt` | Not traced here. |

The export (section 9) reads from many more collections, owned by the features that write them. They are listed in `src/lib/account/userDataRegistry.ts`.

Schema notes:

- `userAiKeys` holds no plaintext key. The only plaintext copy is in memory during a request.
- `apiTokens` holds no plaintext token. A lost token cannot be recovered and must be revoked and replaced.
- A key row is never shared across users, and every query includes `userId` (for example `keyVault.ts:135`, `:189`, `:261`).

## 8. External dependencies and channels

| Dependency | Used for | When | Notes |
| --- | --- | --- | --- |
| AI provider chosen by the user (Gemini, Anthropic, OpenAI, OpenRouter, or an OpenAI-compatible host) | Key check (`validateAiKey`), model list (`modelList.ts`), key test | On each save, test or model list | The key is sent only to the provider's fixed URL. The provider catalog and URLs are in `providerCatalog.ts`. The list endpoint is built by `listRequest` (`modelList.ts:110`). |
| Upstash Redis (through `KV_REST_API_*` or `UPSTASH_REDIS_REST_*`) | Rate-limit counters | Every rate-limited request | When the variables are absent the limiter is off and every request passes (`rateLimit.ts:25`). |
| Email provider, Slack, Telegram, WhatsApp, webhooks | Notification channels and test sends | Only on a test send or a real alert | Covered in [alerts-and-notifications.md](./alerts-and-notifications.md). Secrets are encrypted in `userSettings`. |
| Clerk | Session on hosted | Every request | Not called by the routes for PATs. |

No other external service is called from this surface.

## 9. Configuration

Variable names only. No values are recorded here.

| Name | Read in | Effect |
| --- | --- | --- |
| `SETTINGS_ENC_KEY` | `src/lib/crypto.ts` | 32 random bytes, base64. Required to store any key or channel secret. Without it, save routes answer 503 and the Settings page shows the key card as unavailable. A missing or wrong key makes encrypted reads fail (section 12). |
| `SETTINGS_ENC_KEY_PREVIOUS` | `src/lib/crypto.ts` | Retired keys, comma separated (#765). They only decrypt. A mistyped entry is skipped and logged. Remove it only after the re-encrypt script reports nothing left to re-encrypt. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `src/lib/deployment-mode.ts` (read by `isHosted()`) | `hosted` on production. Controls the token feature, the env key fallback, the proxy gate and admin gating. See ADR 0010. |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | `src/lib/ai/userAiConfig.ts:67-70` | Deployment key. Used by per-user surfaces on self-host only, and by shared IPO briefs on hosted (billed to the operator). |
| `ADMIN_USER_IDS` | `src/lib/auth/admin.ts:16` | Comma-separated user ids. Hosted admins: unrestricted Mitra and the advisor (ADR 0070). Empty means nobody on hosted. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) | `src/lib/rateLimit.ts:21-22` | Rate-limit store. Absent means no limiting. |

The `.env.local.example` file documents these names for developers. It was not read for this page.

## 10. Hosted vs self-host behaviour

| Concern | Self-host | Hosted |
| --- | --- | --- |
| Identity | Always `'local'` (`currentUserId.ts:20`), ADR 0010. | Clerk session. Bearer tokens are checked first. |
| Proxy | Passes requests through after the cross-site check (`proxy.ts:98`). No Clerk, no token gate, no rate limit. | Token gate, then the default rate limit on `/api/*`, then Clerk on the protected pages and API. |
| Per-user AI key | Stored key first, then the deployment key from `AI_*` (`getUserAiConfig`, `allowEnv` true). | Stored key only. The deployment key is never used for a per-user surface (`userAiConfig.ts:79-87`). |
| Key storage | Needs `SETTINGS_ENC_KEY` as well. No exemption. | Same. |
| Personal access tokens | Refused (GET returns `enabled: false`; POST is 400). The UI does not show the section. | Enabled. |
| Account tab | `LocalAccountSection` (`AccountSection.tsx:116`): a note that there is no sign-in and a single local user. | `AccountSection` with activate, deactivate and delete (`useAccountActions`). |
| Unrestricted Mitra | Allowed for the one local operator. | Only for a user id in `ADMIN_USER_IDS`. The UI switch is hidden for others (`SettingsTabs.tsx:96`). |
| Export | Same. | Same. |
| Channel test sends | Same route. The email route depends on configuration (`emailPolicy.ts`). | Same route. The test message says whether the user can see it on the channel. |

Mixed-mode edge: `GET /api/settings/tokens` on self-host reports `enabled: false` and an empty list, so no client code needs to hide the section by itself.

## 11. Security and privacy

**Encryption at rest.** AES-256-GCM (`crypto.ts`, [ADR 0118](../decisions/0118-encryption-key-rotation.md)). Each value gets a new random 12-byte IV; the stored form is `v1.<key id>.<iv>.<ciphertext>.<tag>`, with the user id and field name as additional data. `SETTINGS_ENC_KEY` (32 bytes, base64) encrypts; keys in `SETTINGS_ENC_KEY_PREVIOUS` can still decrypt, and `scripts/reencrypt-secrets.mjs` moves stored values to the current key. Values written before key ids (`iv.ciphertext.tag`) are still read.

**Never returned to the browser.** The `UserAiKeyView` type has no ciphertext and no plaintext field (`keyVaultLogic.ts:31-46`). Views are built only by `toKeyView`. The model list, the test routes, the legacy GET and the channel view return masked or boolean data. The channel view returns whether a channel is set, not its value (`getNotificationChannelSettingsView`; the shape was not tested).

**Server-only secret reads.** `listUserAiKeySecrets`, `getUserAiKeySecretById` and `getAiSettings` return the plaintext key, and are called only from server modules: the router, `userAiConfig.ts`, the key test route and the models route. The models route uses a stored key to make a provider call, and does not return it.

**Logging.** Not verified in full. `validateAiKey` logs a failure through `logFailure` (`generate.ts:236`). The log content was not inspected. The token store logs create, revoke and failures with the token id, never the token (`store.ts:138`, `:147`).

**Token protection.** Plaintext is shown once. Only the SHA-256 hash is stored, which is adequate for 256-bit random values. The hash lookup is indexed and unique. A token cannot list, create or revoke tokens, read or change keys, change any data, or use AI or Mitra (ADR 0119). A bad or unknown bearer header is a 401 on the session path, never a fall-through to a browser session (`currentUserId.ts:26-34`).

**Rate limits as protection.** The default tier allows 120 calls per minute signed in and 30 anonymous. The `ai` tier allows 15 signed in and 6 anonymous. Key creation, the test routes and the model list use the `ai` tier. A token is counted per token after an IP check, so random bearer strings cannot get a free database lookup (`proxy.ts:52-61`).

**Cross-site writes.** Refused at the proxy for every `/api/*` route except MCP (`proxy.ts:85-96`).

**Input validation.** Zod schemas on each route. Key length 10 to 400 characters. Labels 60 characters. Model ids limited by a regex. Token names 1 to 60 characters. The preference patch is strict (unknown keys refused). Webhook URLs are checked by `validateOutboundUrl` on save and again on send.

**Export privacy.** The export omits AI keys, channel secrets, token hashes and every `userId` field. It includes the user's own chats, uploaded files, memories, analyst and advisor records. The file is downloaded by the browser and not stored on the server.

**Privilege.** Unrestricted mode is checked on save against the session id, not a request field, and again when a chat turn builds its prompt (`messages/route.ts:335`).

**Privacy of the key in the browser.** The key input is `type="password"` with `autoComplete="off"` (`AiKeyVaultCard.tsx:355`, `:438`). The value is held in component state until the save succeeds, then cleared.

## 12. Failure modes and degradation

| Situation | What happens | Where |
| --- | --- | --- |
| `SETTINGS_ENC_KEY` missing | Save routes answer 503 with a clear message. Reads that need decryption throw; the key is then dropped (see the next row) and `getAiConfig` falls through to the deployment key or to "no key". How the card displays the 503 was not traced. | `keys/route.ts:46`, `ai/route.ts:44`, `notifications/route.ts:38` |
| `SETTINGS_ENC_KEY` changed without the old one in `SETTINGS_ENC_KEY_PREVIOUS` | The key is left out of routing and shows **Re-enter key**; it can be replaced or removed. A channel shows **Re-enter to reconnect**. The server logs it once per field. | `keyVault.ts`, `userSettings.ts`, ADR 0118 |
| Provider refuses the key during save | 400 with a normalised message. Nothing is stored. | `keys/route.ts:60-63` |
| Provider refuses a stored key on test | Since #720 `invalid_key` is set only when the normalised message says the key was rejected; the router's classifier reads the HTTP status first and a model-scoped 403 is `model_unavailable`. The key stays out of the active set until a new key is saved or the cooldown is cleared. | `keys/[id]/test/route.ts`, `modelRouterLogic.ts` `classifyProviderFailure` (finding F4, fixed) |
| Provider rate limit on a stored key | The key is meant to be cooled down for `RATE_LIMIT_COOLDOWN_MS` (15 minutes); the code that sets the cooldown was not traced. Selection skips it while cooling. | `keyVaultLogic.ts:6`, `keyVault.ts:273` |
| Database error on the key list | List routes return an empty list (`.catch(() => [])`), so the card shows no keys. | `ai/keys/route.ts:39`, `settings/page.tsx:29` |
| Database error on preferences | Reads return defaults. A write returns 500 with a retry message. | `preferences/store.ts:16-24`, `preferences/route.ts:26` |
| Database error on the guardrail or email switch | The read returns the default (on), so a stored "off" can show as "on" until the next successful read. | `guardrails/route.ts:13`, `notifications/test/route.ts:39` (finding F5) |
| Rate limit store down or not configured | Limit is off, requests pass. | `rateLimit.ts:25` |
| Token create fails at the limit | 409 with the limit message. | `tokens/route.ts:42` |
| Token create fails otherwise | 500, logged. | `tokens/route.ts:43-44` |
| Token last-used write fails | Ignored. The request still succeeds. | `store.ts:162` |
| Export fails while loading | 500 with a generic message. No file. | `export/route.ts` |
| Export fails while streaming messages or files | The download breaks; the file is not valid JSON. | `export/route.ts` `toStream` |
| Usage ledger read fails | 503 with a message. | `usage/route.ts:17-19` |
| Save of one preference fails | Saves run one after another; the failed save restores only the fields it touched and shows the message (on the Preferences and AI tabs). The server writes only the patched fields, so two quick saves, or a failed read before a save, cannot overwrite stored preferences (fixed in #720, finding F7). | `usePreferenceSaver.ts`, `rollbackPatch.ts`, `preferences/store.ts` |
| Legacy `PUT /api/settings/ai` at the 25-key cap | Answers 400 with the message (fixed in #720); a failed key list now fails the request instead of adding a duplicate. | `ai/route.ts` (finding F3) |

Open questions (not resolved in code, not verified here):

- Whether the router cooldown applies to keys in every path, or only to chat turns.
- Whether a token can ever be used on `GET /api/settings/usage` (it cannot, by the block list; the reason to keep it blocked is that usage shows account data).
- How the hosted settings page behaves for a deactivated account (see the auth page).

## 13. Testing

Tests exist beside the code. None were run for this page (the brief forbids it). Test file names as found:

- Keys and crypto: `src/lib/ai/keyVault.test.ts`, `keyVaultLogic` has no dedicated file in the list, `src/lib/ai/userAiConfig.test.ts`, `src/lib/ai/modelAvailability.test.ts`, `src/lib/ai/modelList.test.ts`, `src/lib/ai/providerCatalog.test.ts`, `src/lib/ai/providers.test.ts`, `src/lib/ai/inlineKeySetup.test.ts`, `src/lib/ai/modelRouter.test.ts`.
- Retired models: `src/lib/ai/retiredModels.test.ts` exists, but there is no `retiredModels.ts` source file beside it. It imports `modelRouterLogic` and `providerCatalog` (finding F9).
- Tokens: `src/lib/tokens/pat.test.ts`, `store.test.ts`, `display.test.ts`.
- Preferences and settings: `src/lib/preferences/schema.test.ts`, `src/lib/settings/settings.test.ts`, `src/lib/settings/exportData.test.ts`.
- Auth helpers: `src/lib/auth/admin.test.ts`.
- Account lifecycle: `src/lib/account/account.integration.test.ts` (needs a database; not run here). The `src/lib/auth/accounts.test.ts` file also exists (auth helpers, not checked).

Gaps visible from the file list (not measured):

- No test file for the settings route handlers themselves (`src/app/api/settings/**`). Their checks (CSRF, PAT refusal, 503 without the key, the key view shape) are not covered by a unit test here. A test for "the key list never contains `encryptedKey`" would be cheap and useful.
- `crypto.test.ts` (updated in #765) covers the round trip, key ids, retired keys, tamper and the tag and IV length checks. `reencrypt.test.ts` covers the re-encrypt script's logic. `redactKey.test.ts` covers the provider error redaction. No route test checks that a key list never contains `encryptedKey`.
- No test for the legacy PUT at the cap (finding F3).
- The `ai/keys/[id]/test` invalid-marking regex (finding F4) has no test found.
- E2E: not found for the settings flows in this list.

Coverage was not measured. The 80% target in the project rules is not claimed.

## 14. Related ADRs and archive

| ADR | Why it matters here |
| --- | --- |
| [0010](../decisions/0010-deployment-mode-gate.md) | Deployment mode and the self-host `local` user. |
| [0018](../decisions/0018-ai-insights-scope.md) | The BYO key model, the env fallback on self-host only, and the cold-start retry rule in `userAiConfig.ts`. |
| [0032](../decisions/0032-security-hardening-pass.md) | Closed-by-default admin list and related hardening. Read for context; not re-verified here. |
| [0035](../decisions/0035-mitra-advisor.md) and [0054](../decisions/0054-unrestricted-mitra-local-only.md) | Opt-in modes that carry advice risk. |
| [0038](../decisions/0038-settings-and-preferences.md) | Settings page, per-user preferences, export scope. |
| [0050](../decisions/0050-settings-tabbed-hub.md) | Tabbed hub, the key card, and the fenced danger zone. |
| [0053](../decisions/0053-personal-access-tokens.md) | Personal access tokens: format, hashing, limits. |
| [0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md) | Which routes a token may read; no write scope. |
| [0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md) | Admin users get unrestricted Mitra and the advisor on hosted. |
| [0083](../decisions/0083-mitra-memory.md) | Memory in the export. |
| [0092](../decisions/0092-multi-provider-byok-router-and-skills.md) | Multi-key vault, router, and the provider list. |
| [0121](../decisions/0121-deleting-an-account-needs-a-recent-sign-in.md) | Deleting the account needs a recent sign-in on hosted. |
| [0097](../decisions/0097-account-deactivation-and-deletion.md) | Account lifecycle that the account routes and the token pause rely on. |
| [0115](../decisions/0115-opt-in-mailings.md) | Opt-in mailings. |

Related pages: [auth-and-hosted-gate.md](./auth-and-hosted-gate.md) (sessions, the hosted gate, account pause), [alerts-and-notifications.md](./alerts-and-notifications.md) (channels and email delivery), [stock-page-and-brief.md](./stock-page-and-brief.md) and [dashboard-home.md](./dashboard-home.md) (the per-user AI surfaces that use the key).

Archive: the build history of these features is under `docs/archive/`. It was not searched for this page.

## 15. Review log

Reviewed on 2026-12-25 under issue #720 by five read-only agents (code, security, design, senior developer, performance) plus the author's own findings F1 to F10 (below). Every finding was checked in the code before a decision. Nothing was run against live data, a database or a provider. **No critical or high security finding** was reported; the highest were three medium items (below).

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | A failed read turned the next preference save into a wipe of stored preferences, and two quick saves overwrote each other (whole-object write) | code, senior dev | High | Fix now | `preferences/store.ts` writes only patched fields; test |
| 2 | Quick toggles rolled back to a stale snapshot and out-of-order responses overwrote newer state (F7) | code, design, senior dev | Medium | Fix now | `usePreferenceSaver.ts`, `rollbackPatch.ts`; tests |
| 3 | "Delete my account" left uploaded chat files (GridFS `mitraFiles`) behind; the registry test cannot see dotted names | senior dev | High | Fix now | `erasure.ts` `GRIDFS_BUCKETS`; tests |
| 4 | An unbounded regex over error text (request ids with 401/403, model-scoped permission errors) marked a working key invalid, sticky (F4) | code, senior dev | Medium | Fix now | `classifyProviderFailure`, key test route; tests |
| 5 | Legacy `PUT /api/settings/ai` added a duplicate key after a failed list and answered 500 at the cap (F3) | code, doc writer | Medium | Fix now | `ai/route.ts` |
| 6 | GCM tag length not pinned; a truncated tag or short IV was accepted | security | Low | Fix now | `crypto.ts`; tests |
| 7 | Every ConfirmDialog shared one title id; per-key buttons had no key name; key reorder never rolled back; a failed preference save on the AI tab was silent; error text contrast 3.8:1 | design, code | High / Medium | Fix now | `ConfirmDialog`, `AiKeyVaultCard`, `AiPanel`, `Settings.module.css` |
| 8 | PAT policy is a deny-list: any new route is open to a write token; `never` expiry; no AI-spend scope | security | Medium | Issue (ADR 0053) | #721 |
| 9 | Account deletion needs only the typed word, no re-verification; erase-window race | security, code | Medium | Erase-window race already fixed (the account is locked before erasing); re-verification open in #738 | #721 |
| 10 | No key rotation or key id; undecryptable keys vanish silently; no AAD | security, code, senior dev | High / Low | **Fixed** in #765 (ADR 0118): key ids, retired keys, re-encrypt script, Re-enter key state | #721, #765 |
| 11 | Export covers about 16 of 45 collections, no limit, in memory; missing indexes; duplicate-document races; token lookup before rate limits; chat vs insights key choice; legacy endpoints; error envelopes | senior dev, perf, code | Medium / Low | Issue | #721 |
| 12 | Design and accessibility: ModelPicker semantics and focus ring, tabs, switch contrast and hit area, save feedback, key form, token form, shortcuts editor, loading.tsx, per-tab loading, dynamic imports | design, perf | High / Medium | Issue | #722; tab and provider arrow keys, switch hit area and save announcement fixed |
| 13 | Tests and docs: no tests for most settings routes, export-versus-erasure test, stale docs, F5, F6, F9, F10 | senior dev, code | Low / Medium | Issue | #723 |
| 14 | Mask shows 8 of 10 characters of a short key; provider error text returned to the browser; unsubscribe secret fallback | security | Low | **Fixed** in #765: the mask shows the last 4 characters only and the key is removed from provider error text. The unsubscribe secret fallback is still open (#661) | #721, #765 |
| 15 | Settings page reads, SSRF in the model list, secrets in responses, PAT hashing, CSRF, unrestricted gate, guardrails route | security | n/a | Reject: checked and sound | `crypto.ts`, `tokens/*`, `outbound.ts`, `admin.ts` |
| F1 | Comment says unrestricted is "ignored when read back" | author | Low | Issue (comment fix) | #723 |
| F5, F6, F8, F9, F10 | Guardrail default on read failure; `console.error`; test route metering; stale test name; rate limit off without Upstash | author | Low / Medium | Issue | #723 |

**Verified after the fixes:** `npm run lint`, `npm run typecheck`, `npm test` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,683 tests pass, 679 Python tests pass. Not run: `npm run build` (CI), a browser, a real provider, a real database. The UI changes (labels, error text, rollback) have no component test.

**Update, 2026-12-25 (#665, #738):** row 8's allow-list and row 9's re-verification are built (ADR 0119, 0121); `never` expiry remains. Not checked against production.

**Production checks for the maintainer after deploy:** (1) change two preferences quickly, reload, both persist; (2) the hosted `ADMIN_USER_IDS` list is as intended; (3) `SETTINGS_ENC_KEY` is set on hosted and is the same on every function that reads keys; (4) the Upstash variables are set so rate limiting is active; (5) delete a throwaway test account that has an uploaded chat file and confirm the file is gone from `mitraFiles.files` (maintainer-only, production data).

**Update for #739 (2026-12-25).** The export part of finding 11 is addressed ([0123](../decisions/0123-data-export-derived-from-the-erasure-registry.md)). The other items in that row are unchanged.

**Update, 2026-12-26 (#722, completed):** `TokensSection` moves `role="status"` onto only the instruction line so screen readers never read a newly created secret token aloud; `AiKeyVaultCard` uses `autoComplete="new-password"` on password inputs; and all remaining raw `#fff` and sub-`12px` rules across Settings CSS modules are updated to theme tokens and `12px`.

**Update, 2026-12-27 (#723):** replaced `console.error` in `/api/settings/usage` with `logEvent()`, updated `GET /api/settings/guardrails` to return `503` on database read failures instead of silently defaulting to `enabled: true`, and added route unit tests for `DELETE /api/settings/tokens/[id]`, `GET /api/settings/usage`, and `GET/PUT /api/settings/guardrails`.
