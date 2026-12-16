---
name: equity-sip-backtester
description: Runs a historical whole-share Stock SIP simulation on any NSE ticker with XIRR, max drawdown, and Nifty 50 SIP alpha comparison. Trigger on /stock-sip or stock SIP backtest requests.
slashCommand: /stock-sip
category: Simulation
isBuiltIn: true
version: 1
---

# Equity Stock SIP Backtester

## Step 1: Resolve Ticker & Parameters
1. Use `search_symbols` to resolve the company name to its exact NSE trading symbol.
2. If the user did not specify tenure (e.g. 3Y, 5Y, 10Y) or monthly amount, default to 5 years and ₹5,000/month (noting the assumptions clearly), or use `ask_user` if ambiguous.

## Step 2: Fetch Real Simulation Data
1. Call `call_platform_api` on `/api/stock/{ticker}/sip-history` (or `/api/screener/sip` for cross-universe ranking) to retrieve real split-adjusted prices and benchmark SIP data.
2. Call `get_quote` and `get_company_fundamentals` for current price and valuation context.

## Step 3: Output Structure
- Present a compact **SIP Simulation Summary** (Tenure, Total Invested, Current Value, SIP XIRR %, Nifty 50 SIP Alpha, Max Corpus Drawdown %).
- Explain how whole-share allocation and cash rollover behaved across drawdowns.
- State clearly that past SIP returns are historical simulations, not a forecast or recommendation.
