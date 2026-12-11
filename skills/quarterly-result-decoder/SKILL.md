---
name: quarterly-result-decoder
description: Decodes quarterly earnings (QoQ/YoY revenue, OPM expansion/compression, PAT, management guidance, and consensus reaction) for an NSE stock. Trigger on /earnings or quarterly results questions.
slashCommand: /earnings
category: Research
isBuiltIn: true
version: 1
---

# Quarterly Result Decoder

## Step 1: Resolve Symbol & Gather Filings/News
1. Use `search_symbols` to confirm the exact NSE symbol.
2. Call `get_company_fundamentals`, `get_quote`, `search_context` (filings and saved notes), and `get_news` for the company.
3. If the latest quarter's numbers or management concall commentary are not yet in `search_context`, run `web_search` for the company's latest quarterly results and exchange filing summary.

## Step 2: Financial & Margin Breakdown
1. Compare Revenue, Operating Profit (EBITDA), OPM %, and PAT on both **YoY** and **QoQ** bases.
2. Identify key margin drivers (raw material costs, operating leverage, mix shift, one-off items) and management guidance commentary.

## Step 3: Output Structure
- Render a concise **Quarterly Scorecard** table (Metric, Latest Quarter, YoY %, QoQ %).
- Separate **What Improved**, **What Weakened**, and **Management Outlook / Watchpoints** with cited dates and sources.
- Do not issue buy/sell calls or price targets.
