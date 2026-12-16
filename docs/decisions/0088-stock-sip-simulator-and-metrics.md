# 0088 — Stock SIP simulator and precomputed equity SIP metrics

Status: accepted (2026-12-07, issues #461, #462, #463).

## Context

Mutual funds (`/funds/[code]`) already include a fractional-unit SIP simulator (`src/lib/funds/sip.ts`). NSE/BSE equities behave fundamentally differently:

1. **Whole shares only:** Indian brokers do not allot fractional NSE equity shares. Each installment buys `Math.floor(cashWallet / price)` whole shares, carrying uninvested rupees forward until enough cash accumulates.
2. **Corporate actions vs. dividends:** Historical prices must adjust for stock splits and bonuses (so a 1:5 split is not counted as an -80% crash). However, `yfinance`'s `auto_adjust=True` also deflates past closes for historical cash dividends, artificially lowering historical share prices and distorting whole-share affordability.
3. **Axis separation and XIRR:** Comparing an equity share price (`₹500–₹2,500`) against a multi-year SIP corpus (`₹5,000–₹8,50,000`) on one Y-axis flattens the share price; XIRR over installment cashflows (not simple CAGR) is the accurate return metric.
4. **Screener/dashboard scale:** Computing 10-year XIRR, corpus drawdowns, and rolling consistency on the fly across ~2,570 NSE companies on every page load would stall API routes and exhaust Vercel CPU/timeout budgets (ADR 0060).
5. **SEBI non-advisory framing:** Historical return tables and simulators must present factual lookbacks alongside drawdown and risk context without buy/sell wording or advisory labels.

## Decisions

1. **Whole-share + cash-rollover ledger (`src/lib/stock/sip.ts`):**
   - Models an actual Indian cash wallet across installments (`Monthly` or `Weekly`, optional annual step-up `0%` / `10%` / `15%`, tenures `1Y` / `3Y` / `5Y` / `10Y`).
   - Reports equity value (`shares * lastClose`), residual `uninvestedCash`, total `corpusValue`, exact XIRR %, `alphaPct` against a Nifty 50 (`^NSEI`) SIP on the exact same installment schedule, `maxDrawdownPct` of the SIP corpus, and `avgBuyPrice`.
2. **Split/bonus-adjusted closing prices without dividend deflation:**
   - The `/stock/[ticker]` simulator reads `close` from `yahoo-finance2` `chart()` via `GET /api/stock/{ticker}/sip-history` (10Y daily closes + `^NSEI`, TTL-cached), and batch precomputation uses `yfinance.download(..., auto_adjust=False)` `Close` (split-adjusted, excluding dividends).
   - Every surface explicitly captions that calculations exclude dividends, brokerage, STT, and taxes.
3. **Native inline SVG dual-layer chart on `/stock/[ticker]` (`StockChartPanel` + `StockSipSimulator`):**
   - Placed behind a `[ Price chart | SIP simulator ]` toggle at the top of the existing chart container (matching `FundChartPanel` on `/funds/[code]`), keeping `ProChart` untouched and using CSS Modules + `tokens.css` (ADR 0003).
   - Plots `Corpus value (₹)` (emerald area), stepped `Cumulative invested (₹)`, optional dashed `Nifty 50 SIP (₹)` on the left ₹ axis, and optional `Adjusted share price (₹)` on an independent right Y-axis.
4. **Precomputed `stock_sip_metrics` in `services/fundamentals-api` (Postgres + GitHub Actions, `#462` / `#463`):**
   - Stored in `services/fundamentals-api` Postgres (consistent with `screener_metrics` and `mf_metrics`, ADR 0011/0025/0067) rather than MongoDB, using a `₹5,000/month` whole-share baseline, `avg_daily_volume`, `max_sip_drawdown_5y`, `nifty50_sip_alpha_5y`, `rolling_3y_consistency_pct`, and `min_single_share_sip`.
   - Computed out of band by a daily weekday post-close GitHub Actions workflow (`refresh-stock-sips.yml`) posting summary rows to `POST /screener/sip/ingest`, avoiding Vercel CPU limits and storing only ~2,600 summary rows in Neon.
   - Screener (`GET /api/screener/sip` / `/screener?tab=sip`) and Dashboard (`Historical Stock SIP Returns`) default to `market_cap >= ₹1,000 Cr` and `avg_daily_volume > 50,000` to suppress illiquid micro-cap noise.

## Consequences

- Simulators are backward-looking corporate-action-adjusted cashflow tools with zero advisory claims.
- Stock SIP history up to 10Y works without expanding Neon `price_history` beyond 5Y (`_PRICE_INGEST_PERIOD = "5y"` stays lean).
- `stock_sip_metrics` adds ~2,600 small rows to Neon and requires running the Alembic migration before deploying the updated `fundamentals-api` service.
