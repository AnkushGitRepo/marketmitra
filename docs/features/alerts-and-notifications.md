# Alerts and notifications

## 1. Summary

Users create alerts on prices, moves, 52-week levels, P&L, drawdowns, P/E, mutual-fund NAVs, IPO dates and portfolio rules. A scheduled evaluation cycle checks every active alert against fresh market data. When a condition is met, the app writes an in-app notification and, where configured, sends the same message by email, webhook, Slack, Telegram or a WhatsApp relay. Alerts are never evaluated outside the NSE cash session unless an operator forces a run.

| Item | Value |
| --- | --- |
| Owner area | Alerts and notifications (`src/lib/alerts`, `src/lib/notifications`, `src/lib/email`, `src/emails`) |
| ADRs | [0014](../decisions/0014-alerts-engine-scope.md) (engine and delivery), [0017](../decisions/0017-ipo-tracker-gmp-scope.md) (IPO), [0028](../decisions/0028-user-wishlists-and-notification-channels.md) (channels), [0030](../decisions/0030-intelligent-stop-loss-and-mitra-alert-tools.md) (guardrails), [0040](../decisions/0040-email-design-system.md) and [0114](../decisions/0114-every-notification-email-is-designed.md) (email design), [0049](../decisions/0049-alert-email-guarantee-and-alerts-page.md) (email guarantee), [0085](../decisions/0085-portfolio-guardrail-rules.md) (portfolio rules), [0093](../decisions/0093-pe-valuation-alerts.md) (P/E), [0095](../decisions/0095-funds-on-the-conviction-board.md) (NAV), [0115](../decisions/0115-opt-in-mailings.md) (opt-in mailings) |
| Issue | #656 |
| Last reviewed | 2026-12-24 (read from code; no database or network calls were made for this review). Updated 2026-12-25 for #772 (delivery order, lease and retry, missing-data skips, input hardening). |

## 2. Goals and non-goals

Goals:

- Tell a user, promptly and at most once per crossing, when a rule they set is met.
- Keep every fired alert visible in the app even when every external channel fails.
- Let a user choose email, webhook, Slack, Telegram or WhatsApp relay per account, and test each one.
- Use one code path in hosted and self-host modes, with the differences listed in section 10.
- Never give investment advice. Alert copy states the user's own threshold and the observed value and does not say what to do.

Non-goals (as implemented today):

- No order placement and no buy or sell instructions.
- No holiday calendar. `isNseSession` gates only on weekday and time (`src/lib/alerts/marketHours.ts`).
- No native WhatsApp or SMS integration. WhatsApp is a generic JSON webhook to a user-supplied relay.
- No push notifications and no per-alert channel override. Channels are per user; the only per-alert choice is the alert itself.
- No guaranteed latency. Delivery timing depends on the evaluation schedule (sections 4 and 9).

## 3. User flows

**Create an alert.** The user opens the Alerts page (`src/app/(app)/alerts/page.tsx`, `AlertForm.tsx`). A settings drawer for alerts also exists (`src/components/alerts/AlertSettingsDrawer.tsx`). `AlertForm` posts to `POST /api/alerts`. The body is validated by `createAlertSchema` in `src/lib/alerts/schemas.ts`. The route returns `201` with the stored alert. `source` is never accepted from the client, so every public alert is `user`.

**Symbol check.** A new alert with a `symbol`, from this route or from Mitra's `create_alert` tool, is accepted only when `isPriceableSymbol` (`src/lib/alerts/symbolCheck.ts`) knows it: a tracked index name, a company the data service knows, or a symbol with a live price (ETFs are not in the company list). Otherwise the route answers `422` and Mitra gets an error, and nothing is saved. A data service or price source that cannot be asked does not block the alert. A `valuation_pe` alert on a tracked index is also refused (`422`), because an index has no P/E here (#1016). Guardrails are not created, or announced, for a holding whose symbol fails the same check (#1016). Alerts saved earlier are left as they are.

**Holdings with no alert for a price fall (#1075).** The Alerts and Portfolio pages show `UncoveredHoldings` (`src/components/alerts/UncoveredHoldings.tsx`): how many held symbols have no active alert for a price fall, which ones, what the button will create, and one button. Nothing is created until it is pressed; there is no backfill and fired alerts are not re-armed by it. It is empty when every holding is covered.

- A holding is covered (`watchesPrice`, `src/lib/alerts/coverage.ts`) only by an alert with status `active` that can fire on a fall: on that symbol, `price_threshold` below, `percent_move` down or either, `week52_breach` low, `portfolio_pnl` below, `trailing_stop` or `cumulative_drawdown`; or active `portfolio_rules` with a below-average-cost line, which covers every holding that has a price now (the rules skip the rest). If a price source does not answer, the check reports an error instead of guessing. A drawdown alert on a symbol with no daily price history (ETFs such as GOLDBEES; the data service answers 404) can never fire, so it does not count. An outage of the history service is not treated as "no history". Alerts that only fire on a rise, whole-book `portfolio_pnl`, rules without that line, and P/E, IPO and NAV alerts do not count.
- The press adds the same pair as the guardrails below (`rearm` true, 240-minute cooldown, risk-profile percentages), with `source: user`. It is consent in itself, so the auto-guardrails setting is neither read nor changed.
- Only symbols named in the request and still uncovered get alerts. A per-user lock (`alertCoverLocks`, expires after 60 seconds) stops a double click or a second tab adding the pair twice. It does not cover a holding added at the same moment through `createGuardrailAlertsForHolding`, or an alert created by hand, so those could still overlap.
- A symbol with no price history gets only the trailing stop, and the card says so and why.
- Under the 100-alert limit, holdings are taken in order with all their alerts; from the first that does not fit, the rest are left out. Symbols nothing can price are named and skipped.
- The report of a press is removed once the list no longer agrees with it, for example after the added alerts are paused.
- One in-app `system` notification is written per press. Nothing is emailed or pushed.

**Alert fires.** The evaluation cycle (section 4) finds the condition true, claims the alert transition (compare-and-set, so only one overlapping run wins, and the messages are stored on the alert as `pendingDelivery`), then delivers them (`claimAndDeliver` in `src/lib/alerts/delivery.ts`, which calls `deliverNotification`) and clears each message that went out. An unsent message stays on the alert and a later cycle retries it (ADR 0014, amendment of 2026-12-25). The user sees a bell count (the bell polls `GET /api/notifications` every 60 seconds while the tab is visible and once when it is shown again, `src/components/appshell/NotificationsProvider.tsx`) and, if configured, receives the external messages.

**Read a notification.** `NotificationBell.tsx` lists recent items. Clicking an unread item calls `POST /api/notifications/read` with `{ id }` (`NotificationBell.tsx`). The bell's mark-all control was not checked for its body. The API also accepts `{ all: true }` and `{}`, both of which mark everything. Each item links to its `href`, for example `/stock/<SYMBOL>`, `/funds/<schemeCode>`, `/ipos` or `/portfolio`.

**Configure channels.** `NotificationChannelsCard.tsx` reads and writes `GET` and `PUT /api/settings/notifications`. Each channel is saved encrypted. The card then calls `POST /api/settings/notifications/test` with one channel name. A test sends one real message through that channel only and returns `409` when the channel is not configured.

**Turn alert email on or off.** `EmailAlertsCard.tsx` uses `GET` and `PUT /api/settings/email-alerts`. The setting is on by default. The response includes whether an email would be sent now (`deliverable`), the reason it would not (`blockedBy`, `blockedText`), a masked address and the last outcome.

**Portfolio rules.** `PortfolioRulesCard.tsx` posts `type: portfolio_rules` to `POST /api/alerts`. There is one rules document per user. Saving it replaces the rules and clears `sentKeys`, so a rule that is already true announces once on the next cycle (`upsertPortfolioRules` in `src/lib/alerts/store.ts`).

**IPO alerts.** The IPO page posts two kinds of body to `POST /api/alerts`. A per-IPO alert is `type: ipo` with an `ipoSlug` and a `trigger` (`IpoDetails.tsx`). The standing watch is `type: ipo_watch` (`IposPageClient.tsx`), one per user, upserted by `upsertIpoWatch`.

**Guardrails.** When a holding is added, `createGuardrailAlertsForHolding` (`src/lib/alerts/guardrails.ts`) creates a trailing stop and a drawdown watch for that symbol, unless the user has turned auto-guardrails off or nothing can price the symbol (see Symbol check). A symbol with no daily price history (`hasPriceHistory`, `src/lib/alerts/priceHistory.ts`; an outage of the history service does not count) gets the trailing stop only (#1076). Drawdown watches already saved on such symbols are kept; the Alerts page says they cannot be checked (`uncheckableDrawdown` in the coverage response). Callers are `src/app/api/holdings/route.ts` and `src/app/api/portfolio-import/confirm/route.ts`. A type the user already has an alert of for that symbol, in any status, is not added again, and existing alerts are never changed or removed; if nothing is left to add, nothing is logged or sent (#1093). Each creation is logged to the Mitra activity trail, and the user receives a `system` notification. The guardrail function never throws, so a failure cannot block the holding add. The auto-guardrails toggle is served by `/api/settings/guardrails` (listed in `public/openapi.json`; its handler was not read for this document).

## 4. Architecture

```mermaid
flowchart LR
  subgraph UI["Browser (app shell)"]
    AlertsPage["Alerts page: src/app/(app)/alerts"]
    IpoUI["IPO page: IposPageClient and IpoDetails"]
    Bell["NotificationBell and NotificationsProvider"]
    SettingsUI["NotificationChannelsCard and EmailAlertsCard"]
  end

  subgraph API["Route handlers: src/app/api"]
    RAlerts["/api/alerts GET and POST"]
    RAlert["/api/alerts/id PATCH and DELETE"]
    RNotif["/api/notifications and /api/notifications/read"]
    RSet["/api/settings/notifications, /test and /api/settings/email-alerts"]
    RCron["/api/cron/evaluate-alerts GET and POST"]
    RHold["/api/holdings and portfolio-import confirm"]
  end

  subgraph LIB["Library: src/lib"]
    Store["alerts/store.ts"]
    Eval["alerts/evaluate.ts evaluateAlerts"]
    Evs["alerts/evaluators.ts, ipoAlerts.ts, portfolioRules.ts"]
    Guard["alerts/guardrails.ts createGuardrailAlertsForHolding"]
    Gate["alerts/marketHours.ts isNseSession"]
    Deliver["notifications/deliver.ts deliverNotification and resolveChannels"]
    Policy["notifications/emailPolicy.ts decideEmailRoute"]
    Chan["notifications/channels.ts send functions"]
    Designed["notifications/alertEmail.ts renderDesignedAlert"]
    Templates["emails/emails.ts templates"]
    NStore["notifications/store.ts"]
    UserSet["userSettings.ts"]
    Cost["costs/gate.ts claimEmail"]
    FData["dashboard/fundamentalsApi.ts and iposApi.ts, funds/api.ts"]
  end

  subgraph DB["MongoDB Atlas"]
    Alerts[("alerts")]
    Notifs[("notifications")]
    US[("userSettings")]
  end

  subgraph EXT["External services"]
    FA["fundamentals-api FUNDAMENTALS_API_URL"]
    YF["Yahoo quote fetch: src/lib/dashboard/yahooQuote.ts"]
    Resend["Resend email API"]
    Clerk["Clerk primary email (hosted only)"]
    Hooks["Webhook, Slack, Telegram and WhatsApp relay endpoints"]
  end

  subgraph SCHED["Triggers"]
    CS["Google Cloud Scheduler: */10 in 03-10 UTC, Mon to Fri"]
    VC["Vercel cron: 5 4 * * * daily floor"]
    GHA["GitHub Actions evaluate-alerts: manual dispatch only"]
  end

  AlertsPage -->|"POST"| RAlerts
  AlertsPage -->|"PATCH and DELETE"| RAlert
  IpoUI -->|"POST type ipo or ipo_watch"| RAlerts
  SettingsUI --> RSet
  Bell -->|"GET every 60 s"| RNotif
  RHold --> Guard
  RAlerts --> Store
  RAlert --> Store
  RNotif --> NStore
  RSet --> UserSet
  RSet --> Chan
  CS -->|"POST with bearer"| RCron
  VC -->|"GET with bearer"| RCron
  GHA -->|"POST with bearer"| RCron
  RCron --> Gate
  RCron --> Eval
  Eval --> Store
  Eval --> Evs
  Eval --> Deliver
  Eval --> FData
  FData -->|"quotes, prices, ratios, IPOs, funds"| FA
  FData -->|"quotes first"| YF
  Guard --> Store
  Guard --> Deliver
  Deliver --> NStore
  Deliver --> Policy
  Deliver --> UserSet
  Deliver --> Chan
  Deliver -->|"hosted address lookup"| Clerk
  Chan --> Designed --> Templates
  Chan --> Cost
  Chan --> Resend
  Chan --> Hooks
  Store --> Alerts
  NStore --> Notifs
  UserSet --> US
```

One evaluation cycle, end to end:

```mermaid
sequenceDiagram
  autonumber
  participant Sched as Cloud Scheduler
  participant Route as Cron route
  participant Eval as evaluateAlerts
  participant Mongo as MongoDB
  participant Data as Quotes and data
  participant Deliver as deliverNotification
  participant Out as Email and channels

  Sched->>Route: POST with bearer CRON_SECRET
  Route->>Route: authorize, 503 in production if the secret is unset
  Route->>Route: pausedJob kill switch check
  alt not forced and outside the NSE session
    Route-->>Sched: 200 with ran false
  else inside the session or forced
    Route->>Eval: evaluateAlerts(now)
  Eval->>Mongo: retry pending deliveries first (lease 5 minutes, 5 attempts)
    Eval->>Mongo: listActiveAlerts (active, paused accounts excluded, this deployment's users)
    Eval->>Mongo: listHoldings for each user with a portfolio alert
    Eval->>Data: getQuotes (Yahoo, then fundamentals-api), getIpos, getPrices 1mo, getRatios, getFund
    loop each alert
      Eval->>Eval: evaluate the condition (null means skip)
      Eval->>Eval: decideAlertTransition (patch state)
      Eval->>Mongo: claimAlertTransition (compare-and-set, stores pendingDelivery)
      opt condition met and notify
        Eval->>Deliver: deliverNotification with resolved channels
        Deliver->>Mongo: insert notifications row (in-app)
        Deliver->>Out: email (claimEmail, retries), then webhook, Slack, Telegram, WhatsApp
        Deliver->>Mongo: record last alert email outcome
        Eval->>Mongo: completeDelivery clears each message that went out
      end
    end
    Eval-->>Route: EvaluateSummary
    Route-->>Sched: 200 with ran true and the summary
  end
```

Alert lifecycle for the generic path (`decideAlertTransition` in `src/lib/alerts/evaluators.ts`). Standing alerts `ipo_watch` and `portfolio_rules` do not use this machine; they keep a `sentKeys` list instead and are described in section 5.

```mermaid
stateDiagram-v2
  state "Active and armed" as Armed
  state "Cooling down (disarmed)" as Cooldown
  state "Triggered (one-shot, stops)" as Triggered
  state "Paused" as Paused

  [*] --> Armed : created
  Armed --> Triggered : condition met and rearm is false
  Armed --> Cooldown : condition met, rearm true, not in cooldown
  Cooldown --> Cooldown : condition still met or cooldown running
  Cooldown --> Armed : condition false and cooldown elapsed
  Armed --> Paused : user pauses
  Cooldown --> Paused : user pauses
  Paused --> Armed : user resumes, cooldown cleared
  Triggered --> Armed : user edits or re-activates
  Armed --> [*] : user deletes
  Triggered --> [*] : user deletes
  Paused --> [*] : user deletes
```

Notes on the lifecycle. A `null` evaluation (missing data) changes nothing except `lastEvaluatedAt`. A paused alert never notifies, because `decideAlertTransition` returns early when `status` is not `active`. `trailing_stop` also persists `peakPrice` on every cycle, whether or not it fires.

## 5. Alert types and trigger semantics

| Type | Scope | Parameters (validated in `schemas.ts`) | Fires when | Evaluator and notes |
| --- | --- | --- | --- | --- |
| `price_threshold` | symbol | `direction` above or below; `threshold` > 0 | last price is at or beyond the threshold | `evaluatePriceThreshold`. Uses the live quote. |
| `percent_move` | symbol | `direction` up, down or either; `pct` in (0, 100] | move from previous close is at or past `pct` | `evaluatePercentMove`. Skipped when there is no previous close. |
| `week52_breach` | symbol | `edge` high or low; `withinPct` in [0, 50] | price is within `withinPct` of the 52-week high or low, or beyond it | `evaluate52WeekBreach`. Skipped when the extreme is unknown. |
| `portfolio_pnl` | whole book, or one holding when `symbol` is set | `metric` total_value, unrealized_pnl or unrealized_pnl_pct; `direction`; `threshold` | the metric is at or beyond the threshold | `evaluatePortfolioPnl`, with `computePortfolioMetrics` or `computeHoldingMetrics`. A holding-scoped alert is skipped when the user no longer holds the symbol. `total_value` and `unrealized_pnl` are skipped while any holding has no price (#658). |
| `trailing_stop` | symbol | `trailPct` in (0, 50] | price falls to `peak * (1 - trailPct / 100)` or lower | `evaluateTrailingStop`. The peak only rises. First cycle seeds it from the current price. Guardrails use `trailPct` 10 by default, `rearm` true, cooldown 240 minutes. |
| `cumulative_drawdown` | symbol | `windowSessions` integer in [2, 20]; `pct` in (0, 100] | close is down `pct` or more against the close `windowSessions` sessions earlier | `evaluateCumulativeDrawdown` with `closeNSessionsAgo`, using a 1-month EOD history (for a tracked index, Yahoo's index history, #1016). Skipped when history is short, and history is not requested for a symbol with no quote (#996). Guardrail default: 4 sessions and 15%. |
| `valuation_pe` | symbol | `maxPe` in (0, 1000] | trailing P/E is at or below `maxPe` | `evaluateValuationPe`. P/E from company ratios. A missing or non-positive P/E is never "below". Based on the last reported earnings. |
| `nav_threshold` | mutual fund (`symbol` is null) | `schemeCode`, `fundName`, `direction`, `threshold` | stored daily NAV is at or beyond the threshold | `evaluateNavThreshold`. NAV from `getFund`. Skipped when no NAV is stored. |
| `ipo` | one IPO (`ipoSlug`) | `trigger` opens, last_day, allotment_listing or gmp_threshold; optional `gmpThresholdPct` or `gmpThresholdAbs` | the IPO date equals today (IST), or the GMP magnitude crosses the threshold | `evaluateIpoAlert`. Uses `decideAlertTransition`, so it is one-shot by default. GMP is an unofficial grey-market estimate and the copy says so. |
| `ipo_watch` | the whole IPO list, one per user | `triggers` opens, lastDay, allotmentListing; optional `gmpThresholdPct`; `ipoType` all or mainboard | an IPO event happens today, or GMP magnitude crosses the threshold | `evaluateIpoWatch`. Idempotent through `sentKeys` (`<slug>:<subkey>`). Keys for IPOs that leave the list are pruned. Not a rearm alert. |
| `portfolio_rules` | every holding, one per user | `profitMilestonesPct` (up to 6 levels), `costDrawdownPct` (up to 6 levels, each at most 100), `maxPositionWeightPct` or null, `week52High` | a holding is past its highest milestone or drawdown level, above the weight cap, or at its 52-week high | `evaluatePortfolioRules`. All hits in one cycle go out as one notification. Only the highest level crossed is announced. `sentKeys` holds announced conditions, and a condition that clears can announce again later. Holdings without a live price are skipped, never treated as zero. |

Other rules that apply to every type:

- Each cycle evaluates each active alert once. Failures are counted per alert (section 12).
- `price_threshold`, `percent_move`, `week52_breach` and `trailing_stop` are judged only on a quote whose `as_of` is today in IST, because their message says "today"; otherwise they count as skipped for no data (#1046). Yahoo, the primary source, sends `as_of` as null when it gives no market time (#1053). The backup quote source (`services/fundamentals-api` `/quote`) sets `as_of` to the exchange's own update time, or null when the exchange's stamp cannot be read; a null counts as not today, so that quote is shown but judges none of these alerts (#1052). That backup is BSE only and returns nothing until a `bse_code` is populated (ADR 0126), so a symbol Yahoo cannot price has no quote and its alerts wait.
- A notification is sent on the first evaluation where the condition is true while the alert is armed. This includes a condition that was already true when the alert was created, so a price target already passed fires on the next cycle. A rearm alert does not notify again until it disarms and re-arms (see the lifecycle diagram). A one-shot alert's transition sets `status` to `triggered`.
- Alert copy states the user's own threshold and the observed number. It does not recommend an action.

## 6. API reference

All routes answer `{ success, data, error }` (the cron route also returns `data`). Auth is the session cookie through `getCurrentUserId`. A personal access token can only `GET /api/alerts` and `GET /api/notifications` ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)); it cannot create, change or mark anything. The `/api/settings/*` routes refuse tokens (`allowPat: false`). Cron routes need `Authorization: Bearer <CRON_SECRET>`.

| Method and path | Auth | Request | Response | Source file |
| --- | --- | --- | --- | --- |
| GET `/api/alerts` | session or token | none | `200` with `data` as an array of alerts, newest first | `src/app/api/alerts/route.ts` |
| POST `/api/alerts` | session or token | JSON body validated by `createAlertSchema`: `type`, `symbol` where needed, `params`, optional `note` (200 chars), `rearm`, `cooldownMinutes` (5 to 1440) | `201` for a new alert. `200` for the upserted `ipo_watch` and `portfolio_rules`. `422` on validation failure, on a symbol nothing knows, or when the user already holds 100 alerts (`MAX_ALERTS_PER_USER`) | `src/app/api/alerts/route.ts` |
| PATCH `/api/alerts/{id}` | session or token | any of `params` (checked against the stored type), `note`, `status` (active or paused), `rearm`, `cooldownMinutes` | `200` with the alert. `404` if not the user's. `422` on validation failure | `src/app/api/alerts/[id]/route.ts` |
| DELETE `/api/alerts/{id}` | session or token | none | `200` with `data: null`. `404` if not found | `src/app/api/alerts/[id]/route.ts` |
| GET `/api/notifications?limit=&countOnly=` | session or token | `limit` integer 1 to 100, default 50; `countOnly=1` skips loading rows | `200` with `data` (items, without `meta.email`) and `meta.unread` | `src/app/api/notifications/route.ts` |
| POST `/api/notifications/read` | session or token | `{ id }` marks one; `{ all: true }` or `{}` marks every unread item (`markRead` with no id) | `200` with `data.updated` | `src/app/api/notifications/read/route.ts` |
| GET `/api/settings/notifications` | session only | none | `200` with the channel settings view and `meta.encConfigured` | `src/app/api/settings/notifications/route.ts` |
| PUT `/api/settings/notifications` | session only | optional `slackWebhookUrl`, `telegramBotToken`, `telegramChatId`, `whatsappWebhookUrl`, `customWebhookUrl`. Empty string clears a channel | `200` with the view. `422` on invalid URL or token. `503` if `SETTINGS_ENC_KEY` is not set | `src/app/api/settings/notifications/route.ts` |
| POST `/api/settings/notifications/test` | session only | `{ channel }` where channel is email, slack, telegram, whatsapp or webhook | `200` with the channel result. `409` if the channel is not configured or the email route is skipped | `src/app/api/settings/notifications/test/route.ts` |
| GET `/api/settings/email-alerts` | session only | none | `200` with the email status (section 8) | `src/app/api/settings/email-alerts/route.ts` |
| PUT `/api/settings/email-alerts` | session only | `{ enabled: boolean }` | `200` with the email status | `src/app/api/settings/email-alerts/route.ts` |
| GET `/api/alerts/uncovered` | session only | none | `200` with the uncovered holdings and the default percentages | `src/app/api/alerts/uncovered/route.ts` |
| POST `/api/alerts/uncovered` | session only | `{ symbols }` | `200` with what was added and what was not. `409` while another request is adding. `422` invalid body | `src/app/api/alerts/uncovered/route.ts` |
| POST `/api/cron/evaluate-alerts` | cron bearer | optional `?force=1` or `?force=true` | `200` with `data.ran` and the summary when run, or `ran: false` outside the session. `401`, `503` or `500` as described in section 12 | `src/app/api/cron/evaluate-alerts/route.ts` |
| GET `/api/cron/evaluate-alerts` | cron bearer | same as POST | same as POST | `src/app/api/cron/evaluate-alerts/route.ts` |

Gaps against `public/openapi.json`:

- `GET /api/cron/evaluate-alerts` is implemented and is what Vercel cron calls. `openapi.json` lists only POST, though its description says GET is accepted.
- The `POST /api/alerts` summary in `openapi.json` says "or upsert the IPO watch". It does not mention that `portfolio_rules` is also an upsert that returns `200`.
- Every other path in the table above is listed in `openapi.json`, including `/api/settings/guardrails`.

## 7. Data model

Collections are named in code. Indexes are created lazily, once per process, by each store (non-unique only, so a build cannot fail on existing data).

**`alerts`** (`AlertDocument` in `src/lib/alerts/store.ts`; type `Alert` in `src/lib/alerts/types.ts`)

| Field | Meaning |
| --- | --- |
| `_id` | Alert id, exposed as `id` |
| `userId` | Owner. `local` for the self-host user |
| `type` | One of the 11 alert types in section 5 |
| `symbol` | Upper-case symbol, or null (IPO, NAV, whole-book P&L, rules) |
| `params` | Type-specific parameters (no `type` key) |
| `note` | Optional, trimmed, max 200 characters |
| `status` | `active`, `triggered` or `paused` |
| `rearm` | Whether the alert re-arms after firing |
| `cooldownMinutes` | Default 60 |
| `armed`, `cooldownUntil` | Re-arm gate for rearm alerts |
| `lastEvaluatedAt`, `triggeredAt`, `lastObservedValue` | Evaluation bookkeeping |
| `sentKeys` | Set for `ipo_watch` and `portfolio_rules` only |
| `peakPrice` | `trailing_stop` only |
| `source` | `user`, `auto_guardrail` or `mitra`. Missing values are read as `user` |
| `createdAt`, `updatedAt` | Timestamps |
| `paramsChangedAt` | Optional. Set when an edit changes `params`; the IPO date catch-up counts from it, else from `createdAt` |

**`notifications`** (`NotificationDocument` in `src/lib/notifications/store.ts`): `_id`, `userId`, `kind` (`alert`, `ipo`, `insight`, `system`), `title`, `body`, `href`, `meta` (free-form; stock alerts also carry the `email` data object), `read`, `createdAt`.

**`userSettings`** (read and written in `src/lib/userSettings.ts`): one document per user, holding encrypted channel fields (`*Enc`), `emailAlertsEnabled` (default true) and `lastAlertEmail` (`at`, `status`, `detail`). The exact names of the other encrypted fields were not traced beyond the Slack, Telegram and token ones.

**Indexes** (added in #656, TTL in #660): `alerts` `{userId, createdAt: -1}` and `{status}`; `notifications` `{userId, createdAt: -1}`, `{userId, read}`, and `{createdAt: 1}` (`created_ttl`, `expireAfterSeconds: 7776000` / 90 days). Two singleton alert types (`ipo_watch`, `portfolio_rules`) are upserted without a unique index, so a race could in principle create a duplicate; a unique partial index needs a dedupe first and is tracked in [#657](https://github.com/AnkushGitRepo/marketmitra/issues/657).

**Retention:** `alerts` have no TTL and are not pruned by any job in code. `notifications` carry a 90-day MongoDB TTL index (`NOTIFICATION_TTL_SECONDS = 90 * 24 * 60 * 60`, `created_ttl`) added in #660, and list queries omit `meta.email` while `GET /api/notifications?countOnly=1` returns only `{ unread }` for lightweight polling. Account erasure (`src/lib/account/erasure.ts`, lists `alerts` and `notifications`) removes both, and the purge runs from `src/app/api/cron/account-purge/route.ts`. Notification lists are capped only by the query `limit`.

## 8. Delivery channels and email

**Fan-out.** `deliverNotification` (`src/lib/notifications/deliver.ts`) always inserts the in-app row first. It then tries each external channel present in the `ChannelConfig` in this order: email, webhook, Slack, Telegram, WhatsApp. No channel can stop the others. Each returns a `ChannelResult` (`sent`, `skipped` or `error`). The caller in `evaluate.ts` ignores the return value, so only the email outcome is recorded (section 12).

**`resolveChannels(userId)`** builds the config per user:

- Webhook: the user's `customWebhookUrl`, or else the deployment's `ALERT_WEBHOOK_URL`.
- Slack, WhatsApp relay: the user's saved URL.
- Telegram: the user's bot token and chat id together.
- Email: from `resolveEmailRoute`.

**Email policy** (`src/lib/notifications/emailPolicy.ts`, pure). The user's switch is checked first, so "off" is never reported as a server fault. The result is `send` to an address, or `skip` with one reason:

| Reason | Meaning |
| --- | --- |
| `disabled` | The user turned alert email off |
| `provider_missing` | `RESEND_API_KEY` is not set |
| `no_address` | No address could be resolved |

The address is the Clerk primary email on hosted deployments (a network lookup, only when the other checks pass) and `ALERT_EMAIL_TO` on self-host.

**Send path** (`sendEmail` in `src/lib/notifications/channels.ts`):

1. Render. `renderDesignedAlert` (`src/lib/notifications/alertEmail.ts`) picks, in order: a morning-brief design when `meta.morningBrief` parses; the stock-alert design (`buildAlertEmail` in `src/emails/emails.ts`) when `meta.email` parses against its schema; otherwise the generic notice (`buildNoticeEmail`). If rendering throws, the plain HTML and text from `renderEmail` are used.
2. Gate. `claimEmail` (`src/lib/costs/gate.ts`) checks the email kill switch and the daily email limit. Either one returns an error without sending.
3. Send. Resend, from `ALERT_EMAIL_FROM` or the default `onboarding@resend.dev`, with `replyTo` from `EMAIL_REPLY_TO`. Up to 3 attempts with 400 ms and 1200 ms waits. Only rate limits, 5xx responses and network errors are retried (`isTransientEmailError`).
4. Record. `recordAlertEmailResult` stores `sent`, `skipped` or `failed` with a detail. A failure is also written to the event log with a masked address (`maskEmail`).

**Webhook, Slack, Telegram and WhatsApp.** Each uses `safeOutboundFetch` with a 5 second timeout (`src/lib/security/outbound.ts`). The generic webhook POSTs `{ kind, title, body, href, meta }`. Slack posts `{ text }` in Slack markdown. Its host is pinned to `hooks.slack.com` only on hosted deployments (`outboundOptions` passes `allowedHosts` only when hosted). Telegram calls the Bot API `sendMessage` with Markdown escaping, and always uses `api.telegram.org`. WhatsApp reuses the generic webhook call and labels the result `whatsapp`. The app does not read or echo response bodies.

**Templates** (`src/emails/registry.ts`). The `alert` entry covers stock alerts that have a live quote. The `notice` entry covers all other notifications, including IPO, NAV, valuation, portfolio, guardrail and system notices. The `alert` name is in `src/emails/render.ts` `TEMPLATE_NAMES` (the `notice` name was not checked there). The `alert` template is fed by `src/lib/alerts/emailModel.ts` (`alertEmailData`), which returns `null` for alert types the design does not cover and for missing quotes, so those alerts get the notice design.

**Email status shown to users** (`src/lib/notifications/emailStatus.ts`): `enabled`, `deliverable`, `blockedBy`, `blockedText`, a masked `maskedTo`, and the last outcome. The status and the send path use the same `decideEmailRoute`, so a passing test means a real alert would arrive.

## 9. Configuration

Names only. Values are never recorded in this document.

| Name | Where | Purpose |
| --- | --- | --- |
| `CRON_SECRET` | server env; GitHub repo secret | Bearer token for cron routes. Required in production |
| `CRON_TARGET_URL` | GitHub repo variable | Overrides the URL the manual workflow calls |
| `NODE_ENV` | server env | When `CRON_SECRET` is unset the cron route returns `503`, except on a self-host install in development (not hosted, not Vercel, not `production`) |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | server env | `hosted` turns on hosted behaviour (`isHosted`) |
| `NEXT_PUBLIC_APP_URL` | server env | Base of links in notifications and emails |
| `RESEND_API_KEY` | server env | Enables email. Without it, email is skipped |
| `ALERT_EMAIL_FROM` | server env | Sender address. Hosted needs a verified domain |
| `ALERT_EMAIL_TO` | server env | Self-host address for alert email |
| `EMAIL_REPLY_TO` | server env | Optional Reply-To on every email |
| `EMAIL_CONTACT_LINE` | server env | Contact line in the designed email footer |
| `ALERT_WEBHOOK_URL` | server env | Fallback generic webhook for users without their own (section 10) |
| `SETTINGS_ENC_KEY` | server env | Encrypts saved channel secrets. Without it, saving channels returns `503` |
| `FUNDAMENTALS_API_URL` | server env | fundamentals-api base URL. Defaults to `http://localhost:8420` in code |
| `GCP_PROJECT` | operator shell, for `scripts/setup-cloud-scheduler.sh` | Project for the Cloud Scheduler jobs |

Schedules (for operators):

- Cloud Scheduler job `marketmitra-evaluate-alerts`, `*/10 3-10 * * 1-5` in `Etc/UTC`, 90 second deadline (`scripts/setup-cloud-scheduler.sh`). This is 08:30 to 16:20 IST, and the route's own session gate narrows it to 09:15 to 15:35 IST.
- Vercel cron `/api/cron/evaluate-alerts`, `5 4 * * *` (`vercel.json`), 09:35 IST. This is the daily floor. The route still applies the session gate.
- GitHub Actions `evaluate-alerts` (`.github/workflows/evaluate-alerts.yml`) runs only on `workflow_dispatch`, with an optional `force` input.
- Self-host: the running app checks by itself (#1046, `src/lib/scheduler/localAiSchedule.ts`). Every 10 minutes inside the NSE session (`isNseSession`), and once at start when the session is open, it calls `evaluateAlerts`, which for a non-hosted install serves only the user `local`, unsent messages included, so a shared database is safe. It skips while the scheduled-jobs kill switch is on, writes no public run history, logs a failure as `scheduler:local-alerts`, and has its own run slots so a slow analyst run does not hold it back. `LOCAL_AI_SCHEDULE=off` turns it off together with the other local jobs. It never runs on the hosted site. Nothing is checked while the app or the machine is off, and a price that moved and came back in that time raises no alert. A self-hoster's own scheduler on the route still works; each alert change is claimed once, so two callers do not send twice.

## 10. Hosted vs self-host behaviour

| Concern | Hosted (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`) | Self-host |
| --- | --- | --- |
| Users served by the evaluator | Every user except `local` (`servesUser`) | Only `local` |
| What starts a check | Cloud Scheduler and the daily Vercel cron | The running app's own timer (section 9) |
| Alert email address | Clerk primary email, looked up per send | `ALERT_EMAIL_TO` |
| Outbound webhook URLs | `https` only, no private or loopback hosts | `http` and private hosts allowed (for local automation tools) |
| Slack host | Pinned to `hooks.slack.com` | Not pinned: the saved URL can point at any host that passes the self-host rules |
| Telegram host | Pinned to `api.telegram.org` (hard-coded in `sendTelegram`) | Same |
| Sender | Needs a verified `ALERT_EMAIL_FROM` domain | The default sender only reaches the Resend account owner's address (comment in `channels.ts`) |
| Current user | Clerk user id from the session | `getCurrentUserId()` returns `local` |

`ALERT_WEBHOOK_URL` is a self-host convenience only. Until #656 it also applied on hosted deployments, so an operator who set it received other users' alert messages; `resolveChannels` now ignores it when `isHosted()` is true.

## 11. Security and privacy considerations

What the code does today:

- Cron routes compare the bearer token in constant time (`bearerMatches` and `secretsEqual` in `src/lib/security/secrets.ts`). Without `CRON_SECRET`, the route returns `503`; only a self-host install in development (not hosted, not Vercel, not a production build) runs without one (`authorizeCronOrSelfHost`).
- A kill switch (`pausedJob`) and the email switch and daily limit (`claimEmail`) can stop the cycle or email without a deploy.
- Webhook URLs are validated when saved and again before each send (`validateOutboundUrl`). Responses from user URLs are never returned to the client.
- Channel secrets are stored encrypted with `SETTINGS_ENC_KEY`. The save route refuses to store them without it.
- The alert creation route does not accept `source`, so clients cannot mark an alert as created by Mitra or by guardrails (`src/lib/alerts/schemas.ts`).
- Fallback HTML escapes its values. Telegram text escapes Markdown special characters. Slack text escapes `&`, `<` and `>` so titles cannot form links or mentions (#772).
- Provider error text is not stored or shown: a failed email shows a fixed status, and the detail goes to the event log with addresses removed (#772).
- Log lines mask the address (`maskEmail`).
- A refused request answers with one line naming the first bad field (`validationMessage`), not the raw Zod output. A failure to render a designed email or to record a delivery outcome is written to the event log (#661).
- Every email and message carries the "Not investment advice" line. Alert copy quotes the user's threshold and the observed number only.
- Personal access tokens can read alerts and notifications only. Settings routes and every write refuse them.

Privacy points to note:

- The generic webhook and the WhatsApp relay receive the full `meta` object. For stock alerts, `meta.email` can carry holding detail (`holdingImpact` and `holdingDetail`, set when the user holds the stock). A user who points the webhook at a third-party service sends that detail to it. Slack and Telegram receive only the title, body and link.
- Notification `meta` is stored in MongoDB in the same form.
- Hosted notifications are readable only by the owning user through the API (`userId` filter on every query in the notifications and alerts stores).

## 12. Failure modes and degradation

| Failure | Effect | Handling |
| --- | --- | --- |
| fundamentals-api unreachable | Price, ratio, NAV, company and history calls return `null`. `getIpos` and `fetchFundamentalsApiQuotes` return `[]` | `getJson`, `getIpos` and `fetchFundamentalsApiQuotes` catch and return null or `[]`. Alerts that need that data are skipped and counted in `skippedNoData`. Yahoo still supplies quotes it has. The IPO-watch row below is the exception. |
| IPO list unavailable or empty during an IPO-watch cycle | The watch is skipped, so no sent key is forgotten | `getIposOrNull` and the empty-list check in `evaluateAlerts` |
| Yahoo quote fetch fails for a symbol | That symbol is taken from fundamentals-api instead (Yahoo is the primary source) | `fetchYahooQuotes` catches per symbol. Only symbols Yahoo missed are requested from fundamentals-api |
| Symbol cannot be checked at creation | The alert is saved | `isAlertableSymbol` refuses only on a definite answer |
| Symbol has no quote from either source | Its alerts are skipped | `evaluateOne` returns `null`; counted in `skippedNoData`, never treated as "not triggered" |
| MongoDB unavailable | `listActiveAlerts` throws and the whole cycle fails | Cron route returns `500` and logs the error |
| One alert throws | That alert is counted in `errors` and the loop continues | The catch writes a `logEvent` error with the alert id and type (#656) |
| A shared lookup (quotes, drawdown history, ratios, fund NAV) throws | The alerts that needed it are skipped as no-data; the other alerts still run | Each prefetch is guarded, counted in `errors` and logged (#656) |
| Notification insert fails, or the run is killed, after the claim | The message stays in `pendingDelivery` and a later cycle sends it, up to five attempts | `delivery.ts` |
| `RESEND_API_KEY` missing | Email is skipped and recorded as `skipped` with a reason | `emailPolicy` |
| Resend transient error | Retried up to 3 attempts | `retryWithBackoff` with `isTransientEmailError` |
| Resend permanent error (sender, address, domain) | Recorded as `failed`; logged | Not retried |
| Email kill switch or daily limit | Recorded as `failed` with the gate reason | `claimEmail` |
| Webhook, Slack, Telegram or WhatsApp error | Returned as an `error` result and logged as a warning; not retried | `deliverNotification` never throws once the in-app record is written |
| Outside the NSE session | `ran: false`, no evaluation | Route session gate. `force` overrides |
| Account paused or pending deletion | Its alerts are not loaded | `pausedUsersExcluded` in `listActiveAlerts` |
| Holding has no live price (portfolio rules) | Not announced; its condition keys drop, so it can announce again later | `evaluatePortfolioRules` |
| Trailing stop has no quote | Only `lastEvaluatedAt` is stamped | `evaluateTrailingStopAlert` |
| Alert email data cannot be built | Plain email is sent instead of the designed one | `withEmailData` and `renderDesignedAlert` |
| Guardrail creation fails | Holding add still succeeds; no guardrail; nothing reported | `createGuardrailAlertsForHolding` returns `[]` |
| Cycle exceeds 60 s on Vercel | Function stops; alerts after the stop point are not evaluated that cycle | `maxDuration` is 60. Alerts are processed sequentially. Not measured |

Open questions:

- **Lost notification after a state change.** Resolved in #772 (closes #657): the message is stored with the claim and retried, at most five attempts, until it is sent. Delivery is at-least-once only when a run dies between the in-app write and the clear.
- **Duplicate messages for `ipo_watch`.** Resolved in #772 (closes #657): keys are claimed before sending, and an empty or failed IPO list skips the alert instead of forgetting what was announced.
- **Peak reset on resume.** Resolved in #656: editing an alert's parameters now clears `peakPrice`. Resuming without editing still keeps the old peak, which matches the comment on `TrailingStopParams` only partly; decide in [#657](https://github.com/AnkushGitRepo/marketmitra/issues/657).
- **Timestamp inconsistency.** `evaluateWatchAlert` stamps `new Date()` instead of the cycle's `now`. Minor, but it differs from every other branch.
- **Cycle time.** Every alert runs sequentially with its own writes, email retries (up to about 1.6 seconds of waits plus provider time) and lookups. No measurement was found in code for a cycle with many alerts, so the 60 second limit may be reached. Not verified.
- **Index coverage.** Resolved in #656 (section 7).
- **Channel failure visibility.** Webhook, Slack, Telegram and WhatsApp results are discarded by the evaluator. A user whose Slack URL has broken gets no signal except through the test button.
- **ADR 0014 status.** The ADR header still says "no code written yet", and its body describes a single per-alert optional `webhookUrl`. The code has per-user channels (ADR 0028) and no per-alert webhook. The code wins. Email, Resend and the daily cron floor were added by later amendments in the same ADR.
- **Trigger section of ADR 0014** (lines 130 to 200) was not fully read for this review. Trigger semantics here come from the code.

## 13. Testing

Unit tests (Vitest, node environment):

| File | Covers |
| --- | --- |
| `src/lib/alerts/evaluators.test.ts` | Pure evaluators, `decideAlertTransition`, `snapshotFromQuote` |
| `src/lib/alerts/evaluate.test.ts` | `evaluateAlerts` (the cycle); mocking approach not reviewed line by line |
| `src/lib/alerts/ipoAlerts.test.ts` | IPO alerts and IPO watch |
| `src/lib/alerts/portfolioRules.test.ts`, `rulesForm.test.ts` | Portfolio rules and form mapping |
| `src/lib/alerts/portfolioMetrics.test.ts` | Portfolio and holding metrics |
| `src/lib/alerts/guardrails.test.ts` | Guardrail creation |
| `src/lib/alerts/coverage.test.ts`, `coverHoldings.test.ts`, `coverLock.test.ts`, `src/components/alerts/uncoveredText.test.ts`, `src/app/api/alerts/uncovered/route.test.ts` | Uncovered holdings (#1075) |
| `src/lib/alerts/marketHours.test.ts` | The NSE session gate |
| `src/lib/alerts/mitraBounds.test.ts`, `stockAlertTypes.test.ts` | Bounds for Mitra-created alerts and the stock-type list |
| `src/lib/alerts/emailModel.test.ts` | Alert email data |
| `src/lib/notifications/channels.test.ts` | The external channel senders (contents not reviewed line by line) |
| `src/lib/notifications/deliver.test.ts` | Fan-out and channel resolution |
| `src/lib/notifications/emailPolicy.test.ts` | Email routing and transient errors |
| `src/lib/notifications/alertEmail.test.ts`, `briefEmailRender.test.ts` | Designed-email selection and rendering |
| `src/emails/emails.test.ts`, `registry.test.ts`, `testSend.test.ts` | Templates and the registry |
| `src/lib/email/replyTo.test.ts`, `diagnosis.test.ts` | Reply-To parsing and email diagnosis |
| `src/app/(app)/alerts/alertView.test.ts` | Alert view helpers on the page |

Route tests:

| File | Covers |
| --- | --- |
| `src/app/api/cron/evaluate-alerts/cron.route.test.ts` | Cron auth (503, dev bypass, 401, pass), the session gate, `force`, and the 500 response on failure |
| `src/app/api/alerts/alerts.route.test.ts` | `/api/alerts` routes |
| `src/app/api/notifications/notifications.route.test.ts` | `/api/notifications` routes (confirm whether `/read` is covered; not checked) |

Not covered by a test file found in this review:

- `src/app/api/settings/notifications/route.ts`, `.../test/route.ts` and `src/app/api/settings/email-alerts/route.ts` have no route test.
- `src/app/api/alerts/[id]/route.ts` (PATCH and DELETE) has no dedicated test file, although `alerts.route.test.ts` may cover it (not checked).
- `src/components/alerts/*` and `src/app/(app)/alerts/*` components have no component tests except `alertView.test.ts`.
- Playwright: `e2e/portfolio.spec.ts` mentions default alerts only in a code comment. No e2e spec was found that creates an alert, waits for it to fire, or checks a notification.
- Real Resend, Slack, Telegram and webhook delivery were not exercised. Tests mock the providers.

## 14. Related ADRs and archive docs

- ADRs: [0010](../decisions/0010-deployment-mode-gate.md), [0014](../decisions/0014-alerts-engine-scope.md), [0017](../decisions/0017-ipo-tracker-gmp-scope.md), [0028](../decisions/0028-user-wishlists-and-notification-channels.md), [0030](../decisions/0030-intelligent-stop-loss-and-mitra-alert-tools.md), [0040](../decisions/0040-email-design-system.md), [0049](../decisions/0049-alert-email-guarantee-and-alerts-page.md), [0085](../decisions/0085-portfolio-guardrail-rules.md), [0093](../decisions/0093-pe-valuation-alerts.md), [0095](../decisions/0095-funds-on-the-conviction-board.md), [0114](../decisions/0114-every-notification-email-is-designed.md), [0115](../decisions/0115-opt-in-mailings.md)
- Archive: [alerts engine build detail](../archive/alerts-engine.md)
- Related: [`docs/architecture.md`](../architecture.md), [`docs/api-surface.md`](../api-surface.md), [`docs/data-sources.md`](../data-sources.md), [`public/openapi.json`](../../public/openapi.json), [`docs/CODEMAP.md`](../CODEMAP.md)

## Review log

Reviewed 2026-12-24 by five read-only reviewers (code, security, design, senior developer, optimizer). The project manager and senior developer (maintainer's agent) verified every finding at its line before deciding. Reviewers produce false positives, so only verified findings are listed.

### Decisions

| # | Finding (reviewer) | Verified | Decision | Where |
| --- | --- | --- | --- | --- |
| 1 | Overlapping runs can double-fire; no compare-and-set; delivery order differs by branch; Vercel and Cloud Scheduler both fire at 04:00 UTC (code, senior dev) | Yes | **Fixed** in #772: compare-and-set claim, one delivery order, Vercel cron moved to 04:05 UTC (ADR 0014 amendment) | #772 (closes #657) |
| 2 | Portfolio rules and IPO watch re-announce after a data gap (code, page author) | Yes | **Fixed** in #772: sent keys survive a gap, and weights are judged only when every holding is priced | #772 (closes #657) |
| 3 | `total_value` alert can fire on a partial total (senior dev) | Yes, but a test asserted it as design | **Fixed** in #772: rupee total and unrealised P&L are skipped while any holding is unpriced (counted in `skippedNoData`); the percentage metric still uses priced holdings | #772 (closes #658) |
| 4 | No indexes on `alerts` and `notifications` (optimizer, senior dev) | Yes | **Fixed** (non-unique indexes) | commit 804cc60 |
| 5 | A failed shared prefetch aborts the whole cycle (code, optimizer) | Yes | **Fixed** with tests | commit 804cc60 |
| 6 | Per-alert catch swallows the error (code, senior dev) | Yes | **Fixed**: logged with alert id and type | commit 804cc60 |
| 7 | No per-user alert cap (security, code, senior dev) | Yes | **Fixed**: 100 per user, 422 above it | commit 804cc60 |
| 8 | A parameter edit un-pauses an alert and keeps the old trailing-stop peak (code) | Yes | **Fixed** (`statusAfterEdit`, tested) | commit 804cc60 |
| 9 | `EMPTY` summary returned by reference (code) | Yes | **Fixed** | commit 804cc60 |
| 10 | Bell polls in hidden tabs (optimizer) | Yes | **Fixed** | commit 7fadf6d |
| 11 | Form error not announced; native validation pre-empts it; toggle has no catch; emoji as icons (design) | Yes | **Fixed** | commit 7fadf6d |
| 12 | Hosted `ALERT_WEBHOOK_URL` receives every user's alerts (found while writing this page) | Yes | **Fixed** with tests | alerts review PR of 2026-12-24 |
| 13 | Evaluation loop is sequential, per-fire lookups, unbounded quote fan-out, no time budget (optimizer, senior dev) | Yes | New issue (larger refactor) | [#659](https://github.com/AnkushGitRepo/marketmitra/issues/659) |
| 14 | Notification retention and heavy `meta` in the bell list (optimizer, senior dev) | Yes | New issue (needs a retention decision) | [#660](https://github.com/AnkushGitRepo/marketmitra/issues/660) |
| 15 | Cron route has its own dev-open `authorize()`; unsubscribe key falls back to `CRON_SECRET`; Slack not escaped; raw provider error shown; symbol pattern; Zod dump; `new Date()` vs `now` (security, code, senior dev) | Yes | **Fixed** except the key requirement: cron auth in #762; Slack escaping, provider error text, symbol shape, the Zod dump on `/api/alerts` and `now` in the cycle in #772; the remaining settings routes, event-log logging, the summary and old unsubscribe links in #661. Open: whether hosted must require `EMAIL_UNSUBSCRIBE_SECRET` (maintainer decision) | #762, #772, [#661](https://github.com/AnkushGitRepo/marketmitra/issues/661) |
| 16 | Bell menu semantics, touch targets, tokens, glyph icons, confirmations, validation on blur (design) | Yes | New issue | [#662](https://github.com/AnkushGitRepo/marketmitra/issues/662); bell semantics and touch targets fixed |
| 17 | Webhook and WhatsApp relay receive the full `meta`, including holding detail (page author) | Yes | Accepted as is: the user chose that endpoint; documented in section 11 | n/a |
| 18 | `getQuotes` per-symbol Yahoo calls without a timeout (senior dev) | Yes | **Partly fixed** in #776 (Yahoo requests time out after 10 s); the sequential loop and fan-out remain in #659 | #776, [#659](https://github.com/AnkushGitRepo/marketmitra/issues/659) |

Rejected outright: none. Two items were downgraded: the security reviewer's SSRF and IDOR checks found nothing, so they are listed as solid, not as findings.

### Outcome

- Fixes: 9 code fixes plus one privacy fix, all with tests where logic changed (4,589 tests pass; lint and typecheck clean).
- Follow-ups: #657 to #662. #657 and #658 are closed by #772; #661 is partly done.
- Later PRs on this page: #772 (delivery and missing-data fixes, ADR 0014 amendment of 2026-12-25), #776 (Yahoo timeouts). Verified in code by reading, not by running production or a browser.
- To confirm after the maintainer deploys (not verified yet):
  - `alerts` and `notifications` in Atlas show the new indexes (`user_created`, `status`; `user_created`, `user_read`), built on first use.
  - The 101st alert on the hosted site is refused with "You can keep up to 100 alerts".
  - A paused alert stays paused after a threshold edit.
  - With `ALERT_WEBHOOK_URL` set on the hosted site, users without their own webhook no longer post to it.
  - A background tab does not poll `/api/notifications`, and refreshes once when shown.
- **The alert form error is announced with the "Error:" prefix.**

**Update, 2026-12-26 (#662, completed):** `NotificationBell` already uses `role="group"`, `aria-expanded`, `aria-controls` and `useDismiss` (Esc + focus return); this PR adds `44px` coarse touch targets on `Mark all read` and notification items, explains why `"Send test email"` is disabled when email alerts are off (`title` + visible hint), and replaces all remaining raw `#fff` and sub-`12px` rules across `NotificationBell` and Alerts CSS modules with theme tokens and `12px`.

**Update, 2026-12-27 (#660, completed):** Added a 90-day MongoDB TTL index (`created_ttl`, `NOTIFICATION_TTL_SECONDS`) on `notifications.createdAt`, projected out `meta.email` from `listNotifications` and `listRecentAlerts` so email payloads stay out of list responses, added `GET /api/notifications?countOnly=1` returning `{ unread }` without loading rows, and added route tests in `src/app/api/notifications/route.test.ts`.

**Update, 2026-12-31 (#1016):** the symbol check is shared with watchlist and board writes, drawdown alerts on an index can now fire (including ones saved earlier), P/E alerts on an index are refused, and guardrails skip a symbol nothing can price. BSE-only stocks are still not quoted by the alert path, and a P/E alert on an ETF is still accepted though no ratios exist for it. Verified by unit tests with mocked lookups; not checked against the live data service or Yahoo.

**Update, 2026-12-31 (#1010):** `POST /api/alerts` and Mitra's `create_alert` refuse a symbol that does not exist. Verified by unit tests with mocked lookups; not checked against the live data service or Yahoo.

**Update, 2026-12-31 (#1075):** holdings with no alert for a price fall are now listed on Alerts and Portfolio, with one button for the default pair. Verified by unit tests with mocked storage; not run against a database or in a browser, so the layout at phone width and the lock against real MongoDB are unverified. To confirm after deploy: on an account with an uncovered holding, both pages name it, one press adds two alerts and one in-app notification, and no email arrives.
