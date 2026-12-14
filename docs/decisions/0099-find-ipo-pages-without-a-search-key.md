# 0099 — Find openable IPO pages without a search key

Status: accepted (2026-12-14, issue #544; amends [0082](./0082-mitra-chat-web-search.md)).

## Context

A live `/ipo Atomberg Technologies` run in Mitra chat (#540, #542) left the objects, restated financials, moats and RHP risks blank. The keyless `web_search`
(ADR 0081, 0082) takes DuckDuckGo's HTML results first and falls back to Google News RSS. DuckDuckGo's endpoint now answers our server with an anti-bot
challenge (HTTP 202), so the only results are `news.google.com` links, which `fetch_page` cannot open. The model therefore had no openable page and never called
`fetch_page` (10 searches, 0 page reads, four runs). `fetch_page` itself worked when given a broker address (Groww, Multibagg).

Bypassing the challenge (a stealth browser such as Camoufox) is out: AGENTS.md forbids getting past bot checks. A paid or keyed search API is out: no paid tier,
and the maintainer does not want a new search key. Crawl4AI and Firecrawl read pages; they do not find them (Firecrawl's self-hosted search needs SearXNG,
which is blocked from datacenter addresses too). Reading was not the bottleneck.

## Decision

- **`find_ipo_pages` (Mitra chat tool).** Given a public company name, it builds candidate addresses in code (`lib/ai/research/ipoPages.ts`) on a short fixed list of
  broker hosts, opens each (honest user agent, same SSRF-safe client, https only), keeps only pages that open and mention the company, adds exactly those to
  this reply's `fetch_page` allow-list and returns address and title. The model never composes an address. The name must be a plain company name
  (letters, digits, spaces and `.&'()-`, at most 60 characters) or the tool refuses it before any request.
- **ADR 0082's allow-list is kept, not loosened.** `fetch_page` still opens only an address from a search in this reply, one the user typed, or one this tool
  verified. Data cannot leave in an address: the only text that reaches a broker host is a slug of a plain company name, the same residual risk as a search
  query, which the prompt already binds to public names.
- **Two lookups per reply**, separate from the page budget, since each lookup checks about seven pages.
- **`fetch_page` upgrades an https -> http redirect on the same host back to https** (Zerodha does this). Plain http is never opened; a redirect to a different
  host is unchanged.
- **`web_search` reports `openable`** and, when no result can be opened, says so and tells the model not to repeat the search. The prompt and the `/ipo` skill
  send it to `find_ipo_pages`, or to asking the user to paste a broker or RHP link (which the allow-list already permits).
- **Hosts:** Groww, Angel One, HDFC Sky, Kotak Neo, 5paisa, INDmoney, Bajaj Broking. Not Chittorgarh or InvestorGain: they are the Tier 3 scraper sources whose terms
  restrict reuse (docs/data-sources.md). Zerodha and Multibagg addresses carry opaque ids, so they cannot be built; they open when a search or the user supplies them.

## Consequences

- No new key, service or dependency, identical in hosted and self-hosted mode.
- Works only for IPOs the listed brokers have a page for, with the slug pattern they use today. A site that changes its address shape drops out silently; the
  tool then reports that no page opened and asks for a link. The pattern list is one array to edit.
- The pages are broker summaries of the RHP, not the RHP. The skill already says which page each figure came from.
- Not done, on purpose: stealth browsers, SearXNG as a core dependency (an optional recipe for self-hosters on home networks is still open), a keyed search API.
