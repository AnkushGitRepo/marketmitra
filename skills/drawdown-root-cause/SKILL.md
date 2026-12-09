---
name: drawdown-root-cause
description: Investigates why an NSE stock fell sharply (>15%) using exchange filings, recent news, earnings trends, and FII/DII/promoter shareholding shifts. Trigger on /drawdown or "why did X fall" questions.
slashCommand: /drawdown
category: Research
isBuiltIn: true
version: 1
---

# Drawdown Root-Cause Investigator

## Step 1: Resolve Ticker & Measure the Fall
1. Use `search_symbols` to find the exact NSE symbol.
2. Call `get_quote`, `get_price_history`, and `get_company_fundamentals` to quantify the drawdown from 52-week high / recent peak and check valuation & debt metrics.

## Step 2: Gather Catalysts & Filings
1. Call `search_context` (filings, notes, indexed news) and `get_news` for the stock.
2. Use `web_search` (and `fetch_page` where needed) for recent earnings surprises, regulatory notices, promoter pledge/stake changes, or FII/DII flow shifts.

## Step 3: Output Structure
- Summarize the **Drawdown Magnitude & Timeline** with exact dates and prices.
- Categorize observed drivers into **Company-Specific Catalysts**, **Sector/Macro Headwinds**, and **Ownership/Valuation De-rating** with cited sources.
- List open diligence questions without calling the stock "oversold" or recommending entry/exit.
