# Portfolio and import

## 1. Summary and status table

The Portfolio page is where a signed-in user keeps a list of stock holdings (symbol, quantity, average buy price), sees
what they are worth at live prices, and reads a set of computed views over that list: value over time against the
Nifty 50, allocation, concentration and sector skew, per-holding return, news, and a what-if sandbox. Around the
holdings sit optional records the user can add: purchase lots and purchase dates for tax, cash and physical metals,
booked gains for the financial year, a decision journal written on every change, and a conviction board. Holdings can
be added one at a time, imported from a broker file (CSV, XLSX, DOCX, PDF or image), or proposed by Mitra in chat and
confirmed by the user on a card. Every number on the page is arithmetic on the user's own inputs and public prices;
nothing here gives investment advice.

| Item | Value |
| --- | --- |
| Owner area | Portfolio and import (`src/lib/holdings.ts`, `src/lib/portfolio`, `src/lib/portfolio-import`, `src/app/(app)/portfolio`, `src/app/api/holdings`, `src/app/api/portfolio-import`, `src/components/portfolio`, `src/lib/tax`, `src/lib/cash`, `src/lib/bullion`, `src/lib/tradeJournal`, `src/lib/conviction`, and their `api/` routes) |
| ADRs | [0012](../decisions/0012-portfolio-holdings-and-real-data-wiring.md) (holdings storage), [0022](../decisions/0022-mitra-navigation-and-file-import.md) (file import), [0043](../decisions/0043-portfolio-page-layout.md) (page layout), [0055](../decisions/0055-holdings-watchlist-derived.md) (derived watchlist), [0064](../decisions/0064-advisor-holdings-first-page.md) (advisor reads holdings), [0080](../decisions/0080-mitra-proposes-holding-changes.md) (Mitra proposes, user confirms), [0085](../decisions/0085-portfolio-guardrail-rules.md) (portfolio rules), [0087](../decisions/0087-physical-bullion-holdings.md) (physical metals), [0095](../decisions/0095-funds-on-the-conviction-board.md) and [0098](../decisions/0098-ipos-on-the-conviction-board.md) (conviction board kinds) |
| Issue | #676 |
| Last reviewed | 2026-12-29 (holding commands and lots, #679). Before that: 2026-12-24, read from code. No database, network or environment calls were made for this page; no tests were run. Updated 2026-12-25 for #771 (duplicate add, import merge and matching), read from code. |

Status of the parts covered here:

| Part | State in code |
| --- | --- |
| Manual add, edit, sell, remove | Built. `POST`, `PATCH`, `DELETE` on `/api/holdings`. |
| Purchase lots and purchase dates (tax) | Built. Optional; used only by the tax view. |
| File import (CSV, XLSX deterministic; DOCX, PDF, image through the user's AI key) | Built. Extract, review, confirm. Nothing is saved before confirm. |
| Mitra-proposed holding change | Built. The model proposes, a card confirms, and the card calls the same holdings API. |
| Portfolio value chart, allocation, risk cards, per-holding return, peak since purchase | Built. Computed on each page load from live quotes and daily closes. |
| What-if sandbox and saved scenarios | Built. Arithmetic only; nothing is traded or saved except the legs. |
| Tax view, cash, physical metals, booked gains | Built. Secondary; see section 5.4. |
| Decision journal | Built. Written on each holding change; read per stock on the stock page. The full-list component is not mounted (section 12). |
| Conviction board | Built. Separate feature area; described here only as a secondary area. |
| XIRR or CAGR | Not on this page. The Advisor Performance view shows an annualised XIRR (`src/components/advisor/PerformanceView.tsx`). |

## 2. Goals and non-goals

Goals (as implemented):

- The holdings list is the single source of truth for quantity and average price. Every computed view reads the same list.
- Live prices are optional. A holding without a price is still counted at cost, shown as unpriced, and never given a made-up value.
- Nothing from an import is written until the user confirms the reviewed rows. The extract step is stateless on the server.
- Each change to a holding writes a decision journal snapshot, so the reason and the facts at that moment are kept.
- Every route resolves the caller with `getCurrentUserId()` and scopes every query to that user.

Non-goals (as implemented today):

- No transaction history. Holdings store the current quantity and average price only. The value chart applies today's quantities to past closes; it is not a replay of trades.
- No XIRR or CAGR on this page, and no dividends, corporate actions (splits, bonus issues) or brokerage in the return figures.
- No automatic sync with a broker. Import is a one-off file read.
- No target-weight rebalancing. The rebalance sandbox is a what-if on the user's own legs.
- No tax filing or tax advice. The tax view is an estimate that leaves out surcharge, cess, brokerage, STT and carried-forward losses.
- No merge of two existing holdings of the same symbol (see section 12). A manual add of a symbol already held is refused with 409 (#771).

## 3. User flows

**Add a holding by hand.** On `/portfolio`, "Add position" opens `AddHoldingForm`. It needs a symbol, a positive quantity and a positive average price, with an optional reason (up to 280 characters, saved to the journal). It posts to `POST /api/holdings`. On success the page refreshes.

**Edit or sell.** `HoldingRow` edits quantity and average price with `PATCH /api/holdings/{id}`. If the new quantity is lower than the holding, the row also sends an optional sale price, which is kept on the journal entry. If saved purchase lots no longer add up, the row says so under the holding and links to the Tax page; the lots are kept. Import, Mitra's proposal card and the onboarding holdings list say the same after an update (the onboarding note has no link, so it does not pull the user out of setup). Removing a holding sends `DELETE /api/holdings/{id}` with an optional reason and sale price.

**Set purchase lots and purchase dates.** From the tax view, `LotEditor` saves lots with `PUT /api/holdings/{id}/lots`. A purchase date for a holding is set with `PUT /api/holdings/{id}/purchase-date`. Both are optional and used only for tax and the peak-since-purchase figure.

**Import a file.** The Mitra widget (`AiWidget`) accepts a file and posts it to `POST /api/portfolio-import/extract`. The response is shown in `ImportPreviewCard`. The user ticks rows, resolves unmatched or ambiguous names, and clicks "Add N holdings", which posts to `POST /api/portfolio-import/confirm`. Closing the card before that click writes nothing. Onboarding (`HoldingsStep`) uses the same extract and confirm pair, and adds single holdings through `POST /api/holdings`.

**Mitra proposes a change.** In chat, the model can call `propose_holding_change` (`src/lib/ai/holdingProposalTool.ts`, `src/lib/mitra-chat/holdingProposal.ts`) with `add`, `update` (new totals) or `remove`. The tool checks the proposal against the user's holdings and writes nothing. `HoldingProposalCard` shows the numbers, lets the user edit them, and on Confirm calls the holdings route. Adding a symbol already held, or changing one not held, is rejected with a reason.

**Read the views.** The page shows the headline value, invested amount, total return and today's change; the value chart (1 month, 6 months, 1 year, 5 years, against Nifty 50, or a range fan); allocation; three risk notes; the holdings table with filters (All, In profit, In loss); and news for the holdings. "Export CSV" downloads every holding, not just the filtered rows, with symbol, quantity, average price, live price, value and unrealised P&L (no company names).

Related pages under `/portfolio`: `cash` (CashHub), `metals` (BullionManager, physical gold, silver and platinum, ADR 0087) and `tax` (TaxHub).

**What-if.** The sandbox (`RebalanceSandbox`) takes up to six legs: put an amount into a stock (optionally from recorded cash) or sell shares of a holding. It shows sector, top-holding and cash shares before and after. Up to ten scenarios can be saved by name (`ScenarioBar`); saved scenarios store the legs only.

## 4. Architecture

Component view. Solid boxes are code paths; the external services are the only nodes outside the repository.

```mermaid
flowchart LR
  subgraph UI["Portfolio UI"]
    Page["portfolio/page.tsx (server)"]
    Client["PortfolioPageClient.tsx"]
    AddForm["AddHoldingForm.tsx"]
    Row["HoldingRow.tsx and HoldingDrawer.tsx"]
    Views["PortfolioHero with LineChart and chartGeometry, AllocationCard, RiskCopilotCard, HoldingsSection, PortfolioNews"]
    Sandbox["RebalanceSandbox.tsx and ScenarioBar.tsx"]
    TaxUI["TaxHub.tsx and LotEditor.tsx"]
    CashUI["CashHub, CashManager, BullionManager"]
    Import["AiWidget.tsx and ImportPreviewCard.tsx"]
    Card["mitra-chat/HoldingProposalCard.tsx"]
  end

  subgraph Routes["Route handlers"]
    HoldingsAPI["api/holdings (GET, POST, PATCH, DELETE, lots, purchase-date)"]
    ImportAPI["api/portfolio-import (extract, confirm)"]
    WhatIfAPI["api/what-if (simulate, scenarios)"]
    TaxAPI["api/tax"]
    CashAPI["api/cash"]
    BullionAPI["api/bullion"]
    JournalAPI["api/journal"]
    ConvictionAPI["api/conviction"]
  end

  subgraph Core["Pure logic and stores"]
    Commands["lib/holdingCommands.ts (createHolding, changeHolding, removeHolding)"]
    Holdings["lib/holdings.ts (store: list, get, add, update, delete)"]
    Enriched["lib/dashboard/enrichedHoldings.ts getEnrichedHoldings"]
    Metrics["lib/portfolio/portfolioMetrics.ts and lib/dashboard/heroMetrics.ts (computeHero)"]
    Rebalance["lib/portfolio/rebalance.ts simulateWhatIf"]
    Compare["lib/portfolio/compare.ts and peak.ts, yearRange.ts"]
    Series["lib/dashboard/portfolioSeries.ts and portfolioHistory.ts"]
    Importer["lib/portfolio-import (extractStructured, extractUnstructured, match, diff, normalize)"]
    Guardrails["lib/alerts/guardrails.ts createGuardrailAlertsForHolding"]
    Journal["lib/tradeJournal (record.ts, snapshot.ts, store.ts)"]
    Tax["lib/tax (lots, india, ledger, report)"]
    Stores["lib/cash, lib/bullion, lib/conviction, lib/portfolio/scenarioStore.ts"]
  end

  subgraph Ext["External"]
    Mongo[("MongoDB collections (section 7)")]
    FA["fundamentals-api (search, company, ratios, prices)"]
    Quotes["Yahoo quotes, then fundamentals-api quotes"]
    AIP["User's AI provider (image, PDF, DOCX only)"]
    Upstash["Upstash Redis (rate limit, optional)"]
  end

  Page --> Enriched
  Client --> AddForm
  Client --> Row
  Client --> Views
  Client --> Sandbox
  Views --> Metrics
  Sandbox --> Rebalance
  AddForm --> HoldingsAPI
  Row --> HoldingsAPI
  TaxUI --> TaxAPI
  TaxUI --> HoldingsAPI
  CashUI --> CashAPI
  CashUI --> BullionAPI
  Import --> ImportAPI
  Card --> HoldingsAPI
  Sandbox --> WhatIfAPI

  HoldingsAPI --> Holdings
  HoldingsAPI --> Commands
  ImportAPI --> Importer
  ImportAPI --> Holdings
  ImportAPI --> Commands
  Commands --> Holdings
  Commands --> Guardrails
  Commands --> Journal
  WhatIfAPI --> Rebalance
  TaxAPI --> Tax
  CashAPI --> Stores
  BullionAPI --> Stores
  JournalAPI --> Journal
  ConvictionAPI --> Stores

  Enriched --> Holdings
  Enriched --> Quotes
  Enriched --> FA
  Importer --> FA
  Importer --> AIP
  Journal --> Quotes
  Journal --> FA
  Guardrails --> Mongo
  Holdings --> Mongo
  Tax --> Mongo
  Stores --> Mongo
  Journal --> Mongo
  HoldingsAPI --> Upstash
  ImportAPI --> Upstash
```

Main request, adding one holding by hand. It is also the path for a confirmed Mitra proposal and for onboarding.

```mermaid
sequenceDiagram
  autonumber
  participant U as "User"
  participant F as "AddHoldingForm or HoldingProposalCard"
  participant API as "POST /api/holdings"
  participant Z as "createHoldingSchema (zod)"
  participant H as "createHolding and addHolding (holdings collection)"
  participant G as "createGuardrailAlertsForHolding"
  participant J as "recordHoldingEvent (tradeJournal)"
  participant R as "resyncUserHoldings and autoSpawnForHolding"
  participant M as "Mitra chat model"

  opt Mitra path
    M->>F: propose_holding_change result (awaiting confirmation, nothing written)
    U->>F: Confirm on card, edits allowed
  end
  opt Manual path
    U->>F: Add position
  end
  F->>API: symbol, quantity, avgPrice, optional reason
  API->>API: getCurrentUserId
  API->>Z: validate body
  alt invalid body
    Z-->>API: issues
    API-->>F: 422 with error text
  else valid
    API->>H: insert holding, symbol upper-cased
    H-->>API: holding with new id
    API->>R: scheduled with after()
    API-->>F: 201 with holding
    Note over H,J: Runs after the response, in after()
    H->>G: createHolding, default trailing stop and drawdown alerts
    G->>G: create two alerts, log to Mitra activity, deliver notification
    G-->>J: alerts now exist, so the snapshot sees them
    J->>J: quote, ratios, latest note, guardrail types
    J->>J: insert snapshot, event buy
  end
```

State view of the import review (the only lifecycle in this area with more than one step).

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Reading: file chosen, extract request sent
  Reading --> Unreadable: 400 no_ai_key, 422 unreadable or no_holdings_found, 429
  Reading --> Review: 200, proposed changes returned, nothing saved
  Unreadable --> Idle: dismissed
  Review --> Review: tick or untick row, pick candidate
  Review --> Submitting: Add N holdings, confirm request sent
  Review --> Closed: card closed, nothing saved
  Submitting --> Added: 200, succeeded count shown
  Submitting --> Review: error message shown, rows kept
  Added --> Closed: Done
  Closed --> [*]
```

Row states inside `Review`: a `matched` row starts ticked. An `ambiguous`, `unmatched` or `unavailable` row starts unticked and cannot be
ticked until the user picks a symbol from the candidates or the search box (`ImportPreviewCard.tsx`).

### 4.1 File import sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as "User"
  participant W as "AiWidget and ImportPreviewCard"
  participant E as "POST /api/portfolio-import/extract"
  participant P as "parseCsvText or parseXlsxBuffer (no AI)"
  participant X as "extractFromImage, extractFromPdf, extractFromDocx"
  participant AI as "User's AI provider"
  participant D as "buildProposedChanges (diff.ts)"
  participant FA as "fundamentals-api /search"
  participant C as "POST /api/portfolio-import/confirm"
  participant H as "holdings (addHolding, updateHolding)"
  participant G as "Guardrail alerts"
  participant J as "Trade journal"

  U->>W: choose file
  W->>E: multipart form, field file
  E->>E: getCurrentUserId, size up to 10 MB, not .xls, detect kind
  alt csv or xlsx
    E->>P: parse, find header in first 5 rows, read rows
    P-->>E: holdings, plus skipped rows and merge notes (both returned, #1082)
  else image, pdf or docx
    E->>E: load user's AI config (no key gives 400 no_ai_key)
    E->>X: file bytes, or extracted text cut to 20000 characters
    X->>AI: generateObject with extraction schema
    AI-->>X: holdings, checked by zod (quantity and price above zero)
    X-->>E: holdings or error message
  end
  E->>D: holdings
  D->>H: listHoldings for this user
  D->>FA: ticker first, then up to three name fragments if it is not exact
  FA-->>D: company candidates, scored against the extracted text
  D-->>E: proposed changes with matchStatus, action, before and after
  E-->>W: 200 data array, nothing written
  W->>U: review card
  U->>W: tick rows, resolve names, Add N holdings
  W->>C: changes with matchedSymbol, action, existingHoldingId, after
  loop each change
    alt action update and existingHoldingId set
      C->>H: changeHolding, replaces quantity and average price
      H->>J: journal entry, event from before and after
    else any other change
      C->>H: createHolding
      H->>G: default guardrails when the holding is created
      G-->>J: journal entry after alerts exist
    end
  end
  C-->>W: succeeded count and failedSymbols
```

The confirm route finds each target **by symbol on the server** (the client's `action` and `existingHoldingId` are not
trusted), so a stale preview or a repeated symbol updates the one holding instead of creating a second. A new holding
gets the same side effects as a manual add (`lib/holdingCommands.ts`, run in `after()`): default guardrail alerts, the
journal entry and `autoSpawnForHolding`, with one `resyncUserHoldings` call for the batch. Failures are logged (source `portfolio-import`) with the symbol (#676).

## 5. Domain rules

### 5.1 Metric formulas

Names are the exported or module-private functions in the files shown. "Priced" means the holding has a live price
(`ltp` is not null). Quantities are assumed positive: the API schemas reject zero and negative values, but the pure
functions do not re-check them.

| Metric | Function (file) | Formula | Missing price (ltp null) | Zero quantity or no cost | Cash |
| --- | --- | --- | --- | --- | --- |
| Invested (cost) | `portfolioTotals().invested` (`portfolioMetrics.ts`) | Sum of quantity times average price over all holdings | Still counted, because cost is known | Adds 0 | Not included |
| Current value | `portfolioTotals().totalValue` | Sum of quantity times ltp over priced holdings | Excluded (contributes 0) | n/a | Not included; cash is a separate figure |
| Unrealised P&L, per holding | `holdingValue`, `holdingCost`, `holdingPl` (`lib/portfolio/valuation.ts`), shared by the screens, alerts and AI context | value minus cost | null | n/a | n/a |
| P&L %, per holding | `holdingReturnPct` (wraps private `returnPct`) | P&L divided by cost, times 100 | null | cost of zero or less gives null | n/a |
| Headline total return | `computeHero` (`lib/dashboard/heroMetrics.ts`, used by `PortfolioHero`) | (value minus cost basis) divided by cost basis, times 100. Cost basis is `investedPriced` (the cost of the holdings that have a price) when given, otherwise `invested`. Both heroes pass `investedPriced` from `portfolioTotals` (#676) | Left out of both value and the return's cost basis, so it cannot read as a loss. It still counts in "Invested"; `unpricedCount` is available for a note (design follow-up #681) | Cost of zero or less gives null | Not included |
| Headline today % | `computeHero` | `todayChange` divided by (value minus `todayChange`), times 100. Null when that base is not above 0 | n/a | n/a | n/a |
| Chart stats (High, Low, Change) | `seriesStats` (`lib/dashboard/chartGeometry.ts`), shown by `LineChart` with `showStats` | High and low of the series; change is last minus first; change % is from the first value, null when the first is 0 | Series only holds complete days (see value over time) | n/a | n/a |
| Day change, portfolio | `portfolioTotals().todayChange` | Sum of quantity times `dayChange` over priced holdings | `dayChange` null counts as 0 | n/a | n/a |
| Day change, per holding | `getEnrichedHoldings` (`dashboard/enrichedHoldings.ts`) | ltp minus previous close | null if either is missing | n/a | n/a |
| Day change %, per holding | `getEnrichedHoldings` | The upstream quote's `change_pct`, passed through, not recomputed | null | n/a | n/a |
| Sector weight | `sectorWeights` | Priced value per sector divided by priced total, times 100. A sector is counted once whichever name is stored (note below). Sectors beyond 6 fold into "Other". No sector means "Other"; when sectors are folded, those holdings join the same slice, so there is only one (#972). Empty when the total is 0 | Excluded | n/a | Not included |
| Holding allocation (table) | `HoldingRow` | value divided by portfolio `totalValue`, times 100 | Shown as 0 | n/a | Not included |
| Concentration | `concentration` | Top 3 priced values divided by priced total, times 100; largest holding as a share | Excluded | n/a | Not included |
| Risk card severity | `buildRiskCards` | Top 3 share: high at 50 or more, medium at 35 or more. Top sector: high at 40, medium at 30. A holding above the risk profile's single-stock limit (ADR 0075) names it, and a "low" concentration becomes "medium" | No cards when nothing is priced | n/a | n/a |
| Return ranking | `returnRanking` | Gainers have return above 0, sorted high to low; losers below 0, sorted low to high | Neither list | Return of exactly 0 appears in neither list | n/a |
| Filters | `filterHoldings` | "In profit" means P&L above 0; "In loss" means below 0 | Only under All | n/a | n/a |
| Peak since purchase | `peakSincePurchase` (`portfolio/peak.ts`) | Highest daily close on or after the purchase date. The live price counts as a close. Below-peak % is (peak minus ltp) divided by peak, times 100, never negative | null: no label shown, also when the holding's history is not current (#1069) | n/a | n/a |
| 52-week position | `yearRange` (`portfolio/yearRange.ts`) | (ltp minus low) divided by (high minus low), clamped to 0 to 1. "Near high" at 0.95 or more; "near low" at 0.05 or less | null if any input is missing or high is not above low | n/a | n/a |
| Value over time | `buildPortfolioSeries` (`dashboard/portfolioSeries.ts`) | Sum of current quantity times close, per day, only on days where every priced holding has a close | A holding with no price history is left out and named in `gaps` | n/a | n/a |
| Return over the range | `returnPct` (`portfolio/compare.ts`) | (value divided by first non-zero value, minus 1) times 100 | null points | n/a | n/a |
| Difference from Nifty 50 | `alphaPct` | Last portfolio return minus last benchmark return, in percentage points | null if either end is missing | n/a | n/a |
| Range fan | `volatilityFan` | Needs at least 8 points, all above 0. Sigma is the sample standard deviation of log returns. Band is last value times exp(minus or plus sigma times the square root of k), for k = 1 to max(2, round(0.3 times n)). No drift. A statistical range, not a forecast | No fan drawn | n/a | n/a |
| Benchmark alignment | `alignToDates` | Nifty close on or before each date; null before its first close | null | n/a | n/a |
| Allocation with metals | `AllocationCard` with `withSlice` | Adds a "Precious metals" slice at the estimated value, and the other slices are rescaled. The card says the value and return cover stocks only | Metals without a price are left out of the total | n/a | Cash slice only when `includeCash` is set (cash page) |

**Sector names (#964).** A stored sector may be a Yahoo sector, an NSE sector or a Screener industry, so `canonicalSector` (`src/lib/funds/sectorNames.ts`) puts equivalent names under one before adding them up: Banks, Finance and Financial Services are one slice, as are IT - Software and Technology. The allocation card, risk card, what-if, advisor audit, gaps, fit and stress checks, the portfolio brief and the research report all use it; each holding still shows its own stored name. Wider roll-ups (Consumer Cyclical, Basic Materials, Industrials) are not applied, so such a sector and its industries stay apart.

**Rebalance what-if** (`simulateWhatIf`, `lib/portfolio/rebalance.ts`):

- Starting positions are the priced holdings only. Unpriced holdings are not in the what-if at all.
- Starting cash is `max(cash, 0)`.
- `add` with `fromCash` false: the amount is added to the position's value and cash is unchanged, so the total rises by the amount. With `fromCash` true: the amount is capped at the cash left, a warning is given if capped, and cash falls by the amount used. A symbol not held becomes a new position with its sector (or "Other"), zero shares and no price.
- `trim`: shares sold are capped at shares held. Proceeds are shares times ltp, added to cash, and taken off the position's value. A position whose value falls to 0.005 or below is removed. A trim of a holding with no price gives 0 proceeds. A trim of a symbol the user does not hold (including an unpriced holding) gives a warning that there is nothing to trim.
- Legs with a zero, negative or non-finite amount or share count are skipped with a warning.
- Snapshot: equity is the sum of positions; total is equity plus cash; cash share is cash divided by total; sector shares, top-3 share and largest holding are divided by equity.

**Scenario maths** (`lib/portfolio/scenarios.ts`, `scenarioStore.ts`): a scenario stores its name and legs only. The
result is recomputed on read. Limits: up to 6 legs per scenario, up to 10 scenarios per user, names up to 40
characters, amounts and shares above 0 and at most 1,000,000,000,000. Saving under an existing name replaces it.

**Cash summary** (`lib/cash/summary.ts`): equity and cash are each floored at 0; total is their sum; each share is
its part divided by total, or 0 when total is 0.

**Physical metals** (`lib/bullion/value.ts`): value is `valueOfWeight` of the matching commodity price row times grams.
A missing price gives a null value (never zero) and is counted in `unpriced`. Cost is buy price per gram times grams,
and gain is only computed when both value and a buy price exist.

**Tax** (`lib/tax/india.ts`, `lots.ts`, `ledger.ts`): the constants are in `india.ts` and the rates are described as
those in force from the Budget of 23 July 2024 (`RULES_AS_OF`).

- Short-term capital gains tax: 20 per cent of net short-term gains.
- Long-term capital gains tax: 12.5 per cent of long-term gains above a 125,000 exemption.
- A lot is long term once held more than 12 months (the day after the 12-month anniversary).
- Shares bought before 1 February 2018 get no gain estimate (`excluded: before_2018`).
- A lot with no date or no price has no term or gain and is counted as unknown.
- A net short-term loss is set against long-term gains before the 125,000 exemption is applied. A long-term loss offsets only long-term gains.
- Lot gain is quantity times (ltp minus average price of the lot).
- "Behind older" marks a losing lot that has an older non-losing lot of the same holding, because shares are sold oldest first.
- Harvest candidates are losing dated lots, ranked by estimated tax saved against gains already booked this financial year.
- The financial year runs 1 April to 31 March (`financialYear`).

**Decision journal snapshot** (`lib/tradeJournal/record.ts`, `snapshot.ts`):

- Event: `buy` when there was no holding before; `exit` when the holding is removed; `add_more` when quantity rises; `trim` when it falls; `edit` when quantity is the same (average price changed).
- Sale price is kept only for `exit` and `trim`.
- Market price is the quote's price, or null.
- P/E is read from the ratio named "Stock P/E" or "P/E"; ROCE from "ROCE" or "Return on capital employed". Each is null if missing.
- Thesis is the newest note that names the symbol, its body cut to 2,000 characters.
- Guardrails are the distinct active types `trailing_stop` and `cumulative_drawdown` on that symbol.
- Reason is cut to 280 characters. Only `reason` and `postMortem` can be edited later.
- Failures are logged and return null. Lookups run with `Promise.allSettled`, so one failed lookup leaves only that field empty.

**Conviction board** (`lib/conviction/board.ts`): distance to target is |target minus price| divided by price, in
percent. A target is "reached" when price is at or below (or at or above, by direction), "near" within 5 per cent,
"waiting" otherwise. No target gives "no target"; no price gives "no price". Each entry with a target keeps one
ordinary alert through the alerts store (`lib/conviction/store.ts`).

### 5.2 Import limits and matching

| Rule | Value | Source |
| --- | --- | --- |
| Maximum file size | 10 MB; an empty file is refused | `extract/route.ts` (`MAX_FILE_BYTES`) |
| Content check | The content must match the kind: a zip for XLSX and DOCX (at most 2,000 directory records and 30 MB unpacked, measured by unpacking every entry the parsers' own zip reader lists; an entry with a wrong declared size is refused), `%PDF-` for PDF, no NUL bytes in CSV (#678). Entries may not share their packed bytes (#1096) | `fileChecks.ts` |
| Request length | A declared length over 10 MB (plus 64 KB for multipart) is refused before the body is read | `extract/route.ts` |
| Sheet rows | More than 5,000 rows below the first is refused | `extractStructured.ts` |
| PDF pages | More than 50 is refused | `extractUnstructured.ts` |
| Rows from the AI | More than 500 is refused | `extractUnstructured.ts` |
| Old `.xls` | Refused; the user is asked to save as `.xlsx` or `.csv` | `extract/route.ts` |
| Accepted kinds | `text/csv` or `.csv`; spreadsheetml or `.xlsx`; wordprocessingml or `.docx`; PDF; an image whose content is PNG, JPEG, WebP, GIF or HEIC (the type sent to the provider comes from the content) | `extract/route.ts` (`detectKind`), `fileChecks.ts` |
| CSV delimiters | Comma, semicolon or tab, chosen by the most occurrences in the first non-empty line. A byte order mark is removed | `extractStructured.ts` |
| XLSX | First worksheet only; the first 256 columns, and 500 characters of a cell | `xlsxRowsChild.cjs` |
| XLSX reading limits | Read in a separate process with 10 seconds and a 256 MB heap; column settings, validation lists and conditional formats are skipped (#1096) | `readXlsxRows.ts`, `xlsxRowsChild.cjs` |
| Header row | Searched in the first 5 rows. It must contain a Symbol, a Quantity and an Avg Price alias | `extractStructured.ts` |
| Symbol aliases | symbol, ticker, scrip, instrument, security, stock, company | `extractStructured.ts` |
| Quantity aliases | net qty, quantity, qty, no of shares, shares, units, holding qty | `extractStructured.ts` |
| Price aliases (priority order) | avg price, average price, buy price, avg cost, average cost, purchase price, buy avg, average, avg, cost, price, rate | `extractStructured.ts` |
| Row skipped when | No symbol; a summary label such as "Total"; quantity zero, negative or missing; average price zero, negative or missing | `extractStructured.ts` |
| Repeated symbol in a file | Merged: quantities add, average price is weighted by quantity and rounded to 2 decimals. Rows the user picked for one company are merged the same way in the preview and on confirm, so the preview shows what will be saved (#771) | `normalize.ts` (`mergeDuplicates`), `merge.ts` (`mergeBySymbol`), `diff.ts`, `resolve.ts` |
| Symbol cell | Exchange suffixes (`-EQ`, `.NS`, `.BO`) removed. A single all-caps or all-lower token is a ticker; text with spaces or mixed case is a name | `normalize.ts` (`normalizeSymbol`) |
| Indian rupee text | Symbols, `Rs`, `INR` and commas removed. Brackets (negative) and unreadable text are NaN | `normalize.ts` (`parseAmount`) |
| PDF or DOCX text sent to the model | First 20,000 characters; the review card says when a file was cut. Fenced in `<untrusted>` tags, temperature 0 | `extractUnstructured.ts` (`MAX_TEXT_CHARS`) |
| Scanned or image-only PDF | Refused with a message; there is no OCR | `extractUnstructured.ts` |
| Rate limit, extract and confirm | `ai` tier: 15 per 60 seconds signed in, 6 anonymous, when the limiter is configured | `rateLimit.ts` |
| Extract run time | 60 seconds maximum | `extract/route.ts` (`maxDuration`) |
| Holdings per import | 100; a file with more is refused at extract, before any lookup (#973) | `types.ts` (`MAX_IMPORT_ROWS`) |
| Confirm batch size | 1 to 100 changes per request; symbol up to 20 characters | `confirm/route.ts` |
| Matching thresholds | An exact ticker matches on its own. Otherwise a row is matched only when its best score is 0.9 or more and beats the next contender by more than 0.10 (#771). A score of 0.55 or more is a contender the user picks from; up to 3 are shown. A word-boundary prefix scores 0.75. Company names are compared without a trailing Limited or Ltd | `match.ts` |
| Match outcome | `matched` (exact ticker, or one clear contender as above), `ambiguous` (two or more contenders, the user picks), `unmatched` (no contender at 0.55), `unavailable` (a lookup could not be answered and no exact ticker was found, #907) | `match.ts` |

The thresholds are described in code as a starting point, not tuned on labelled data.

### 5.3 Lot and purchase date rules

| Rule | Value | Source |
| --- | --- | --- |
| Lots per holding | Up to 50 | `lots.ts` (`MAX_LOTS`) |
| Lot quantity and price | Above 0, at most 1,000,000,000,000 | `lots.ts` |
| Lot purchase date | A real `YYYY-MM-DD`, not later than today | `lots.ts` (`lotsSchema`) |
| Lots add up | Quantity must match the holding within 0.000001 | `lots.ts` (`checkLots`) |
| Lot cost | Sum of quantity times price must be within 1 per cent of quantity times the holding's average price | `lots.ts` (`COST_TOLERANCE`) |
| Empty lot list | Removes the lots; the holding is then one lot | `lotStore.ts` |
| Lots that do not check | Tax uses the whole holding as one lot, with the holding's purchase date | `lots.ts` (`taxLotsFor`) |
| Purchase date for a holding | `YYYY-MM-DD`, not in the future; `null` clears it | `purchase-date/route.ts` |
| Lots after a holding edit | Kept as they are. `changeHolding` rechecks them and returns `lotsStale`; the screen says they need updating, and the tax view uses one lot until they add up | `holdingCommands.ts`, `taxLotsFor` |
| Lots and purchase date after a delete | Both removed with the holding (#679). Dates left by earlier deletes stay and are ignored | `deleteHolding` |

## 6. API reference

Checked against `public/openapi.json`. Auth is a Clerk session cookie. A personal access token can only `GET` holdings and watchlists here ([ADR 0119](../decisions/0119-access-tokens-are-an-allow-list-of-reads.md)).
`bearerAuth` in the spec). Envelopes are `{ success, data, error }` unless stated.

| Method and path | Handler | Rate tier | Body or query | openapi | Notes |
| --- | --- | --- | --- | --- | --- |
| GET `/api/holdings` | `holdings/route.ts` | Default (proxy, hosted) | none | Documented: 200, 401 | Raw stored holdings, sorted by creation. No live price |
| POST `/api/holdings` | `holdings/route.ts` | Default (proxy, hosted); no route wrapper | `symbol`, `quantity`, `avgPrice`, optional `reason` | 201, 401, 409, 422 | Creates; guardrails, journal, RAG resync and analyst spawn in `after()`. Symbol must be a ticker, quantity and price finite and up to 1e12; 409 past 500 holdings (#676). 409 when the symbol is already held, with a message to edit that holding (#771). Two simultaneous adds can both pass the check in code; the unique index, once created by [the runbook](../runbooks/677-duplicate-holdings.md), refuses the second with the same 409 (#677) |
| PATCH `/api/holdings/{id}` | `holdings/[id]/route.ts` | Default (proxy, hosted) | `quantity`, `avgPrice`, optional `reason`, `salePrice` | 200, 401, 404 | `data` carries `lotsStale`. The route also returns 422 for an invalid body, which openapi does not list |
| DELETE `/api/holdings/{id}` | `holdings/[id]/route.ts` | Default (proxy, hosted) | optional `reason`, `salePrice` | 200, 401, 404, 422 | Removes lots and the purchase date |
| PUT `/api/holdings/{id}/lots` | `holdings/[id]/lots/route.ts` | Default (proxy, hosted) | `lots` (array of quantity, price, purchaseDate) | 200, 401, 404, 422 | Returns 500 on save failure, not in openapi |
| PUT `/api/holdings/{id}/purchase-date` | `holdings/[id]/purchase-date/route.ts` | Default (proxy, hosted) | `purchaseDate` string or null | 200, 401, 404, 422 | Returns 500 on save failure, not in openapi |
| POST `/api/portfolio-import/extract` | `portfolio-import/extract/route.ts` | `ai` (and the proxy default tier in hosted mode) | multipart `file` | 200, 400, 401, 422, 429 | Success `{ success, data: changes, warnings, skippedRows }`. Error bodies are `{ error, message }` with no `success` field. 400 is `no_ai_key` |
| POST `/api/portfolio-import/confirm` | `portfolio-import/confirm/route.ts` | `ai` (and the proxy default tier in hosted mode) | `changes` (1 to 100) | 200, 401, 422, 429 | Success `{ success, data: { succeeded, failedSymbols, lotsStaleSymbols } }`. 422 body is `{ error, message }` |
| GET `/api/tax` | `tax/route.ts` | Default (proxy, hosted) | optional query `bookedShort`, `bookedLong` | 200, 401, 422 | 500 not documented. Uses the saved figure when a query value is absent |
| PUT `/api/tax` | `tax/route.ts` | Default (proxy, hosted) | `bookedShort`, `bookedLong` (both required) | 200, 401, 422 | Saves for the current financial year |
| GET, POST `/api/cash` | `cash/route.ts` | Default (proxy, hosted) | `label`, `amount` on POST | GET 200, 401. POST 201, 401, 409, 422 | 409 at the cap (20) |
| PATCH, DELETE `/api/cash/{id}` | `cash/[id]/route.ts` | Default (proxy, hosted) | `label` or `amount` | PATCH 200, 401, 404, 422. DELETE 200, 401, 404 | |
| GET, POST `/api/bullion` | `bullion/route.ts` | Default (proxy, hosted) | `metal`, `grams`, optional purity, buy price, note | GET 200, 401. POST 201, 401, 409, 422 | Values are estimates; 409 at the cap (30) |
| PATCH, DELETE `/api/bullion/{id}` | `bullion/[id]/route.ts` | Default (proxy, hosted) | optional fields | PATCH 200, 401, 404, 422. DELETE 200, 401, 404 | |
| GET `/api/journal` | `journal/route.ts` | Default (proxy, hosted) | optional `symbol` | Documented: 200, 401 | Newest 500 entries. 500 not documented |
| DELETE `/api/journal` | `journal/route.ts` | Default (proxy, hosted) | none | Documented: 200, 401 | Deletes the whole journal |
| PATCH `/api/journal/{id}` | `journal/[id]/route.ts` | Default (proxy, hosted) | optional `reason`, `postMortem` | 200, 401, 404, 422 | Only the user's own words change |
| DELETE `/api/journal/{id}` | `journal/[id]/route.ts` | Default (proxy, hosted) | none | 200, 401, 404 | |
| GET, PUT `/api/conviction` | `conviction/route.ts` | Default (proxy, hosted) | `kind`, `symbol`, `tag`, `waitFor`, `targetPrice`, `targetDirection`, `noteId`, `maxPe` | GET 200, 401. PUT 200, 401, 404, 409, 422 | Fund and IPO names are looked up, not taken from the request |
| DELETE `/api/conviction/{symbol}` | `conviction/[symbol]/route.ts` | Default (proxy, hosted) | query `kind` | 200, 401, 404 | 404 when no entry |
| GET `/api/what-if/scenarios`, PUT `/api/what-if/scenarios` | `what-if/scenarios/route.ts` | Default (proxy, hosted) | `name`, `legs` on PUT | GET 200, 401. PUT 200, 401, 409, 422 | PUT with a new name at the cap gives 409 |
| DELETE `/api/what-if/scenarios/{id}` | `what-if/scenarios/[id]/route.ts` | Default (proxy, hosted) | none | 200, 401, 404 | 404 when not found |
| POST `/api/what-if/simulate` | `what-if/simulate/route.ts` | Default (proxy, hosted) | `legs` (1 to 6) | 200, 401, 422 | Arithmetic only. No caller in the UI; the sandbox runs the same function in the browser |

Gaps against openapi:

- PATCH `/api/holdings/{id}` can return 422, which the spec does not list.
- Several routes return 500 on a database failure, which the spec does not list (`tax`, `journal` GET, lots, purchase date).
- `/api/advisor/journal` is also described in openapi as a "decision-journal" list. It is a different store from `/api/journal` (the trade journal). The two names are easy to confuse.
- `/api/what-if/simulate` is documented but has no UI caller.

## 7. Data model

All collections are read and written through the native MongoDB driver with `getDb()`. Every document carries `userId`,
and every query filters on it. No `createIndex` call for these collections was found in `src/` or `scripts/`; any
indexes that exist would be in the database, which was not checked.

| Collection | Owner module | Fields | Notes |
| --- | --- | --- | --- |
| `holdings` | `lib/holdings.ts` | `_id`, `userId`, `symbol` (upper-cased on create), `quantity`, `avgPrice`, `createdAt`, `updatedAt` | One document per holding. Duplicates of a symbol are not blocked |
| `holdingLots` | `lib/tax/lotStore.ts` | `userId`, `holdingId`, `lots` (array of `quantity`, `price`, `purchaseDate`), `updatedAt` | One document per holding, upserted. Removed when a holding is deleted, never by an edit |
| `holdingPurchaseDates` | `lib/tax/dates.ts` | `userId`, `holdingId`, `purchaseDate` (`YYYY-MM-DD`), `updatedAt` | One per holding. Removed when a holding is deleted |
| `bookedGains` | `lib/tax/bookedStore.ts` | `userId`, `financialYear` (for example "FY 2026-27"), `short`, `long`, `updatedAt` | One per user per financial year |
| `cashEntries` | `lib/cash/store.ts` | `_id`, `userId`, `label` (up to 60), `amount`, `createdAt`, `updatedAt` | Up to 20 per user. Indexed on `userId`, `createdAt` (#680) |
| `bullionEntries` | `lib/bullion/store.ts` | `_id`, `userId`, `metal` (gold, silver, platinum), `purity` (24k or 22k, gold only), `grams`, `buyPricePerGram` (or null), `note` (up to 60), `createdAt`, `updatedAt` | Up to 30 per user |
| `tradeJournal` | `lib/tradeJournal/store.ts` | `_id`, `userId`, `symbol`, `event`, `at`, `before`, `after`, `marketPrice`, `salePrice` (optional), `pe`, `roce`, `thesis` (noteId, title, body), `reason`, `guardrails` (array), `postMortem` | Insert-only, except `reason` and `postMortem`. Listed newest first, limit 500. Indexed on `userId`, `at` (#680) |
| `whatIfScenarios` | `lib/portfolio/scenarioStore.ts` | `_id`, `userId`, `name`, `legs`, `createdAt`, `updatedAt` | Upsert by name. Up to 10 per user |
| `convictionEntries` | `lib/conviction/store.ts` | `_id`, `userId`, `kind` (stock, fund, ipo; absent means stock), `name`, `symbol`, `tag`, `waitFor`, `targetPrice`, `targetDirection`, `noteId`, `alertId`, `maxPe`, `valuationAlertId`, `createdAt`, `updatedAt` | Up to 200 per user |

Related records owned elsewhere and read here: alerts (`alerts/store`, created by guardrails and the conviction board),
user notes (`notes/userNotes`, for the thesis), user settings (`autoGuardrailsEnabled`, default on), preferences
(`onboarding.riskProfile`, for the guardrail percentages and the single-stock limit), and the user's AI key vault.

The holding `id` is the string form of `_id`. Lots, purchase dates and bookings refer to it through `holdingId`; there
is no foreign-key enforcement.

## 8. External dependencies and channels

| Dependency | Used for | Called from |
| --- | --- | --- |
| MongoDB | All collections in section 7 | Every store module (`getDb`) |
| fundamentals-api `/search` | Symbol and name candidates for imports | `match.ts` through `searchSymbolsStrict` |
| fundamentals-api company, ratios, prices | Company name and sector, P/E and ROCE for journal snapshots, five-year closes for the value chart and peak | `enrichedHoldings.ts`, `tradeJournal/record.ts`, `portfolioHistory.ts`, `readerPrices.ts`, `portfolio/page.tsx` |
| Yahoo quotes, then fundamentals-api quotes | Live price, previous close, 52-week range | `getQuotes` in `dashboard/fundamentalsApi.ts` (Yahoo first, per ADR 0024) |
| User's AI provider (through the Vercel AI SDK `generateObject`) | Reading images, PDFs and DOCX files only | `extractUnstructured.ts` |
| Commodity prices | Estimated value of physical metals | `commodities/getCommodities` |
| Upstash Redis | Rate limit counters, only when configured | `rateLimit.ts` |
| Notification channels | Message when default guardrails are created | `notifications/deliver.ts` through `guardrails.ts` |
| Libraries | `exceljs` (XLSX), `csv-parse` (CSV), `mammoth` (DOCX text), `unpdf` (PDF text), `fastest-levenshtein` (match scoring), `zod` (validation), `ai` (structured output) | Import and validation modules |

The Mitra chat model also reads holdings-derived data for its answers (`mitra-chat/context.ts`, the what-if and tax tools
in `mitra-chat/executionTools.ts`). Those are read-only, and the chat path is described in its own page.

## 9. Configuration

Variable names only. Values are never recorded here.

| Name | Purpose | Notes |
| --- | --- | --- |
| `MONGODB_URI` | Database connection | Required for every store |
| `MONGODB_DB` | Database name | |
| `FUNDAMENTALS_API_URL` | Base URL of the fundamentals service (search, company, ratios, prices, quotes) | Used by `fundamentalsApi.ts` |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | Hosted or self-host (`isHosted()`) | Changes the user id and the AI key fallback (section 10) |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | Deployment AI key and model | Used for the import only in self-host (section 10) |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Rate limit store | Without them the limiter passes every request |

The tax rates, the 125,000 exemption, the 2018 cut-off, the matching thresholds and the import limits are constants in
the code, not environment variables. A change to a rate needs a code change (see `RULES_AS_OF` in `tax/india.ts`).

## 10. Hosted vs self-host behaviour

| Topic | Hosted (`NEXT_PUBLIC_DEPLOYMENT_MODE=hosted`) | Self-host (variable unset) |
| --- | --- | --- |
| User id for every route | The signed-in Clerk user id (or a token's owner on the listed reads) | `'local'` |
| Import AI key | Only the user's own stored key. No deployment fallback (`getUserAiConfig` passes `allowEnv: false`) | The user's stored key, then `AI_PROVIDER` and `AI_API_KEY` |
| Rate limit on routes | Proxy default tier on `/api/*` for every route, plus the `ai` tier on the two import routes | The `ai` tier on the two import routes still runs when Upstash is configured, because `checkRateLimit` in `src/lib/rateLimit.ts` has no mode check. The proxy default tier does not run |

Conflict: the auth page (`docs/features/auth-and-hosted-gate.md`, section 3) says nothing is rate limited in self-host.
That is true for the proxy default tier. The `ai` tier on the import routes is still applied in self-host whenever the
Upstash variables are set. The auth page should be checked against this.
| Personal access tokens | Read only: `GET` on holdings and watchlists. Imports and every write are refused | Token routes report that tokens are not used |
| Data | The same collections, keyed by Clerk id | The same collections, keyed by `'local'` |
| Mitra proposal | Same card and route | Same card and route |
| Default guardrail alerts | Same | Same |

Operational note for self-host: these routes read and write only documents keyed by `'local'`. If a self-host install
points at a database that also holds hosted users' documents, the isolation is by `userId` in each query, not by
separate databases.

## 11. Security and privacy

**Authorisation and scoping.** Every route calls `getCurrentUserId()` first and answers 401 without a user. Every store
filters by `userId` (for example `updateHolding` uses `{ _id, userId }`). The lots and purchase-date routes check that the
holding belongs to the user before writing, using `getHolding(userId, id)`.

**Validation.** Every body is parsed with zod at the route. The import files are checked for size and kind before
parsing. The extracted holdings from the model are checked by a zod schema (`quantity` and `avgPrice` above 0).

**What the import sends to an AI provider.** The import sends nothing to the AI provider for CSV or XLSX files; parsing
is local. For the other kinds, the user's own AI key is used, and exactly the following is sent:

| File kind | Sent to the model | Not sent |
| --- | --- | --- |
| Image (screenshot) | The image bytes, with its media type, and a fixed instruction to extract every stock holding | Anything else from the account |
| PDF | Text extracted from the PDF, cut to the first 20,000 characters, with a fixed instruction | The rest of the document, and anything after the cut |
| DOCX | Raw text of the document, cut to the first 20,000 characters, with a fixed instruction | The rest of the document, formatting, images |

The system instruction is the same for all three: extract stock holdings with name or ticker, quantity and average buy
price; ignore totals, cash, mutual funds and anything that is not a listed equity holding. Nothing from the database
is sent: not the user's existing holdings, their cash, journal, notes, or identifiers. The file itself is not stored;
the server holds it in memory for the request. The file may still contain personal details (account numbers, names,
addresses, PAN) that the extraction does not strip. The code does not redact the text before sending it.

The matching step uses fundamentals-api search, which receives the extracted symbol or name fragments. It does not
receive the user id or any holding quantity.

**Mitra.** The model cannot write holdings. The proposal tool returns a check result, and the card performs the write only
after the user clicks Confirm.

**Client export.** "Export CSV" writes symbol, quantity, average price, live price, value and unrealised P&L for every
holding, with no company names. It does not escape cells, so a symbol the user typed that starts with `=` would be
written as-is. This is a review item.

**Privacy of journal text.** Reason and post-mortem text is the user's own, shown only to them. The thesis snapshot
copies the body of a note at the time of the change.

**Advice boundary.** The what-if, tax and risk texts describe the user's numbers and say so. They do not recommend a trade.
The tax view says it is an estimate and not tax advice.

## 12. Failure modes and degradation

| Condition | What the user sees | Where |
| --- | --- | --- |
| A holding's live price is unavailable (Yahoo and fundamentals both fail) | The holding is listed with no value or P&L. Its cost still counts toward invested. It is left out of allocation, risk cards, value chart and the what-if | `getEnrichedHoldings`, `portfolioMetrics.ts`, `portfolioSeries.ts`, `rebalance.ts` |
| The holdings read itself fails | `getEnrichedHoldings` returns an empty list, so the page shows the "No holdings yet" empty state, indistinguishable from a real empty portfolio | `enrichedHoldings.ts` |
| The fundamentals company lookup fails | The holding's name becomes the symbol and its sector becomes "Other" | `enrichedHoldings.ts` |
| Headline total return with an unpriced holding | Return is measured over the priced holdings only (fixed in #676; before, the unpriced cost showed as a loss). The row shows "Price unavailable"; the hero does not yet say how many are unpriced (#681) | `computeHero` in `heroMetrics.ts` |
| Default guardrail alerts fail | The holding is saved and returned. No alerts are created. The failure is swallowed | `guardrails.ts` |
| Journal snapshot fails | The holding is saved. The journal entry is missing. The failure is logged on each occurrence; the user is not told | `record.ts` |
| Portfolio page load fan-out | One five-year price request per held symbol for the value chart, one more per holding with a purchase date for peak, a company lookup per holding, plus the Nifty series, metals, news and purchase dates. Stored rows come back at once and stale ones are refreshed afterwards, at most 20 a minute per instance (#1069, see `dashboard-home.md`). A daily job also refreshes held stocks ahead of time (#1073, below) | `portfolio/page.tsx`, `getEnrichedHoldings` |
| Side effects after the response | Guardrails, journal, RAG resync and analyst spawn run in `after()`, so the platform waits for them up to the route's time limit. Not retried: a failed or timed-out one is lost | `holdingCommands.ts` |
| A holding is edited so its lots no longer add up | The portfolio row, import result or Mitra confirmation says so (the onboarding list does not); the tax view uses one lot and the Tax page names the holding. Lots are kept | `lotsStaleMessage`, `taxLotsFor` |
| Daily price refresh (#1073) | `/api/cron/refresh-price-history` (workflow, 12:40 UTC; self-host: the local scheduler, at start and daily, `local` only) asks the data service once per distinct held symbol, paused accounts left out, sending the symbol only. At most 30 requests a minute and 110 a run; `priceRefreshCursor` keeps the place so the rest follow next run. Stops on a `429`; answers 502 when nothing got through. A missed or failed run leaves the behaviour above | `lib/portfolio/priceRefresh.ts`, `priceRefreshJob.ts` |
| Onboarding quick add while search cannot be run | No popup: a line under the row says search is unavailable, and the typed NSE symbol is sent as written (checked for ticker format, not that it is listed, as on the Portfolio page). The results list also closes on Escape or when focus leaves it (#1047) | `HoldingsStep.tsx`, `quickAddSymbol` |
| A holding is deleted | Its lots and purchase date are removed; a failed clean-up is logged | `deleteHolding` |
| Two holdings of one symbol exist | Both are listed. Import's diff keeps only the last one for `update`. The what-if and allocation add them as separate positions | `diff.ts` (`Map` by symbol), `portfolioMetrics.ts` |
| Import: row has zero or negative quantity or price | The row is skipped. The review card lists each skipped row with its line in the file and the reason, and names the stocks combined from several rows (#1082) | `extractStructured.ts`, `extract/route.ts` |
| Import: a file with no recognisable header | 422 with the missing column names | `extractStructured.ts` |
| Import: an XLSX that needs more time or memory than allowed | 422 saying the workbook is too complex, and to export only holdings or save as CSV (#1096) | `readXlsxRows.ts` |
| Import: image, PDF or DOCX with no AI key | 400 `no_ai_key`, with a hint to add a key in Settings | `extract/route.ts` |
| Import: AI provider error | 422 with a normalised message | `extractUnstructured.ts` |
| Import: scanned PDF | 422 saying there is no extractable text | `extractUnstructured.ts` |
| Import: more than 100 holdings | The extract request is refused with 422 and asks for smaller files; a confirm request over 100 changes is also refused (#973) | `extract/route.ts`, `confirm/route.ts` |
| Import: stale preview | Handled (#676): the target is found by symbol on the server, so a symbol added in the meantime is updated, not duplicated. With the unique index of #677 in place, the second of two racing tabs updates the holding; before that it can still create two rows | `confirm/route.ts` |
| Manual add of a symbol already held | 409 with a message to edit the holding (#771). Two simultaneous adds: the unique index of #677 refuses the second with a 409; before it is created both can pass | `holdings/route.ts` |
| Import: `update` | Replaces the stored quantity and average price with the file's figures. It does not add the file's quantity to the existing one | `updateHolding` |
| Import: a row the user picked by hand for a stock already held | The preview loads the holdings and shows **Update** with the current figures. Until they load it shows no tag and the add is not allowed, so nothing is replaced unseen (#771) | `resolve.ts` (`resolveChange`), `ImportPreviewCard.tsx` |
| Import: a long PDF or DOCX | Cut at 20,000 characters; the response carries a warning and the review card shows it | `extractUnstructured.ts` |
| Import: fundamentals-api search fails | The row is `unavailable`, not `unmatched`, unless an exact ticker was found by a lookup that did answer. The card says the stock could not be checked; the user searches for it or imports again. The extract request does not fail for this reason (#907) | `match.ts`, `ImportPreviewCard.tsx` |
| Import: many rows | Three rows are looked up at a time. A row asks for its ticker first and stops if that is an exact match, otherwise it asks up to three more searches (#973). No new row is looked up after 30 s; the rest show as `unavailable` (#916) | `diff.ts`, `match.ts` |
| What-if: unpriced holding | Not in the what-if. Trimming it reports "you do not hold this" | `simulateWhatIf` |
| What-if: trim of a symbol added earlier in the same run | Uses 0 shares and reports it | `simulateWhatIf` |
| Rate limiter store fails | Requests pass unlimited; one warning is logged per process | `rateLimit.ts` |
| Caps reached (cash 20, bullion 30, scenarios 10, conviction 200) | 409 with a message | The store modules |
| Mongo failure on a list route | Most routes answer 500 with a message. `GET /api/holdings` has no try and catch | `holdings/route.ts` |

**Open questions (not resolved from the code):**

1. ~~Are the background writes completed on the hosting platform?~~ They now run in `after()` (#679). Not checked in production.
2. ~~Does the bulk confirm route skip `resyncUserHoldings` and `autoSpawnForHolding`?~~ Resolved in #676: it now calls both.
3. Should a second holding of the same symbol be allowed? Nothing in the code prevents it, and the manual form does not warn. Mitra's proposal check does reject it.
4. Is "update replaces, not adds" the intended import behaviour? The preview shows "before to after", which suggests replacement.
5. Is `DecisionJournal` (the full journal list) meant to be mounted? Only its `EntryItem` is imported (by the stock page's thesis card). Nothing else in `src/app` was found importing the component.
6. Is `/api/what-if/simulate` meant to have an API-only purpose? The UI computes the same result in the browser.
7. Are indexes defined on these collections in the database? Nothing in the repository defines them.
8. Is the value-over-time chart expected to show a holding's price history only from its purchase date? It uses current quantities over the whole range, which is captioned as an approximation.
9. The import preview does not check the 100-change limit before the user clicks Add. The confirm route refuses the whole batch. Read from the code; the UI text was not checked.

## 13. Testing

Tests that sit beside these files (file names only; they were not run for this page):

| Area | Test files |
| --- | --- |
| Portfolio maths | `src/lib/portfolio/portfolioMetrics.test.ts`, `rebalance.test.ts`, `scenarios.test.ts`, `compare.test.ts`, `peak.test.ts`, `yearRange.test.ts`, `newsView.test.ts`, `fundLeg.test.ts` |
| Dashboard series and chart | `src/lib/dashboard/portfolioSeries.test.ts`, `chartGeometry.test.ts` |
| Holdings routes | `src/app/api/holdings/[id]/route.test.ts`, `src/app/api/holdings/[id]/lots/route.test.ts` |
| Import | `src/lib/portfolio-import/extractStructured.test.ts`, `normalize.test.ts`, `match.test.ts`, `diff.test.ts`, `src/app/api/portfolio-import/confirm/confirm.route.test.ts` |
| Guardrails | `src/lib/alerts/guardrails.test.ts`, `src/lib/alerts/portfolioMetrics.test.ts`, `portfolioRules.test.ts` |
| Mitra proposal | `src/lib/mitra-chat/holdingProposal.test.ts`, `src/lib/ai/holdingProposalTool.test.ts`, `src/lib/ai/holdingProposal.sdk.test.ts` |
| Journal | `src/lib/tradeJournal/snapshot.test.ts`, `record.test.ts`, `view.test.ts`, `src/app/api/journal/route.test.ts` |
| Tax | `src/lib/tax/india.test.ts`, `lots.test.ts`, `ledger.test.ts`, `booked.test.ts`, `format.test.ts`, `src/app/api/tax/route.test.ts` |
| Cash, bullion | `src/lib/cash/summary.test.ts`, `src/app/api/cash/route.test.ts`, `src/lib/bullion/value.test.ts`, `schema.test.ts`, `src/app/api/bullion/route.test.ts` |
| What-if routes | `src/app/api/what-if/simulate/route.test.ts`, `src/app/api/what-if/scenarios/route.test.ts` |
| Conviction board | `src/lib/conviction/board.test.ts`, `store.test.ts`, `targetAlert.test.ts`, `ipoEntry.test.ts`, `addToBoard.test.ts`, `src/app/api/conviction/route.test.ts` |

Gaps found by file name (not by running coverage):

- `src/lib/holdings.ts` (store) and `holdingCommands.ts` (side effects) are tested in `holdings.test.ts` and `holdingCommands.test.ts`.
- `POST /api/holdings` is tested in `holdings.route.test.ts`; `GET` is not. PATCH and DELETE are in `holdings/[id]/route.test.ts`.
- No test file for `POST /api/portfolio-import/extract`, or for `extractUnstructured.ts` (the AI path).
- No test file for `src/lib/tax/lotStore.ts`, `dates.ts` or `bookedStore.ts`; `lib/cash/store.ts` and `tradeJournal/store.ts` are tested for their indexes only.
- `POST /api/portfolio-import/extract` is tested in `extract.route.test.ts`, the AI path (with the model mocked) in `extractUnstructured.test.ts`, the content checks in `fileChecks.test.ts`.
- `POST /api/portfolio-import/extract` is tested in `extract.route.test.ts`, the AI path (with the model mocked) in `extractUnstructured.test.ts`, the content checks in `fileChecks.test.ts`, the XLSX reading limits in `xlsxLimits.test.ts`.
- No test file for `src/lib/tradeJournal/store.ts`, `src/lib/tax/lotStore.ts`, `dates.ts` or `bookedStore.ts`.
- No component test for the Portfolio page was found in `src/`.
- End to end: `e2e/portfolio.spec.ts` covers a cash entry, a journal snapshot on add, a what-if on a mutual fund and the tax page load. Nothing covers the import or lot editing.

## 14. Related ADRs and archive

| Record | Relevance | Conflict with the code |
| --- | --- | --- |
| Record | Relevance | Compared with the code |
| --- | --- | --- |
| [0012](../decisions/0012-portfolio-holdings-and-real-data-wiring.md) | Holdings collection, `GET` and `POST` `/api/holdings`, `PATCH` and `DELETE` by id, history from current quantities | Matches `holdings.ts`, the routes and `portfolioSeries.ts`. Only the holdings section was read |
| [0022](../decisions/0022-mitra-navigation-and-file-import.md) | File import as extract then confirm, with no server state | Matches the extract and confirm split. The ADR does not say whether an import update replaces or adds, or whether skipped rows are shown. The code replaces, and returns skipped rows for the review card (#1082). Its "no holdings-write tool" line is extended by 0080 |
| [0043](../decisions/0043-portfolio-page-layout.md) | Hero figures, donut, risk thresholds, filters | Thresholds (50 and 35, 40 and 30) and filters match. Conflict: the ADR puts the hero maths in `portfolioMetrics.ts`, but `computeHero` is in `src/lib/dashboard/heroMetrics.ts` |
| [0055](../decisions/0055-holdings-watchlist-derived.md) | Holdings list on Markets is derived, never stored | Consistent: the `holdings` collection stores no watchlist copy. The Markets list itself was not read |
| [0064](../decisions/0064-advisor-holdings-first-page.md) | Advisor reads live holdings through `getEnrichedHoldings` | Matches `enrichedHoldings.ts` |
| [0080](../decisions/0080-mitra-proposes-holding-changes.md) | Mitra proposes, the card confirms, same routes | Matches `holdingProposal.ts`, `holdingProposalTool.ts` and `HoldingProposalCard.tsx`. The bulk confirm route shares the same side effects through `holdingCommands.ts` |
| [0085](../decisions/0085-portfolio-guardrail-rules.md) | User's own thresholds, plain numbers | Peak since purchase needs no stored high-water mark, which matches `peak.ts`. The portfolio rules alert lives on the Alerts page, not here. The portfolio page uses only the risk profile's single-stock limit |
| [0087](../decisions/0087-physical-bullion-holdings.md) | Separate `bullionEntries`, 30 per user, estimate, gain only with a buy price, stocks-only headline | Matches `bullion/*` and the page at `/portfolio/metals` |
| [0095](../decisions/0095-funds-on-the-conviction-board.md) | Fund kind, name looked up on save, NAV alert with no symbol | Matches `conviction/schema.ts` and the route. The NAV alert was not read |
| [0098](../decisions/0098-ipos-on-the-conviction-board.md) | IPO kind, lower-case slug, 404 for a slug off the list, no price target or P/E | Matches `conviction/schema.ts` and `conviction/route.ts` |

Other records cited by code comments (ADR 0018 AI key use, 0024 quote source, 0030 default guardrails, 0058 analyst
spawn, 0075 risk profile, 0084 cash, 0086 commodity prices, 0093 P/E level) were not read in this page's review.
Decision sections of the ADRs above were read in part, not in full.

Archive: `docs/archive/` was not searched for portfolio material, so no archived build detail is linked.

## 15. Review log

Reviewed on 2026-12-24 under issue #676 by five read-only agents (code, security, design, senior developer,
performance). Every finding was checked against the code before a decision. **Fix now** = fixed in this PR;
**Issue** = filed for later; **Reject** = not a defect.

| # | Finding | Source | Severity | Decision | Where |
| --- | --- | --- | --- | --- | --- |
| 1 | Headline total return counts an unpriced holding's whole cost as a loss (Portfolio and Dashboard heroes disagree with Mitra) | code, senior dev | High | Fix now | `investedPriced` + `unpricedCount`, `computeHero` |
| 2 | Import confirm trusts the client's holding id and action: wrong stock overwritten, duplicates on retry | code, security, senior dev | High | Fix now | confirm route resolves by symbol |
| 3 | Two import rows for one stock (name and ticker) create duplicates | code, senior dev | High | Fix now (server collapses by symbol); preview merge in #678 | confirm route |
| 4 | Import skips RAG resync and analyst spawn; errors swallowed; wrong envelope; success when all failed | code, senior dev | Medium | Fix now | confirm route |
| 5 | Symbol not validated; quantity and price unbounded (1e300 overflows sums); no holdings cap | security, code | Medium | Fix now | `holdingsSchema.ts`, both holdings routes (409 over 500) |
| 6 | Confirm route used the AI rate tier though it makes no AI call | security | Low | Fix now | default tier |
| 7 | Edit and remove ignore failures and close silently; inline inputs unlabelled and unvalidated | design | High | Fix now | `HoldingRow.tsx` |
| 8 | Import success screen ignores `failedSymbols` | design | High | Fix now | `ImportPreviewCard.tsx` |
| 9 | No unique `(userId, symbol)` index; concurrent adds can duplicate | code, security, senior dev | High | Issue | #677 (needs dedupe migration the maintainer runs) |
| 10 | Fuzzy match auto-accepts at 0.55; extraction size and type limits; untrusted-text fence; array cap; envelope on extract; `parseAmount` comment | code, security, senior dev | High / Medium | Issue | #678 |
| 11 | Fire-and-forget side effects can be lost on serverless; purchase date and lots left behind; one commands module; P&L computed in about 15 places; `holdings.ts` untested | senior dev, code | Medium | Issue | #679 |
| 12 | Sequential page stages; per-symbol quotes; per-holding company and price calls; no indexes; chart re-renders; no lazy loading | performance | High / Medium | Issue | #680 (estimates, not measured) |
| 13 | Preview not editable and no Import entry; no as-of chip or unpriced note; error boundary; labels; confirmations; chart text summary; row semantics; tokens; touch targets; minus sign; CSV quoting | design | High / Medium | Issue | #681 |
| 14 | Partial total in `portfolioTotals` is deliberate and tested (value over priced holdings) | code | n/a | Reject as a defect: kept, and the return now uses the matching cost | `portfolioMetrics.test.ts` |
| 15 | Tax lot estimate has no surcharge or cess; no FY or leap-day boundary tests | senior dev | Low | Issue (folded into #679 notes) | `tax/india.ts` |

**Verified after the fixes:** `npm run lint`, `npm run typecheck` and `npm test` (also with `MONGODB_URI` unset); not
run locally: `npm run build` (CI). **Not verified:** the live page, and whether Vercel drops the background writes
(#679).

### Later fixes (from the PR log, checked in code on 2026-12-25)

- **#771 (part of #677, #678):** `POST /api/holdings` refuses an already-held symbol with 409. Import merges rows for one stock in the preview and on confirm. Automatic matching needs an exact ticker, or a score of 0.9 or more with a clear lead. A hand-picked row shows Update with current figures. Finding 3 (duplicate rows) is now fixed in the preview as well as on confirm. Finding 10 (fuzzy match at 0.55) is fixed for the automatic match. Extraction limits and the untrusted-text fence stay in #678.
- **#681 (design & a11y pass, 2026-12-27):** added an unpriced-holdings note and typographic minus sign (`−`) on `PortfolioHero`, added a screen-reader summary on `CompareChart`, locked body scrolling while `HoldingDrawer` is open, replaced all raw hex colors (`#fff`, `#faf8f2`, `#f4f1e8`, `#9fe0cb` fallback) with design tokens, and raised all 19 sub-`12px` font sizes across Portfolio CSS modules to `12px`. (Note: `RowActions` arrow-key menu/touch target and `ConfirmDialog` for cash and scenario deletes were already landed.)
- **#679:** holding side effects moved to `lib/holdingCommands.ts` and run in `after()`; delete removes the purchase date; a stale-lots note after edits; `getHolding`; store tests. The repeated value and P&L arithmetic (finding 11) is unchanged.
- **#679 (rest):** value, cost and P&L moved to `lib/portfolio/valuation.ts`; the onboarding holdings list shows the stale-lots note. Unit tests only; the wizard was not checked in a browser.
- **#678:** file content and size checks, the untrusted fence and truncation warning, temperature 0, and the standard envelope on extract (finding 10). Unit tests only: no real AI call, and the card was not checked in a browser.
- **Still open:** the unique `(userId, symbol)` index and the dedupe migration (#677, finding 9). Maintainer runs the migration.
- **#677:** the script, the index it creates and the 409 for a race are written ([runbook](../runbooks/677-duplicate-holdings.md)). Not yet run on production.
- **#907:** a search outage no longer reads as `unmatched`: the row is `unavailable` and says so. Fragments longer than the service's 64-character limit are cut, so a long company name is not taken for an outage. Verified by unit tests only; the card was not checked in a browser.
- **#1073 (2026-12-31):** daily price history refresh for held stocks (section 12). Unit tests only; not run against a data service or in production, and not reviewed.
- **#1096:** XLSX is read in a separate process with time and memory limits; shared zip entries are refused. Verified by tests, a production build and running the reader from only the files the build traced for the route. Not checked on Vercel: after a deploy, import a real XLSX once.
