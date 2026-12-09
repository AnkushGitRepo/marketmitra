---
name: portfolio-forensic-audit
description: Audits current portfolio holdings for sector skew, top-2 gain/weight concentration, drawdown severity (>25% off peak), and missing guardrails. Trigger on /portfolio-health or portfolio audit questions.
slashCommand: /portfolio-health
category: Portfolio
isBuiltIn: true
version: 1
---

# Portfolio Forensic Audit

## Step 1: Gather Portfolio & Holdings Data
1. Review the portfolio context provided in this turn, and call `get_cash`, `list_alerts`, and `get_decision_journal` to inspect cash allocation, active guardrails, and thesis notes.
2. For top holdings or stocks down sharply from cost/peak, call `get_quote` and `get_company_fundamentals` for current valuation and ROCE/ROE figures.

## Step 2: Run Structural Checks
1. **Concentration:** Compute top-1 and top-2 position weights and check whether any single sector exceeds 35% of equity value.
2. **Drawdown & Laggards:** Flag holdings down >15% (moderate) and >25% (severe) from cost or post-entry peak, and check if active price/drawdown alerts exist.
3. **Quality & Leverage:** Highlight holdings with weak ROCE (<10%) or elevated Debt/Equity (>1.0 outside financials).

## Step 3: Output Structure
- Open with a compact **Portfolio Health Summary** table (Position, Weight %, Unrealised P&L %, Status).
- Present **Key Risks** (concentration, sector skew, unguarded drawdowns) and **Diligence Questions** to review.
- Maintain strict SEBI neutrality: never tell the user to buy, sell, hold, or trim any position.
