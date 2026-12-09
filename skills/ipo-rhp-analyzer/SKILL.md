---
name: ipo-rhp-analyzer
description: Evaluates Indian IPOs using Fresh Issue vs OFS split, QIB/NII/Retail subscription multiples, GMP context, RHP financials, and peer P/E multiples. Trigger on /ipo or upcoming IPO diligence questions.
slashCommand: /ipo
category: Research
isBuiltIn: true
version: 1
---

# IPO & RHP Deep-Dive Workflow

## Step 1: Gather Live IPO & Peer Data
1. Call `list_ipos` to inspect the IPO's issue size, price band, open/close dates, and subscription breakdown (QIB, NII, Retail).
2. If the user asks about recent grey market premium (GMP), anchor lock-in, or RHP objects, use `web_search` (and `fetch_page` on trusted results) to gather dated facts with citations.
3. Call `run_screener` or `get_company_fundamentals` on 2–3 listed sector peers to benchmark P/E, P/B, and ROE/ROCE.

## Step 2: Analyze Issue Structure
1. Break down **Fresh Issue vs. Offer for Sale (OFS)** to clarify how much capital enters the business versus exiting shareholders.
2. Compare upper price-band valuation multiples against listed sector peers.

## Step 3: Output Structure
- Present a compact **IPO Snapshot** table (Issue Size, Price Band, Fresh vs OFS %, QIB / NII / Retail Subscription, Implied Valuation).
- List **Key Strengths**, **RHP Risk Factors**, and **Diligence Questions** before allotment.
- Maintain strict neutrality: never issue "Apply", "Avoid", "Subscribe", or listing-gain targets.
