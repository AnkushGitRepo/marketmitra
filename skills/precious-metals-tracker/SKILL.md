---
name: precious-metals-tracker
description: Pulls live estimated Indian 24K/22K Gold, Silver, and Platinum prices, Gold/Silver ratio, and NSE Gold/Silver ETF comparison. Trigger on /bullion or precious metals questions.
slashCommand: /bullion
category: Markets
isBuiltIn: true
version: 1
---

# Precious Metals & Bullion ETF Tracker

## Step 1: Fetch Live Metals & ETF Data
1. Call `get_precious_metals` to retrieve current estimated Indian prices for 24K Gold (per 10g), 22K Gold (per 10g), Silver (per kg), Platinum (per g), the Gold/Silver ratio, and NSE Gold/Silver ETFs.
2. If the user asks about their logged physical bullion holdings, call `call_platform_api` on `/api/bullion`.

## Step 2: Compute Requested Conversions
1. If the user specifies a weight (e.g., 25g 22K gold or 2 kg silver), show the step-by-step rupee arithmetic clearly, noting whether 3% GST is excluded or included.

## Step 3: Output Structure
- Present a compact **Bullion Rates & Ratio** summary and **NSE ETF Comparison** table.
- Always state plainly that rates are international spot prices converted to INR with India's 15% import duty (not official IBJA or MCX quotes) and give no buy/sell advice.
