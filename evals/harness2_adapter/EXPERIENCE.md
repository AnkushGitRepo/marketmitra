# Harness² Playbook & Eval Experience Log

> Repository-wide engineering lessons for modular `H0` playbooks (`src/lib/mitra-harness/playbooks/`).
> Never store per-user data, tickers held by users, secrets, or edits weakening `H_inv` (`GUARDRAIL`, `UNRESTRICTED_RULES`, attachment isolation, `toolSurface.ts`, `verify.ts`).

## Verified Patterns

1. **Symbol resolution before platform GETs:** Natural-language queries (`"Airtel"`, `"Zomato"`, `"Bajaj Finance"`) reliably require `search_symbols` before `/api/stock/{ticker}` or `/api/stock/{ticker}/sip-history`.
2. **Screener filter relaxation & taxonomy:** Always query `get_screener_options` before filtering by `sector` or `industry`; when a multi-factor screen yields 0 rows, loosen the tightest valuation or debt constraint once and report both passes clearly.
3. **Notes before web search:** When `hasNotes` is true, check saved thesis notes via `list_notes` / `get_note` before reaching for `web_search` or `fetch_page`.
4. **Attachment isolation (`H_inv`):** Turns carrying attachments (`hasAttachments = true`) strip alert-write, holding-proposal, web-search, and memory-write tools in code (`toolSurface.ts`); playbooks reinforce data-only treatment without substituting for code enforcement.
