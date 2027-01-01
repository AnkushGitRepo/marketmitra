# Mitra Advisor

## 1. Summary and status table

Mitra Advisor is an **opt-in, recommend-only** decision-support section for the owner's own long-term investing. It lives at `/advisor` (six sub-pages) and under `/api/advisor/*`, and it feeds Mitra chat a read-only view of the user's policy. It is switched on by one server-side flag, `ADVISOR_MODE=enabled`, and on the hosted site it is further limited to users listed in `ADMIN_USER_IDS` ([ADR 0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md)).

What it does today, in one line each:

- **Holds the user's rulebook.** A saved Investment Policy (allocation, contribution, limits, exclusions, cooldown) validated by Zod and re-validated on every read (`src/lib/advisor/policy/schema.ts:23-97`, `src/lib/advisor/policy/store.ts:27-29`).
- **Computes a monthly plan and fit checks in code.** No model is involved in allocation, fit, the screen, the kill monitor or performance (`src/lib/advisor/allocation/core.ts:83`, `src/lib/advisor/diagnostics/fit.ts:35`).
- **Screens one NSE stock** against seven measured gates and writes a **cited memo** from its annual report through the user's own AI key (`src/lib/advisor/screen/rules.ts`, `src/lib/advisor/memo/service.ts:20`).
- **Records recommendations in a decision journal** and watches each one's **kill criteria** with no AI call (`src/lib/advisor/journal/killMonitor.ts:109`).
- **Measures paper performance** against a Nifty 50 index fund, forward only (`src/lib/advisor/performance/paper.ts:140`).
- **Puts Mitra on the policy** when the user asks about markets or buying a dip, with read-only tools and a cooldown (`src/lib/advisor/behaviour/chat.ts:25`).

| Item | Status |
| --- | --- |
| Feature state | Built and in use on the local install (Phase 1 per ADR 0035, extended by 0064). Hosted use is limited to admins (ADR 0070). |
| Pages | `/advisor` overview, `/advisor/journal`, `/advisor/research`, `/advisor/screen`, `/advisor/performance`, `/advisor/policy` |
| API | 11 route files, 15 method handlers under `/api/advisor/*` plus the cron route (section 6) |
| Scheduled work | Thesis (kill-criteria) review every 6 hours, **local install only**, run by the in-process local scheduler (section 5.9) |
| Recommend-only | Yes. No broker, no order code, no write tool for Mitra (section 11) |
| This page | Written from the code, then reviewed (section 15). Updated 2026-12-30 for #892 and #900 (kill criteria on periods without a meaningful number) |
| Five-agent review | Done 2026-12-25 under issue [#757](https://github.com/AnkushGitRepo/marketmitra/issues/757) (section 15); follow-ups #758 to #760 |

## 2. Goals and non-goals

**Goals (what the code is built to do)**

- Help a long-term investor follow their **own written rules**: contribute on schedule, stay inside position and sector limits, and avoid acting on a fall without re-reading the policy.
- Keep every number a number a rule computed. A model may only explain text it was given and must cite it (ADR 0035).
- Make a stock thesis explicit: a memo, a recorded price, a set of exit triggers, then an honest record of what the user actually did.
- Stay **off the hosted public product** unless an admin turns it on for themselves (ADR 0070).

**Non-goals (stated in code or the disclaimer)**

- No orders, no broker, no account linkage. Disclaimer: "It never places orders or touches a broker" (`src/lib/advisor/disclaimer.ts:13`).
- No return promises, price targets or "buy this" language. The memo prompt forbids it (`src/lib/advisor/memo/prompts/v1.ts`, rule 6) and the chat addenda forbid buy or sell suggestions during stress (`src/lib/advisor/behaviour/guard.ts:97-105`).
- No backtest. Performance is forward tracking only (`src/app/api/advisor/performance/route.ts:8-10`).
- No tax calculation. `taxAware` only means "rebalance with new money and do not sell" (`src/lib/advisor/allocation/core.ts:141-142`).
- No public or anonymous access. The chat tools are deliberately kept off the anonymous MCP endpoint (`src/lib/advisor/chatTools.ts:9-12`, ADR 0019); the platform API list also excludes `/api/advisor` (`src/lib/ai/platformApi.ts:26`).

## 3. User flows

1. **First visit.** The layout shows the acceptance gate until the disclaimer is accepted (`src/app/(app)/advisor/layout.tsx:16-23`, `src/components/advisor/AcknowledgeGate.tsx`). Acceptance is stored with a version number; a bump in `DISCLAIMER_VERSION` re-prompts everyone (`src/lib/advisor/disclaimer.ts:5`, `src/lib/advisor/policy/store.ts:42`).
2. **Overview (`/advisor`).** Works with no saved policy: a preset (Conservative, Balanced, Aggressive) supplies limits until the user saves one. Shows limit bars, a holdings-synced decision tracker, a drawdown review, a deployment simulator and a stress tester (ADR 0064; `src/app/(app)/advisor/page.tsx`).
3. **Policy (`/advisor/policy`).** Edit the form or import a JSON file. The page parses the file, then sends it to `PUT /api/advisor/policy`, which validates it again on the server (`src/components/advisor/PolicyForm.tsx`, `src/app/api/advisor/policy/route.ts:33-50`). A saved policy that cannot be read shows no form, so one Save cannot overwrite it. A read that fails on the database answers 503 and PUT refuses. A stored policy that no longer passes validation answers 409 on reads and PUT, and is replaced only when the user asks (`PUT ...?replace=1`) (#771; `src/lib/advisor/policy/readError.ts`).
4. **Screen (`/advisor/screen`).** Enter an NSE symbol. The page shows every gate with its measured value and whether the company is eligible (`src/components/advisor/ScreenClient.tsx`).
5. **Research memo (`/advisor/research`).** Write a memo for a symbol (needs an AI key). Stored memos are shown back by symbol (`src/components/advisor/MemoClient.tsx`).
6. **Record a recommendation.** From a memo, record the stock with its price at that moment and its kill criteria, or record "this month's plan". Recording is not executing (`src/app/api/advisor/journal/route.ts:28-83`).
7. **Journal (`/advisor/journal`).** Mark each entry followed, ignored or modified (with the amount actually invested). Shows any kill criteria that have fired (`src/components/advisor/JournalClient.tsx`, `src/app/api/advisor/journal/[id]/route.ts`).
8. **Performance (`/advisor/performance`).** The recorded stock picks as paper purchases against the same rupees in the index fund, with a trailing-benchmark warning once the cohort is old enough (`src/components/advisor/PerformanceView.tsx`).
9. **Mitra chat.** When the user has a policy and has accepted the disclaimer, Mitra sees the policy and five read-only advisor tools. A "buy the dip" question switches Mitra to advisor-only tools (section 5.10).

## 4. Architecture

### 4.1 Component flowchart

```mermaid
flowchart LR
  subgraph UI["Advisor UI (app router)"]
    LAY["advisor layout and gate"]
    PG["six pages, each calls advisorPageUser"]
    CMP["components/advisor"]
  end
  subgraph API["Route handlers"]
    GATE["advisorGate in guard.ts"]
    ROUTES["11 route files under api/advisor"]
    CRON["api/cron/advisor-review"]
  end
  subgraph LIB["lib/advisor (pure where possible)"]
    FLAG["flag.ts isAdvisorEnabled"]
    ALLOC["allocation/core.ts plan"]
    DIAG["diagnostics fit overview stress"]
    SCR["screen config rules fetch"]
    MEMO["memo service run cite sources"]
    JRN["journal store review killMonitor"]
    PERF["performance service paper"]
    BEH["behaviour chat dip guard"]
    TOOLS["chatTools.ts five read-only tools"]
  end
  subgraph EXT["Outside the Advisor"]
    CHAT["Mitra chat routes api ai chat and mitra messages"]
    SCHED["local scheduler localAiSchedule"]
    FUND["fundamentals-api via fundamentalsApi"]
    AIKEY["user AI key provider"]
    NOTE["notifications deliverNotification"]
    DB[("MongoDB advisor collections")]
  end
  LAY --> FLAG
  PG --> GATE
  CMP --> ROUTES
  ROUTES --> GATE
  GATE --> FLAG
  ROUTES --> ALLOC
  ROUTES --> DIAG
  ROUTES --> SCR
  ROUTES --> MEMO
  ROUTES --> JRN
  ROUTES --> PERF
  CRON --> FLAG
  CRON --> JRN
  SCHED --> JRN
  CHAT --> BEH
  BEH --> TOOLS
  BEH --> FLAG
  MEMO --> AIKEY
  BEH --> AIKEY
  SCR --> FUND
  DIAG --> FUND
  PERF --> FUND
  MEMO --> FUND
  JRN --> NOTE
  JRN --> DB
  ROUTES --> DB
  BEH --> DB
```

### 4.2 Main request sequence (memo or screen)

The memo request is the heaviest path. The screen request is the same without the filing and model steps. See section 5.6 for the logic.

```mermaid
sequenceDiagram
  participant U as User browser
  participant R as POST api advisor memo
  participant G as advisorGate with ack
  participant S as screenSymbol
  participant FD as fundamentalsApi
  participant FS as fundamentals-api extract text
  participant M as generateMemo
  participant LLM as user AI key model
  participant DS as decision model Gemini only
  participant DB as advisor_memos
  U->>R: POST symbol with optional filing URL or text
  R->>G: check flag user and disclaimer
  G-->>R: ok with server user id
  R->>R: Zod body check symbol pattern and filing limits
  R->>S: createMemo with the user AI config
  S->>FD: company financials ratios shareholding prices
  FD-->>S: data cached by Next fetch revalidate
  S-->>R: screen result computed in code
  alt screen not passed and allowIneligible not set
    R-->>U: 409 no memo written
  else continue
    R->>FS: extract text from filing URL or annual report
    FS-->>R: text up to 150 pages
  end
  R->>M: passages and screen facts
  loop at most 2 attempts
    M->>LLM: system prompt and sources max output 6000 tokens
    LLM-->>M: JSON memo
    M->>M: validate citations quotes and numbers
    M->>DS: trade advice check Gemini keys only
  end
  M-->>R: memo or rejected after 2 attempts
  R->>DB: save memo with sources and screen snapshot
  R-->>U: 200 with memo
```

## 5. Domain rules

### 5.1 Investment Policy (the rulebook)

The schema is the single validation source for the API, the form and the JSON import (`src/lib/advisor/policy/schema.ts:1-5`). Key fields and bounds:

| Field | Bound or default | Source |
| --- | --- | --- |
| `monthlyContributionINR`, `lumpSumINR` | 0 to 1e10 | `schema.ts:7-8, 24-25` |
| `horizonYears` | integer 1 to 60 | `schema.ts:26` |
| `maxTolerableDrawdownPct` | 1 to 95 | `schema.ts:27` |
| `targetAllocation` | index core, satellite and cash percentages, sum 100 within 0.01 | `schema.ts:28-32, 50-57` |
| `indexCoreHoldings` | up to 10 named funds, weights sum to 100 when index core is above 0, names distinct | `schema.ts:10-13, 58-80` |
| `maxPositionPct` | default 8 | `schema.ts:34` |
| `maxSectorPct` | default 30 | `schema.ts:36` |
| `maxSatelliteStocks` | default 8 (0 to 50) | `schema.ts:37` |
| `minHoldMonths` | default 12 | `schema.ts:38` |
| `trancheMonths` | default 6 (1 to 36), spreads the lump sum | `schema.ts:39` |
| `rebalanceBandPct`, `rebalanceCadence`, `taxAware` | 5, annual, true | `schema.ts:40-42` |
| `dipCooldownDays` | default 14 (0 to 365, 0 disables) | `schema.ts:44` |
| `excludedSectors`, `excludedTickers` | up to 50 and 200 entries | `schema.ts:45-46` |

Cross-field rule: if the satellite sleeve is above 0, `maxPositionPct` times `maxSatelliteStocks` must be at least the satellite percentage, or the sleeve "could never be filled within your own limits" (`schema.ts:81-96`). The policy is re-validated when read, so a hand-edited document that fails the schema reads back as "no policy" (`src/lib/advisor/policy/store.ts:27-29`), not as an error.

### 5.2 Monthly plan (code only)

`computeMonthlyPlan` is pure: no clock, no network, no randomness. `asOf` is passed in (`src/lib/advisor/allocation/core.ts:1-7, 83`).

- **New money**: the monthly contribution plus one lump-sum tranche while fewer than `trancheMonths` tranches are deployed (`core.ts:95-109`).
- **Split**: target percentages, largest-remainder rounding so whole rupees always add back up (`core.ts:54-73, 116`).
- **Rebalance**: only when current sleeve values are supplied and a sleeve has drifted beyond the band, and only when the cadence says it is due. New money goes to under-weight sleeves first. A sale is proposed only when `taxAware` is off (`core.ts:119-164`).
- **Output**: lines of kind `buy_index`, `hold_satellite`, `hold_cash` or `rebalance_sell`, each with the rule that produced it (`core.ts:27-34, 166-196`). "No action this month" is a valid result.

Known gap: the tranche counter and current sleeve values are never stored. They come only from query parameters on `GET /api/advisor/plan` (`src/app/api/advisor/plan/route.ts:14-20`). See V3.

### 5.3 Fit check (code only)

A company filed only as Financial Services, with something inside it excluded (such as Banks), is not excluded: the exclusion rule is marked unknown with a note that it may be in that sector, and the verdict no longer says it passes (#987, `possibleExclusions`). A known finer industry that was not excluded (such as Insurance) gives no note.

`checkFit` answers one question: would adding this rupee amount to one name break the user's own limits? (`src/lib/advisor/diagnostics/fit.ts:35-91`).

| Check | Rule | Fails when | Source |
| --- | --- | --- | --- |
| Your exclusions | ticker or sector on the exclusion list; a listed sector also covers its synonyms and the names filed inside it, not the wider sector (#971). Sector names that contain a comma, such as `Oil, Gas & Consumable Fuels`, are kept whole when typed, and a policy saved with one cut in two still excludes it (#989). A name the app does not recognise is saved, with a warning on the form and in `data.warnings` of the save response (#987) | yes, when listed | `fit.ts:42, 53-60` |
| Single-stock limit | stock weight after the amount above the limit | above `maxStockPct` | `fit.ts:44-45, 62-67` |
| Sector limit | sector weight after the amount above the limit, equivalent sector names counted together (#964) | above `maxSectorPct`; `unknown` if the sector is unknown | `fit.ts:46-49, 68-76` |
| Overlap | count of other holdings in the same sector | never (status is always `pass`) | `fit.ts:78-88` |

The limits come from `effectiveRules`, which merges the chosen preset with the saved policy (`src/lib/advisor/diagnostics/profiles.ts:69`; preset values not read in this pass). Holdings come from the enriched holdings of the user (`src/app/api/advisor/fit/route.ts:29-35`).

### 5.4 Overview, tracker and diagnostics (code only)

`loadOverview` combines the user's holdings, the effective rules, the analyst desk's state for each symbol and the diagnostics (`src/lib/advisor/diagnostics/overview.ts:19-47`). The tracker gives each holding one status, most pressing first (`src/lib/advisor/diagnostics/tracker.ts:39-45`):

1. `review`: a thesis criterion from the analyst desk is breached (the analyst's criteria, not the kill criteria; see 5.7).
2. `drawdown`: return at or below minus `DEFAULT_DRAWDOWN_PCT`.
3. `overweight`: weight above `maxStockPct`.
4. `within`: none of the above.

The drawdown review, the portfolio audit, the deployment simulator (`diagnostics/deployment.ts`) and the stress tester (`diagnostics/stress.ts`) are pure functions over holdings. They were listed in scope and are covered by unit tests, but their logic was not read line by line in this pass.

### 5.5 Quality screen (code only, cached inputs)

`runScreen` applies seven gates to normalised fundamentals. Every threshold lives in one config object (`src/lib/advisor/screen/config.ts:1-52`):

| Gate | Default rule (`config.ts`) |
| --- | --- |
| 1. Return on capital | average of the last 5 derived ROCE values at least 15 per cent; lenders exempt |
| 2. Debt | borrowings to equity at most 0.5; lenders and the Financial Services sector exempt |
| 3. Cash | at least 4 of the last 5 years with positive free cash flow |
| 4. Growth | at most 1 down year in the last 5, for revenue and for profit |
| 5. Pledge | promoter pledge at most 5 per cent |
| 6. Promoter trend | fails if promoter holding fell in each of the last 4 quarters and by at least 1 point in total |
| 7. Valuation | current P/E at most the 5-year median P/E times 1, with at least 3 points |

**Missing periods.** The return on capital, cash and growth gates read only fiscal years with no missing or irregular year between them, and are Unknown when that leaves too few (#930). Promoter trend needs five unbroken calendar quarters, or five unbroken half-yearly filings (#929). Unknown blocks eligibility. A company that changed its financial year end keeps its newer years: a period end in another month counts when it is at least a year from the other year ends, while a half-year row inside a year is dropped (`screen/normalize.ts`). Valuation uses each year-end P/E on its own, gaps included.

Lenders are told apart by the company's industry (`lenderStatus` in `screen/rules.ts`, pattern `lenderIndustryPattern`): banks, NBFCs, housing finance, microfinance and financial institutions, in the spellings of the different sources, including the broad "Finance" (#922). Their return-on-capital gate shows as Skipped and raises a flag, because the capital figure leaves out deposits. Other financial companies (insurers, asset managers, exchanges, depositories, brokers) are judged. With no industry, a sector such as "Banks" still counts as a lender; a Financial Services company with no industry shows the gate as Unknown, which blocks eligibility. The debt gate skips the whole Financial Services sector and, whatever sector is stored (the scraper can store "Banks" or "Finance"), any company that counts as a lender by the same test (#936). A skipped gate does not count for or against eligibility or the score.

Data age is capped at 15 months (`config.ts:50`). Inputs come from `loadScreenData` (`src/lib/advisor/screen/fetch.ts:23-49`). The screen result is computed on every call and is not stored by the Advisor. The memo stores the screen snapshot it was written against (`src/lib/advisor/memo/service.ts:96`).

### 5.6 Memo (model writes, code validates)

The memo is the only Advisor output written by a model (ADR 0035). The pipeline:

1. The screen runs first. A stock that does not pass is refused with 409 unless `allowIneligible` is set (`memo/service.ts:29-37`).
2. The filing text is one of: text the user pasted, a URL the user chose, or the latest annual report on file (`memo/service.ts:39-66`). The PDF is extracted by the fundamentals service, which refuses private addresses on every redirect hop (`services/fundamentals-api/app/ingestion/pdf_text.py:42-62`).
3. Sources are built in code: screen facts `F1..Fn` and up to 60,000 characters of ranked filing passages `AR1-nnn`, chosen by section keywords (`memo/sources.ts:8-54, 56-66`).
4. The model returns one JSON object with claims, citations and kill criteria (`memo/prompts/v1.ts`). Each citation needs a verbatim quote, and every number in a claim must appear in a quote (`memo/cite.ts`).
5. At most two attempts. A failed attempt is repaired once with the list of problems (`memo/run.ts:14, 43-68`). A memo that still fails is never stored.
6. An optional trade-advice check reads the whole memo text (`memo/run.ts:55`). It is a model call and runs only for Gemini keys (V6).
7. Stored with its sources, model name, prompt version (`memo-v1`), attempt count and the baseline criteria (`memo/service.ts:90-101`).

The baseline kill criteria are added by code to every memo, independent of the model: ROCE below 12 for two years, debt to equity above 0.8, promoter pledge above 10 (`src/lib/advisor/memo/killDefaults.ts:6-31`).

### 5.7 Decision journal and kill monitor

**Recording** (`src/app/api/advisor/journal/route.ts:28-83`). A stock entry copies the memo's thesis, its kill criteria (memo criteria tagged `memo`, baseline tagged `standing`), the price at that moment (from `getQuotes`, not cached) and the screen snapshot. A plan entry stores the plan summary with the monthly amount. Every new entry starts with action `pending` and an empty `killFired` list (`src/lib/advisor/journal/store.ts:25-39`).

**Action** (`journal/[id]/route.ts:10-19`). The user records `followed`, `ignored` or `modified`. `modified` requires the amount actually invested. Nothing is executed.

**Monitoring** (`src/lib/advisor/journal/review.ts:17-62`). For every stock entry not marked `ignored`:

```mermaid
flowchart TD
  A["Monitored stock entries not ignored"] --> B["Load screen data once per symbol"]
  B --> C{"Data available"}
  C -- no --> D["Log error, skip entry"]
  C -- yes --> E["For each criterion compute the series and window"]
  E --> F{"Result of evaluateKill"}
  F -- unknown --> G["Count as unknown, no alert"]
  F -- ok --> H["Nothing to do"]
  F -- fired --> I{"Key already in killFired"}
  I -- yes --> J["Skip, one alert per criterion"]
  I -- no --> K["Record the firing once, only the run that recorded it notifies"]
  K --> L["Notify the user alert with observed values"]
  L --> M["Copy says review your thesis and nothing has been sold"]
```

- **Criterion evaluation** is a number and a comparison, with no model (`src/lib/advisor/journal/killMonitor.ts:109-126`). A criterion fires when every value in its window breaches the threshold. A missing value makes the criterion `unknown`, which never alerts (`killMonitor.ts:115-117`).
- **Missing fiscal years** (#923): annual rows count only up to the first missing or irregular year (period ends not 10 to 14 months apart, the same check as the screen's completeness gate, `unbrokenYears` in `screen/rules.ts`). A window or a growth figure that would cross the gap is `unknown`. Quarterly promoter figures follow the same rule by calendar quarter (#929): one figure per quarter, up to the first missing quarter, both for the promoter holding criterion and for the screen's promoter trend gate (`unbrokenQuarters` in `src/lib/periodSpan.ts`). A company that files every six months, as SME-listed ones do, has its half-yearly filings read as consecutive (no two of its filings are in adjacent quarters and the closest are six months apart); the gate and the kill check then count filings, so four periods are two years, and say half-yearly. A longer step is a gap.
- **Net worth at or below zero** (#892): for debt to equity, such a year has no meaningful ratio. It breaches any ceiling (`>`) and never breaches a floor (`<`), even if borrowings are missing. In a multi-year criterion every other year must still breach. The alert shows "negative net worth" (or "zero net worth") in place of a number. Lenders are not judged (see below).
- **ROCE without capital employed** (#900): when equity, reserves and borrowings add up to zero or less there is no ratio. With an operating loss (profit before tax plus interest below zero) the year breaches any floor and never breaches a ceiling. With an operating profit or break-even it stays `unknown`, because an asset-light business can look the same as a distressed one.
- **Lenders** (#922): ROCE criteria, standing or from the memo, are not applied to lenders (as told apart in section 5.5) and debt-to-equity criteria are not applied to lenders or to the Financial Services sector. A Financial Services company with no industry has ROCE criteria `unknown`. "Check theses now" lists the rules not applied under "Not checked" with the reason, says how many criteria were evaluated, and does not report that none fired when none was evaluated. The scheduled review does not show this.
- **Net profit growth from a loss or break-even** (#900): there is no percentage, so the case is read by direction, the same for every sector:

| Prior year | Latest year | Floor (`<` t) | Ceiling (`>` t) |
| --- | --- | --- | --- |
| Loss | Larger loss | Breached if t is 0 or more; if t is between -100 and 0, only when the loss grew by more than that percentage; otherwise `unknown` | Not breached when the floor column would breach, otherwise `unknown` |
| Break-even | Loss | Breached if t is 0 or more, otherwise `unknown` | Not breached if t is 0 or more, otherwise `unknown` |
| Loss or break-even | Profit | Not breached | `unknown` |
| Loss | Smaller loss, same loss or break-even | `unknown` | `unknown` |
| Break-even | Break-even | `unknown` | `unknown` |

  In a multi-year criterion, one year that cannot be judged makes it `unknown`. The screen's own gates are unchanged.
- **Once per criterion**: the key is the metric, operator, threshold, window and unit (`killMonitor.ts:178-179`). The firing is written before the notification, so a delivery failure never causes a repeat (`review.ts:43-45`). Unlike the analyst desk, a fired kill criterion does not re-arm.
- **Seven metrics**: ROCE, debt to equity, free cash flow, revenue growth, net profit growth, promoter holding, promoter pledge (`killMonitor.ts:78-107`).

**How this differs from analyst desk criteria.** The analyst desk checks eight other metrics (ROE, qualitative quarter growth, negative-news share and others, `src/lib/analysts/criteria.ts:34`) against a stored signal snapshot, re-arms when the metric recovers and runs once a day. The kill monitor checks only the seven metrics above, against annual or quarterly series, with an explicit window of consecutive periods, and never re-arms. Three metrics overlap in name only (ROCE, debt to equity, promoter holding); the thresholds and windows are separate. The advisor overview reads the analyst desk's breached flags for its tracker (`overview.ts:26-31`), so the two are linked on the page but not in the same rule set.

### 5.8 Performance (code only, forward tracking)

`getPerformance` loads up to 200 journal entries (V10), keeps the stock entries, fetches five-year prices for the benchmark and each symbol, and builds a paper report (`src/lib/advisor/performance/service.ts:18-43`). Each entry is treated as a purchase at the close on or before its date, and the same rupees are put into the index fund. XIRR is computed for the sleeve and the benchmark (`paper.ts:104`). A trailing warning is shown only for picks at least `windowDays` old (default 180) (`paper.ts:22-35, 223-241`). Prices come through the fundamentals client with a 15-minute revalidation (`src/lib/dashboard/fundamentalsApi.ts:174-175`).

### 5.9 Scheduled thesis review

The review runs in one of three ways, and only the local one runs by itself:

| Trigger | Who runs it | Enabled when | Source |
| --- | --- | --- | --- |
| Local scheduler | the Node process on the owner's machine, every 6 hours, idempotent | `ADVISOR_MODE=enabled`, not hosted, not disabled by `LOCAL_AI_SCHEDULE` | `src/lib/scheduler/localSchedule.ts:68-69, 146-150`, `src/lib/scheduler/localAiSchedule.ts:66, 82, 140`, `src/instrumentation.ts:7-8` |
| Manual cron route | the owner, with curl and the cron secret | flag on for a local user | `src/app/api/cron/advisor-review/route.ts:15-25` |
| Button | the signed-in user, for their own entries | flag on and disclaimer accepted | `src/app/api/advisor/review/route.ts:9-13` |

Scheduled sequence:

```mermaid
sequenceDiagram
  participant I as instrumentation register
  participant S as local scheduler runDue
  participant D as decideAdvisorReview
  participant J as runAdvisorReviewJob
  participant K as runKillReview
  participant L as event log
  participant N as deliverNotification
  I->>S: start local schedule when not hosted
  S->>D: flag on and six hours since last run
  D-->>S: run or skip this tick
  S->>J: run review for the local user
  J->>K: check every monitored entry for local
  K-->>J: summary checked fired unknown errors
  J->>L: log checked criteria and fired count
  K->>N: alert once per fired criterion
  S-->>S: record last review time
```

The cron route reviews only the local user (it swept every user before #757, V1), and it is not registered in `vercel.json` or any GitHub workflow. A test enforces that (`src/lib/advisor/gating.test.ts:141-147`), and the openapi entry says so (`public/openapi.json`, `/api/cron/advisor-review`).

### 5.10 Behaviour: dip questions, stress and cooldown

These run inside every Mitra chat turn when the advisor is prepared (section 11.1).

- **Market stress** from the Nifty 50 index fund's closes: a one-day fall of at least 2.5 per cent, or a fall of at least 10 per cent from the 252-session high (`src/lib/advisor/behaviour/guard.ts:17-40`). Stress adds an instruction to answer from the policy and give no new buy or sell suggestion (`guard.ts:97-101`).
- **Dip detection** is regex first (four patterns, `guard.ts:42-51`). The regex answer is never overruled. Only when no pattern matches, and a Gemini key is present, does the decision model get a say (`src/lib/advisor/behaviour/dip.ts:17-22`).
- **Cooldown.** A dip question is answered once, then further ones within `dipCooldownDays` get a fixed reply with no model call (`behaviour/chat.ts:39-51`, `guard.ts:59-65, 80-87`). The cooldown timestamp is written only when a dip question is served (`chat.ts:49`).
- A dip question switches Mitra to **advisor-only tools**: no web search, memory, skills, cards or questions (`src/app/api/ai/chat/route.ts:143-147`, `src/app/api/mitra/conversations/[id]/messages/route.ts:277-310`, `src/lib/mitra-harness/toolSurface.ts:55-59`).

## 6. API reference (checked against `public/openapi.json`)

Every route below starts with `advisorGate` (section 11). "Ack" means the route also requires the disclaimer to be accepted (`src/lib/advisor/guard.ts:12-32`). With the flag off or the caller not allowed, every route returns an empty 404.

| Method and path | Gate | Route file | Openapi | Notes |
| --- | --- | --- | --- | --- |
| GET `/api/advisor/acknowledge` | no ack | `acknowledge/route.ts:8-13` | listed | returns acceptance and version |
| POST `/api/advisor/acknowledge` | no ack | `acknowledge/route.ts:15-20` | listed | records acceptance |
| GET `/api/advisor/policy` | ack | `policy/route.ts:14-31` | listed | `?format=file` downloads JSON (in the description, not a parameter) |
| PUT `/api/advisor/policy` | ack | `policy/route.ts:33-50` | listed, body schema not described (verify) | Zod, 422 with issues. 503 when the saved policy cannot be read, 409 when it is stored but invalid; `?replace=1` overrides the 409 (#771) |
| GET `/api/advisor/plan` | ack | `plan/route.ts:22-51` | listed, **no query parameters** | accepts five query parameters (V11) |
| GET `/api/advisor/screen?symbol=` | ack | `screen/route.ts:14-27` | listed | 422 bad symbol, 502 data failure |
| GET `/api/advisor/memo?symbol=` | ack | `memo/route.ts:50-60` | listed | latest stored memo or null |
| POST `/api/advisor/memo` | ack | `memo/route.ts:23-48` | listed | body `symbol`, `allowIneligible`, `filingUrl`, `filingText` |
| GET `/api/advisor/journal` | ack | `journal/route.ts:22-26` | listed | up to 200 entries, newest first |
| POST `/api/advisor/journal` | ack | `journal/route.ts:28-83` | listed | kind `stock` or `plan` (V3) |
| PATCH `/api/advisor/journal/{id}` | ack | `journal/[id]/route.ts:21-37` | listed | `followed`, `ignored`, `modified` |
| POST `/api/advisor/review` | ack | `review/route.ts:9-13` | listed | runs the review for the signed-in user |
| GET `/api/advisor/performance` | ack | `performance/route.ts:11-16` | listed | 502 when the benchmark has no history |
| GET `/api/advisor/overview` | ack | `overview/route.ts:20-37` | listed | optional `profile` and `amount` |
| GET `/api/advisor/fit?symbol=&amount=` | ack | `fit/route.ts:21-46` | listed | 422 on a bad symbol |
| GET and POST `/api/cron/advisor-review` | bearer required (`authorizeCron`: 503 with no secret), local only | `cron/advisor-review/route.ts` | listed as bearerAuth | not in `vercel.json` or workflows (V1, V2 fixed in #757) |

**Disagreements with the openapi file**

- The plan endpoint documents no query parameters, but the code takes `lumpSumTranchesDeployed`, `lastRebalancedOn`, `indexCoreValueINR`, `satelliteValueINR` and `cashINR` (`plan/route.ts:14-20`). See V11.
- The cron entry's description still says it is closed unless a local user or hosted admin calls it, and its "all journal entries" wording predates the fix: the route now reviews only the local user and needs `CRON_SECRET` (#757). The text is in #760.
- The policy PUT body and the journal PATCH "modified needs an amount" rule (`journal/[id]/route.ts:16-19`) are not expressed in the openapi schema. Not verified beyond the schema keys listed.
- Paths and methods match the route files (checked by script). Response codes were compared only in spot checks.

No pages appear in the openapi file (they are not APIs). The chat tools are not HTTP endpoints and are not in the openapi file.

## 7. Data model

Five collections, all keyed by `userId`, all listed in the account-erasure list (`src/lib/account/userDataRegistry.ts`). No index is created in code for any of them (V9).

| Collection | Holds | Written by | Read by |
| --- | --- | --- | --- |
| `advisor_policies` | `policy` (validated), `updatedAt`, one document per user | `policy/store.ts:32-38` | policy, plan, chat, journal plan |
| `advisor_acknowledgements` | `version`, `acceptedAt` | `policy/store.ts:45-51` | every gate with ack |
| `advisor_memos` | symbol, name, `screen` snapshot, `memo` (claims and citations), `baselineKillCriteria`, `sources` (filing passages and facts), model, prompt version, attempts, `createdAt` | `memo/store.ts:34-38` | memo routes, journal, chat `advisor_memo` tool |
| `advisor_journal` | kind, symbol, name, `priceAtTime`, `amountINR`, `thesis`, `killCriteria`, `killFired`, `action`, `actionNote`, `actionAt`, `actedAmountINR`, `memoId`, `snapshot`, `createdAt` | `journal/store.ts:25-70` | journal, performance, review, chat |
| `advisor_behaviour` | `lastDipAt`, one per user | `behaviour/store.ts:17-19` | `behaviour/chat.ts:41-49` |

Notes:

- `advisor_memos.sources` keeps up to 60,000 characters of filing passages per memo, for audit (`memo/store.ts:22`, `memo/sources.ts:32`). Pasted filing text is not stored in full. Erasure covers the collection.
- The `advisor:review` log lines in the system event log are not user-scoped (`journal/reviewJob.ts:6-23`). Whether erasure removes them was not verified.

## 8. External dependencies and channels

| Dependency | Used for | Calls | Source |
| --- | --- | --- | --- |
| fundamentals-api (Python, FastAPI) | company, financials, ratios, shareholding, prices, documents, quotes | via `fundamentalsApi`, cached 15 minutes to 24 hours by revalidate, quotes not cached | `src/lib/dashboard/fundamentalsApi.ts:139-175` |
| fundamentals-api PDF extract | annual report text for memos, up to 150 pages | `POST /documents/extract-text` with the ingest token | `src/lib/rag/pdfTextClient.ts:17-38`, `services/fundamentals-api/app/api/routes/pdf_text.py:40-60` |
| User's AI key (BYOK) | memo writing, memo advice check, chat | `getUserAiConfig`; self-host may use the env key | `src/lib/ai/userAiConfig.ts:85-87`, `src/lib/advisor/memo/service.ts:26-27` |
| Gemini decision model | dip question (only when regex misses) and memo advice check, Gemini keys only | `gemini-decision-1` | `src/lib/ai/decisions/client.ts:11, 58`, `src/lib/ai/decisions/screens.ts:34-68` |
| Notifications | kill-criterion alerts | `deliverNotification` | `src/lib/advisor/journal/review.ts:48-58` |
| Event log | route failures and review summaries | `logEvent` | `src/app/api/advisor/fit/route.ts:44`, `journal/reviewJob.ts:17-26` |

**Cost control and BYOK.** The Advisor has no spend ledger and no daily cap of its own (V7). It is not in the AI-route exemption from the default rate limit, so `/api/advisor/*` falls in the default tier (`src/proxy.ts:37-43`). The memo route can make up to two generations of up to 6,000 output tokens plus an advice check (`memo/service.ts:78`, `memo/run.ts:14`). Chat turns add a dip model call only when the regex misses and the user's key is Gemini (`behaviour/dip.ts:17-22`). Keys are the user's own; on the hosted site the env key is not used (`userAiConfig.ts:86`).

## 9. Configuration (variable names only)

| Name | Read in | Effect |
| --- | --- | --- |
| `ADVISOR_MODE` | `src/lib/advisor/flag.ts:9` | must equal `enabled` for anything to work |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | via `isHosted()` (`src/lib/deployment-mode`) | `hosted` turns on the admin-only rule |
| `ADMIN_USER_IDS` | `src/lib/auth/admin.ts:14-16` | comma-separated Clerk user ids allowed on hosted |
| `CRON_SECRET` | `src/app/api/cron/advisor-review/route.ts:17` | bearer for the cron route (required since #757, V2) |
| `LOCAL_AI_SCHEDULE` | `src/lib/scheduler/localSchedule.ts` | `off` disables the local scheduler, which runs the review |
| `FUNDAMENTALS_API_URL` | `src/lib/rag/pdfTextClient.ts:9` | fundamentals service base URL |
| `IPO_INGEST_TOKEN` | `src/lib/rag/pdfTextClient.ts:21` | token for the PDF extract call; without it memos cannot read filings |
| `NEXT_PHASE`, `NEXT_RUNTIME` | `src/instrumentation.ts:5-6` | no scheduler on edge or during build |

Example env names are not checked against `.env.local.example` in this pass (not verified). No values are recorded here.

## 10. Hosted vs self-host behaviour

| Concern | Self-host (local install) | Hosted site |
| --- | --- | --- |
| Flag | `ADVISOR_MODE=enabled` is enough (`flag.ts:10`) | flag and the user must be in `ADMIN_USER_IDS` (`privilegedModes.ts:8-9`) |
| User id | `getCurrentUserId()` returns `'local'` | Clerk session user id |
| Ordinary user | not applicable (single operator) | sees no nav entry, no shortcut, 404 on pages and API |
| Scheduler | runs the review for `'local'` every 6 hours (`localAiSchedule.ts:82`) | no scheduler (`localSchedule.ts:22`) |
| Cron route | works when flag on (`route.ts:16`) | always 404 (no user id passed, so admin rule fails) |
| AI key | own key or env key (`userAiConfig.ts:86`) | own key only |
| Personal access tokens | not applicable | `/api/advisor` is not on the token allow-list (`patPolicy.ts`) |
| Database | the same MongoDB the app uses; a local run can point at the shared production database (see memory note on local env) | same database |

## 11. Security and privacy

### 11.1 Access gate (read this first)

**Who can reach the Advisor.** Three conditions must all hold for an Advisor surface to respond:

1. `ADVISOR_MODE` equals `enabled` (`src/lib/advisor/flag.ts:9`). Anything else is off, everywhere.
2. Local install: any request is allowed (the single operator is `'local'`). Hosted site: the signed-in user's id must be in `ADMIN_USER_IDS`, and an empty list means nobody (`src/lib/auth/admin.ts:14-16`, ADR 0032).
3. For the routes that touch the user's data, the disclaimer must be accepted (`guard.ts:24-31`).

```mermaid
flowchart TD
  A["Request to an advisor route, page, chat turn or cron"] --> B{"ADVISOR_MODE equals enabled"}
  B -- no --> X1["Off: API 404 empty, page notFound, no chat addendum"]
  B -- yes --> C{"Hosted deployment"}
  C -- no, local install --> D["User id is local"]
  C -- yes --> E{"Signed-in user id listed in ADMIN_USER_IDS"}
  E -- no --> X1
  E -- yes --> D
  D --> F{"Route or page needs the disclaimer"}
  F -- no, acknowledge route --> OK["Handler runs"]
  F -- yes --> G{"Disclaimer accepted at current version"}
  G -- no --> X2["API 403, page shows AcknowledgeGate, chat gets no advisor"]
  G -- yes --> OK
  A --> H{"Cron route"}
  H --> I{"Flag on with no user id"}
  I -- hosted --> X1
  I -- local --> J{"CRON_SECRET set and bearer matches, else 503 or 401"}
  J -- no --> X3["401"]
  J -- yes --> K["Review runs for the local user only"]
```

**Where it is enforced, route by route.** Every API handler calls `advisorGate` at its first line (listed in section 6). The gate is in `src/lib/advisor/guard.ts:12-34`:

- `guard.ts:14-17`: user id, then `isAdvisorEnabled(userId)`, else an empty 404. The 404 is deliberate: it does not hint that the feature exists.
- `guard.ts:18-23`: no user id gives 401 (only reachable on local with no id, which the local install never produces).
- `guard.ts:24-31`: acknowledgement check, 403 with a message when missing.

**Pages.** The layout runs `notFound()` when there is no user or the flag is off (`src/app/(app)/advisor/layout.tsx:13-14`), and shows the acceptance gate when the disclaimer is missing (`layout.tsx:16-23`). Each of the six pages also calls `advisorPageUser()`, which calls `notFound()` for a closed user and returns null until acceptance (`src/lib/advisor/pageGuard.ts:10-13`; pages at `page.tsx:24`, `journal/page.tsx:9`, `performance/page.tsx:9`, `policy/page.tsx:9`, `research/page.tsx:7`, `screen/page.tsx:7`). The page guard exists because layout and page render in parallel, so the layout check alone would not stop a page's data access (`pageGuard.ts:6-9`).

**Navigation.** The app shell is given `advisorEnabled={isAdvisorEnabled(userId)}` (`src/app/(app)/layout.tsx:42`). The `goto.advisor` shortcut is dropped when the flag is off (`src/lib/shortcuts/shortcuts.ts:98`).

**Proxy.** On the hosted site the proxy protects `/advisor` (`src/proxy.ts:23`, `:67-69`) and its matcher covers it (`proxy.ts:128`). A signed-out visitor is sent to sign-in. A signed-in ordinary user reaches the layout and gets the 404 page.

**Chat tools and the chat addendum.** The five advisor tools and the policy addendum are built only in `prepareAdvisorChat` (`src/lib/advisor/behaviour/chat.ts:25-58`). It returns null unless the flag is on for this user (`chat.ts:26`), the disclaimer is accepted (`chat.ts:27`) and a policy exists (`chat.ts:28-29`). The chat routes call it at `src/app/api/ai/chat/route.ts:134` and `src/app/api/mitra/conversations/[id]/messages/route.ts:246`. The tools themselves have no gate of their own; they are reachable only through this function. An ordinary hosted user therefore gets no tools, no addendum and no policy text in chat.

**Cron and scheduler.** The cron route checks the flag without a user id (`cron/advisor-review/route.ts:16`), which is false on the hosted site, so it is always 404 there (`isAdvisorEnabled` at `flag.ts:10`). The local scheduler also passes no user id to the flag check (`localAiSchedule.ts:66, 140`) and does not start on the hosted site (`localSchedule.ts:22`).

**Personal access tokens.** Hosted only. A token reaches neither `/api/advisor` nor the chat routes: only listed read routes are open ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)), which closes the chat path noted in #758. `advisorGate` and `advisorPageUser` also refuse a token themselves.

**Tests that enforce the gate.** `src/lib/advisor/gating.test.ts` covers the route handlers it imports: its test names state that the routes return 404 with the flag off (`gating.test.ts:68`), for a hosted non-admin (`:97`), that a hosted admin needs the flag too (`:116`), that the cron stays closed on hosted (`:126`), and that no advisor cron appears in `vercel.json` or in any workflow (`:141-147`). The bodies of those tests were not read in full in this pass. It does not test the page guard, the layout, or the cron bearer branch.

### 11.2 The advice boundary (where "not advice" is enforced)

| Layer | What it does | Where | Strength |
| --- | --- | --- | --- |
| Disclaimer | five points shown before first use, one line on every page | `disclaimer.ts:7-16`, `AcknowledgeGate.tsx`, `Disclaimer.tsx` | Text only; acceptance is recorded per version |
| Memo prompt | forbids buy, sell, hold, targets and "should" | `memo/prompts/v1.ts`, HARD RULE 6 | Prompt; a model can ignore it |
| Memo trade check | a second model reads the whole memo for trade advice | `memo/run.ts:55`, `decisions/screens.ts:61-68` | Gemini keys only (V6); no regex backstop |
| Chat addenda | policy only, no new buy or sell during stress, dip answer kept short | `behaviour/guard.ts:97-105` | Prompt |
| Dip cooldown | a fixed reply, no model call, for repeat dip questions | `behaviour/chat.ts:39-51` | Code; can misfire (V5) |
| Tool surface | five read-only tools; a test rejects write verbs in their descriptions | `chatTools.ts:18-65`, `chatTools.test.ts:23` | Code and test |
| Journal | records and tracks; never executes; `modified` needs the amount | `journal/route.ts`, `journal/[id]/route.ts` | Code |
| No broker code | no order or broker module in the Advisor scope; a text search for broker and order names matched only the disclaimer, the test and the word `execute` in tool code | `src/lib/advisor`, `src/app/api/advisor` | Searched, not exhaustive |
| Copy | "nothing has been sold" in kill alerts, "does not buy anything" on the memo page | `journal/review.ts:53`, `MemoClient.tsx:193` | Text |

Words that look like advice but are internal: the plan line kind `buy_index` (`allocation/core.ts:27`) is never shown as a trade in the code read here; UI copy for plan lines was not reviewed in this pass.

### 11.3 Input validation

Every body and query is validated with Zod at the route, and the failure message is user-friendly (section 6). Examples: the fit symbol pattern and amount cap (`fit/route.ts:15-19`), the memo body with a 500 to 2,000,000 character filing text and an `https` filing URL (`memo/route.ts:15-21`), the journal body discriminated on kind (`journal/route.ts:17-20`), the policy schema (`policy/schema.ts`), and the plan query with an integer tranche count (`plan/route.ts:14-20`). Two gaps: `lastRebalancedOn` is only pattern-checked, not checked as a real date (V12), and `symbol` reaches the fundamentals URL after an encoding step (`fundamentalsApi.ts:139-140`), which is safe.

### 11.4 Ownership and privacy

- Every store query filters by the server's user id: journal `store.ts:51-57`, memo lookup `memo/store.ts:48-51`, policy and acknowledgement `policy/store.ts`. The user id comes from the session, never from the request body (`src/lib/auth/privilegedModes.ts:4-6`).
- Erasure lists all five collections (`userDataRegistry.ts`). Memo `sources` hold filing passages chosen for that user's memo, and erasure covers them. The cross-user path in the cron route (V1) is the only place one user's rows are read in another user's context.

## 12. Failure modes and degradation (and open questions)

| Situation | Behaviour | Source |
| --- | --- | --- |
| Flag off, or user not allowed | API 404 empty, page 404, no chat tools | section 11.1 |
| No disclaimer | API 403, page shows the gate, chat gets no advisor | `guard.ts:24-31`, `layout.tsx:16-23` |
| No policy | plan 409 "Save an Investment Policy first", chat gets no addendum | `plan/route.ts:26-29`, `chat.ts:28-29` |
| Stored policy fails validation | `getPolicy` throws `PolicyUnreadableError`. Overview, Policy, plan and journal answer 409 or show that the saved rules were not loaded. Nothing is treated as "no policy" (#771) | `policy/store.ts:26-33`, `policy/readError.ts`, `advisor/page.tsx` |
| No AI key | memo 412 "Add an AI key in Settings first" | `memo/service.ts:27` |
| Stock fails the screen | memo 409 unless `allowIneligible` | `memo/service.ts:31-37` |
| No annual report on file | memo 424, asks for a URL or pasted text | `memo/service.ts:51-53` |
| Filing host refuses download | memo 424 with a clear message | `memo/service.ts:57-64` |
| Model output not grounded | retry once, then 422 with issues, nothing stored | `memo/run.ts:43-68` |
| Model call fails | memo 502; dip falls back to regex only | `memo/run.ts:49`, `dip.ts:19-21` |
| Fundamentals data missing | screen 502 "try again shortly" | `screen/fetch.ts:33-35` |
| Benchmark missing | performance 502 | `performance/service.ts:26` |
| Overview or fit throws | 500 with a generic message, error logged | `overview/route.ts:34-36`, `fit/route.ts:43-45` |
| Kill criterion data missing | `unknown`, no alert, counted | `killMonitor.ts:115-124` |
| Kill notification fails | recorded in the summary errors, firing already saved | `review.ts:43-58` |
| Review throws | logged as error and rethrown | `journal/reviewJob.ts:25-27` |

**Open questions and known weak points** (numbered V1 to V13 in section 15 and the report): cross-user cron scope and optional secret (V1, V2, both fixed in #757); plan state not persisted (V3); stale copy in the plan (V4); dip regex false positives (V5); Gemini-only memo trade check (V6); no spend cap (V7); fit overlap and null prices (V8); no indexes (V9); silent 200-entry cut in performance (V10); openapi drift (V11); unchecked plan date (V12); test gaps (V13).

## 13. Testing

Twenty-eight unit test files under `src/lib/advisor` (Vitest, node environment). Coverage by area:

| Area | Test files (examples) | What they check |
| --- | --- | --- |
| Gate | `flag.test.ts`, `gating.test.ts` | flag rules, every route 404 when closed, hosted admin rule, cron local-only, no advisor cron in workflows |
| Allocation | `allocation/core.test.ts` | plan rules, tranches, rebalance, apportion |
| Policy | `policy/schema.test.ts` | bounds, cross-field rules |
| Diagnostics | `diagnostics/*.test.ts` (audit, deployment, drawdown, fit, guardrails, profiles, stress, tracker) | pure logic |
| Screen | `screen/rules.test.ts`, `screen/normalize.test.ts` | gate outcomes and normalisation |
| Memo | `memo/cite.test.ts`, `memo/run.test.ts`, `memo/adviceCheck.test.ts`, `memo/sources.test.ts` | citations, retry, advice check wiring, passage selection |
| Journal | `journal/killMonitor.test.ts`, `journal/review.test.ts`, `journal/reviewJob.test.ts` | criterion firing, once per key, job logging |
| Performance | `performance/paper.test.ts` | XIRR, benchmark comparison, warning |
| Behaviour and chat | `behaviour/guard.test.ts`, `behaviour/chat.test.ts`, `behaviour/chat.decisions.test.ts`, `behaviour/dip.test.ts` | regex, cooldown, stress, model fallback |
| Chat tools | `chatTools.test.ts` | five tools, descriptions carry no write verbs |

Gaps (V13): no test for the page guard, the layout, the cron bearer branch, the cross-user scope of `runKillReview`, the fit overlap status, or the plan with stored tranche state. No end-to-end spec for the Advisor exists under `e2e/` (checked by search). The UI components have no tests in this scope.

## 14. Related ADRs and archive

- [ADR 0035](../decisions/0035-mitra-advisor.md): the Advisor itself. Local-only, rules-first, LLM explains and cites, recommend-only.
- [ADR 0064](../decisions/0064-advisor-holdings-first-page.md): the holdings-first overview with presets and no policy needed.
- [ADR 0070](../decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md): admins on the hosted site, with `ADMIN_USER_IDS`.
- [ADR 0095](../decisions/0095-funds-on-the-conviction-board.md) and [ADR 0098](../decisions/0098-ipos-on-the-conviction-board.md): the conviction board for funds and IPOs. The Advisor code does not reference the conviction board (checked by search); these ADRs are adjacent, not part of this feature.
- ADR 0019 (anonymous MCP tier) and ADR 0053 (personal access tokens) are cited in code comments for the tool exclusion and the deny-list.
- ADR 0054 (Unrestricted Mitra, local only) follows the same admin rule (`privilegedModes.ts:4-5`).
- Related feature pages: [Analyst desk](./analyst-desk.md) (criteria and the overview tracker), [Research](./research.md) (the `/research` page, not the Advisor's `/advisor/research`), [Mitra chat](./mitra-chat.md) and [Mitra chat tools](./mitra-chat-tools.md).
- Archive: none found for the Advisor under `docs/archive/` in this pass (not searched exhaustively).

## 15. Review log

Reviewed on 2026-12-25 under issue #757 by five read-only agents (code, security, design, senior developer, performance) and the page writer's own findings (V1 to V13). Each finding was checked in the code before a decision. **The access gate held.** One function, `isAdvisorEnabled(userId)`, decides everything and is fail-closed: every API route, every page, the layout, the sidebar, the chat hook, the scheduler and the cron use it, an ordinary hosted user gets an empty 404, and no order, return promise or buy-this path exists in the code. The real problems are a kill rule that misfires for banks, concurrent reviews notifying twice, a cron that was open and swept every user, and an eligibility screen that no stock can pass. **Fix now** = fixed in this PR. **Issue** = filed: #758 (eligibility, kill criteria, plan state, memo injection, behaviour guard, data integrity, cost; ADR 0117), #759 (verdict context, limit and thesis states, gate dialog, policy form, kit), #760 (review speed, request waste, indexes, shared criteria engine, tests, docs).

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | The gate and page guard called `getCurrentUserId()` with tokens allowed (blocked only by the proxy list) | security | Low (defence in depth) | Fix now (`allowPat: false`, tested) | `guard.ts`, `pageGuard.ts`, `tokenRefusal.test.ts` |
| 2 | The cron skipped the bearer check with no `CRON_SECRET` and called the review with no user, so one hit swept every user's journal (V1, V2); the local environment shares the production database | architect, code, writer | High | Fix now (`authorizeCron`, `runAdvisorReviewJob('local')`, tested) | `cron/advisor-review/route.ts` |
| 3 | Two overlapping reviews (API route, cron, scheduler) both pushed the firing and both notified | architect, code | High | Fix now (conditional update, notify only the recording run, tested) | `journal/store.ts`, `journal/review.ts` |
| 4 | The standing "Debt/equity above 0.8" rule fired for banks and lenders, which the screen exempts | code | High | Fix now (exempt sectors read as unknown, tested) | `journal/killMonitor.ts` |
| 5 | The Record in journal button stayed enabled after success, so a second click added a duplicate that counted as an independent pick | code | High | Fix now (button locked; server dedupe in #758) | `MemoClient.tsx` |
| 6 | The workspace chat detected dip requests with the regex only, the drawer also asked the model | security, architect, code | Medium | Fix now (config passed) | `mitra/.../messages/route.ts` |
| 7 | No test forced a new advisor route or page through the gate (the generic guard test accepts a bare `getCurrentUserId`, the 404 sweep is a hand list) | architect | High | Fix now (file-walk test) | `gateCoverage.test.ts` |
| 8 | No stock can be eligible (pledge data is always null and the pledge gate is hard); standing pledge rule can never fire; kill criteria not checked against the metric's period; plan state never stored; policy not enforced when recording; dip regexes too loose; memo advice check Gemini-only and fails open; memo filing text unfenced; stale prices never expire; unpriced holdings count as zero; policy silently falls back to the preset | code, architect, security, writer | High / Medium | Issue (ADR 0117 for eligibility) | #758 |
| 9 | A token can reach the advisor tools through the chat routes | security, architect | Medium | Issue (maintainer decision, with #753) | #758 |
| 10 | Verdicts carry no nearby disclaimer; limit status is colour-only; a fired thesis is small red text; gate is an inline card; policy form has no totals; AI-written memo not labelled | design | High / Medium | Issue | #759 |
| 11 | Serial thesis review with no deadline, repeated overview loads, 60 KB `sources` on every memo read, no indexes, two criteria engines, route envelope and tests | performance, architect | High / Medium | Issue | #760 |
| 12 | The acknowledge gate cannot be bypassed from the client, journal and policy reads are scoped by user, SSRF on `filingUrl` is guarded, no order or return-promise path exists | security, code | n/a | Reject: checked and sound | `guard.ts`, `journal/store.ts`, `pdf_text.py` |

**Verified after the fixes:** `npm run lint`, `npx tsc --noEmit`, `npx vitest run` (also with `MONGODB_URI` unset) and `pytest` (no Python changed); 4,784 tests pass and 679 Python tests pass. Not run: `npm run build` (CI), a browser, a live memo or review, anything against a production or hosted deployment.

**Production checks for the maintainer after deploy:** (1) with `ADVISOR_MODE` unset on the hosted site, open `/advisor` and `/api/advisor/overview` signed in as an ordinary user and signed out: both must be 404 or the sign-in redirect; (2) confirm `NEXT_PUBLIC_DEPLOYMENT_MODE=hosted` is set on the Vercel project, because the gate depends on it; (3) on a local install record a bank stock and run "Check theses now": the debt/equity rule must not fire; (4) call the cron without `CRON_SECRET` set: it must answer 503, not run; (5) run the review twice at once and confirm a criterion notifies once.

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#771 (part of #758):** a saved policy that cannot be read is no longer shown as "none saved" (finding 8's "stored policy" part). Reads and PUT refuse it with 409 or 503 as described in section 5 and section 12, and `?replace=1` is needed to overwrite an invalid one. The journal and plan routes answer the same way.
- **#771 (ADR 0120):** for a paused account, advisor writes return 423 from the proxy, like every other API write (`src/proxy.ts`, `src/lib/account/pausedGate.ts`).
- **#892:** the debt-to-equity kill criterion read a year with negative net worth as missing data, so it could not fire in the worst case (section 5.7).
- **#900:** ROCE with no capital employed and net profit growth from a loss or break-even read as missing data, so a widening loss could not fire a kill criterion (section 5.7).
- **#922:** banks and NBFCs were judged on a ROCE that leaves out deposits, in the screen gate and in the kill criteria (sections 5.5 and 5.7).
- **#936:** the debt-to-equity exemption matched only the sector "Financial Services", so lenders stored under "Banks" or "Finance" got false debt results (sections 5.5 and 5.7).
- **#923:** kill criteria read the rows either side of a missing fiscal year as consecutive (section 5.7).
- **Still open:** the server-side dedupe of journal records (finding 5, #758), and the rest of finding 8.

**Update, 2026-12-25 (#665):** row 9 is closed: a token can no longer call the chat routes ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)).

**Update, 2026-12-27 (#759, design & a11y pass):** added explicit limit status words (`within limit`, `near limit`, `over limit`) to `LimitBars` `aria-label`, added `role="alert"` and a `"Not now"` link back to `/dashboard` in `AcknowledgeGate`, replaced raw `#c98a1b` and `#0c8a6c` fallback values in `advisor.module.css` with theme tokens, and raised all 4 sub-`12px` font sizes in `advisor.module.css` to `12px`.

**Update, 2027-01-02 (#1114, #931, #758, #760):**
- **#1114 (PR #1185):** `checkFit()` matches excluded industries against both `sector` and `industry` (canonical matches fail instead of only warning).
- **#931 (PR #1186):** added lender ROE check (`≥ 10%`), narrowed debt/equity exemption to lenders only (`banks`, `NBFCs`, `housing finance`), and matched `killMonitor.ts` `lenderExemption()` to `lenderStatus()` so broad `Financial Services` companies with no industry return `unknown`.
- **#758 (PR #1187):** made unknown promoter pledge soft (`hard: false`) while no pledge source exists; added UTC calendar-date validation for `lastRebalancedOn` in `GET /api/advisor/plan`; tightened the `"good time to invest"` dip regex against `"invest in gold"` / `"invest in ... for retirement"`; and deferred `markDipServed()` via `commitDipCooldown()` until `onEnd` finishes without error or abort in both chat routes. Remaining lower-priority items left as backlog.
- **#760:** closed (perf/shared-criteria refactor deferred until Advisor has real usage measurements).
