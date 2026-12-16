---
name: portfolio-entry-assistant
description: Guided workflow to log a stock or ETF purchase/update/removal in the user's portfolio via a confirmation card. Trigger on /add-holding or "log my purchase" requests.
slashCommand: /add-holding
category: Portfolio
isBuiltIn: true
version: 1
---

# Portfolio Entry Assistant

## Step 1: Resolve Symbol & Gather Missing Inputs
1. Call `search_symbols` to confirm the exact NSE symbol for the company the user named.
2. If the user mentioned an IPO allotment price without stating the exact issue price, call `list_ipos` to verify it.
3. If quantity (number of shares) or average buy price (₹) is missing, call `ask_user` once to collect the exact numbers rather than guessing.

## Step 2: Stage Confirmation Card
1. Call `propose_holding_change` with `action` (`add`, `update`, or `remove`), `symbol`, `quantity`, and `avgPrice`.
2. Never claim the holding is already saved—the confirmation card handles the write once the user clicks Confirm.
3. Write nothing else after calling `propose_holding_change`.
