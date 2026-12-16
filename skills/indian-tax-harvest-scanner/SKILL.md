---
name: indian-tax-harvest-scanner
description: Scans portfolio holdings for STCG (20%) vs LTCG (12.5%) classification, days to long-term status, and unrealized loss-harvesting candidates under Indian tax rules. Trigger on /tax-harvest or capital gains tax queries.
slashCommand: /tax-harvest
category: Portfolio
isBuiltIn: true
version: 1
---

# Indian Tax & Loss-Harvest Scanner

## Step 1: Fetch Stored Tax View
1. Call `get_tax_view` to retrieve the user's purchase dates, holding periods (STCG <= 12 months at 20% vs LTCG > 12 months at 12.5% with ₹1.25L annual exemption context), days remaining to LTCG, and unrealized gains/losses.
2. Check if any holdings are missing purchase dates and note them explicitly.

## Step 2: Classify Opportunities & Timing
1. Group holdings into: **LTCG-eligible**, **Near-LTCG** (within 60 days of crossing 12 months), **STCG**, and **Unrealized Loss Candidates** that could offset realized gains.
2. Show the arithmetic clearly using actual figures returned by `get_tax_view`.

## Step 3: Output Structure
- Render a **Tax Classification Table** (Symbol, Holding Period, Tax Bucket, Days to LTCG, Unrealised Gain/Loss ₹).
- Include a clear note that this is informational arithmetic only—not tax or investment advice—and the user should verify lot-level FIFO records with their broker/CA before transacting.
