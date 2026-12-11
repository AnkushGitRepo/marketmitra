---
name: head-to-head-comparator
description: Builds a side-by-side financial, profitability (ROCE/ROE), leverage, growth, and valuation comparison table for 2 to 4 NSE stocks. Trigger on /compare or peer comparison prompts.
slashCommand: /compare
category: Research
isBuiltIn: true
version: 1
---

# Head-to-Head Stock Comparator

## Step 1: Resolve All Symbols
1. Call `search_symbols` for every company mentioned (2 to 4 NSE tickers).
2. Fetch `get_quote` and `get_company_fundamentals` for each resolved symbol, plus `search_context` or `get_news` for recent catalysts.

## Step 2: Normalize Metrics Side by Side
1. Compare Market Cap, Price, P/E, P/B, ROE %, ROCE %, Debt/Equity, 3Y Sales CAGR, 3Y Profit CAGR, and Dividend Yield on the exact same units.
2. Highlight category standouts factually without treating low P/E alone as "cheap" or negative net worth as "safe".

## Step 3: Output Structure
- Present a clean **Side-by-Side Comparison** Markdown table with one column per stock.
- Follow with **Where Each Company Leads**, **Key Trade-Offs & Risks**, and **Questions to Investigate Next**.
- Never declare one stock a "buy" or "winner to purchase".
