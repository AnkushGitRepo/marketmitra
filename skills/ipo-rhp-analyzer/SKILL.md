---
name: ipo-rhp-analyzer
description: Evaluates an Indian IPO from live data and the RHP. Verifies subscription math, SEBI quota split, objects of the issue, restated financials and peer valuation with a deterministic checker. Trigger on /ipo or upcoming IPO diligence questions.
slashCommand: /ipo
category: Research
isBuiltIn: true
version: 2
---

# IPO & RHP Deep-Dive Workflow

## Step 1: Retrieval batch (before any prose)
Issue ALL of these in ONE parallel round: `list_ipos`; `get_company_fundamentals` (or `run_screener`) on 2-3 listed sector peers; four `web_search` queries, `<Co>` = company name:
1. `"<Co> IPO" "price band" "lot size" subscription QIB NII retail GMP`
2. `"<Co> IPO" "objects of the issue" OR "objectives" "fresh issue" "offer for sale" promoter`
3. `"<Co> IPO" "Revenue from Operations" "PAT" OR "Profit After Tax" "borrowings" RHP`
4. `"<Co> IPO" "market cap" "contingent" OR "litigation" OR "concentration" OR "pledge" risks`

Then you MUST call `fetch_page` on at least 3 broker RHP summaries from those results (Zerodha, Groww, Anand Rathi, SMC, Transique, Multibagg, Chittorgarh) before writing. Searches only find URLs; the figures for sections 2, 3, 5 and 6 are on those pages, never in snippets. If the searches return only headlines that cannot be opened (`can_open` false), call `find_ipo_pages` with the company name, then `fetch_page` what it returns. If it finds nothing, say so plainly and ask the user to paste a broker or RHP link; never guess addresses. Do not spend more searches re-querying: if a figure is missing, read another page. A second round is allowed only to fill a named gap.

## Step 2: Verify with `validate_ipo_metrics` (never do this arithmetic yourself)
- **Subscription:** pass QIB, NII, Retail, the Total and the timestamp each was read. If `reportable_total` is null, do NOT print the Total; print the verified categories with their timestamp. Never mix Day 1 categories with a Day 2/3 total.
- **Valuation:** pass upper band, post-issue shares (crore), latest full-year revenue and PAT, borrowings, cash, net worth, contingent liabilities. Use its market cap, P/S, EV/Sales and contingent-to-net-worth % verbatim.
- **Quota split:** state the rule and the split from the RHP: Reg 6(1) (profitable, 50/15/35) or Reg 6(2) (75 QIB / 15 NII / 10 retail). Never write "likely".
- **Objects:** list each fresh-issue line item in ₹ Cr and % as the RHP states it. If ₹0 goes to capex, say so; do not infer objects.

## Step 3: Hard rules
- **Zero surrender:** never leave a whole section as "data unavailable". Fill every figure the pages give and mark only the single unverified cell `Not disclosed in retrieved snippets`.
- **Loss-making issuer:** P/E = `N/A (Loss-making)`. Flag exceptional items inside stub-period profit and show Core PAT ex-exceptionals. Compare Price/Sales (or EV/Sales) and Gross/Product Margin % to peers.
- **Dates and sources:** timestamp subscription and GMP; label GMP an unofficial tracker estimate; cite the source for each section.
- **Neutrality:** never write Apply, Avoid, Subscribe, Skip, or a listing-price target. Conclude on Valuation Comfort vs Execution Risk only.

## Step 4: Output, exactly these 7 sections
1. **IPO Snapshot:** price band incl. employee discount; lot size and minimum retail ₹; issue size with Fresh ₹/% vs OFS ₹/%; quota split (Reg 6(1) or 6(2)); post-issue market cap; same-timestamp subscription; GMP (timestamped, unofficial); key dates incl. 30-day and 90-day anchor lock-in expiry.
2. **Objects of the Issue & Capital Structure:** ₹ Cr and % per line item of the fresh issue; promoter holding pre and post; named OFS selling shareholders.
3. **Restated Financial Summary:** three full FYs plus the latest stub period: revenue, YoY %, gross/product margin %, EBITDA or Adj. EBITDA, reported PAT vs core PAT ex-exceptionals, operating cash flow, total borrowings, net worth.
4. **Peer Valuation Comparison:** Row 1 is ALWAYS the IPO issuer at the upper band (never blank). Rows 2-4 are listed peers. Columns: market cap, P/S or EV/Sales, P/E, P/B, gross margin %, ROE/ROCE.
5. **Quantified Strengths & Competitive Moats:** RHP market share, R&D spend %, distribution reach, unit economics.
6. **RHP Risk Factors & Governance Red Flags:** contingent tax/legal liabilities as % of net worth, covenant breaches, promoter pledges, auditor qualifications, revenue/channel/product concentration, each with its figure.
7. **Pre-Allotment Diligence Questions:** three sharp questions, each tied to a number above.

End with one line: public reference data, not investment advice.
