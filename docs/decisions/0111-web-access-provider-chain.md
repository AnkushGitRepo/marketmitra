# 0111: Web search and page reading go through a chain of free hosted services, with quota fallbacks

- **Status:** accepted (2026-12-20, #607)
- **Amends:** [0082](./0082-mitra-chat-web-search.md) (the keyless search and fetch it described is now the last step, not the only one)

## Context

Mitra's `web_search` and `fetch_page` (chat and the research agent) used keyless sources. Measured on 2026-12-20 from the maintainer's machine:

- DuckDuckGo's HTML endpoint now answers with a "select all squares containing a duck" challenge (HTTP 202, no results). Only Google News RSS still worked, so
  everything that is not a headline (broker pages, IPO pages, filings) was missing, and nothing said so.
- Our own fetch is refused by some sites (`ipocentral.in` gave 403 to Node's fetch) and cannot read pages that need JavaScript.

Hosted search and reading services exist with free plans, but each plan is small (Tavily and Firecrawl: 1,000 credits a month; Firecrawl also about 10 requests a minute),
so no single one can be relied on. Comparing the four on real queries and pages is in the PR for #607; in short TinyFish was best or near-best, Tavily fastest, Firecrawl best on
IPO pages but slowest, LangSearch weakest.

## Decision

- `web_search` and `fetch_page` go through a **provider chain** (`src/lib/ai/research/providers/`) built from the maintainer's server keys
  (`TINYFISH_API_KEY`, `TAVILY_API_KEY`, `FIRECRAWL_API_KEY`, `LANGSEARCH_API_KEY`), on **free plans with no card**, so running out means an error and never a bill.
  With no keys set nothing changes: self-host works as before on the keyless path.
- **Search:** providers in order (default TinyFish, Tavily, Firecrawl, LangSearch; `WEB_SEARCH_ORDER`), then the keyless path. **Reading:** our own plain fetch first;
  providers (default TinyFish, Tavily, Firecrawl; `WEB_PAGE_ORDER`) only when it was refused (401/403/406/429/451/5xx), found no text (JavaScript page, scanned PDF) or
  almost none (a block page); never for a 404. One provider at a time, never in parallel, so a call spends credits at one provider.
- **Running out is read from the provider's answer, not a local count** (Vercel instances do not share memory): 402/432/433 or a message about credits, a quota or a daily allowance means *exhausted* (rested 24 h, or its
  `Retry-After`, then one call probes again, because Tavily and Firecrawl reset on their own billing day; TinyFish and LangSearch reset daily at 00:00 UTC, so they rest until then); a plain 429 means *rate limited* (rested 60 s or its `Retry-After`; this is Firecrawl's
  free 10 requests a minute); 401/403 means our key was refused (rested 6 h); a timeout, 5xx or unreadable answer only moves that call on. A soft monthly counter rests Tavily and
  Firecrawl at 950 credits so we stop just before the hard limit; it only adds to the provider's signal.
- A good answer with **nothing useful** (no results, or a page under 500 characters) counts as a failure and moves on, because a 402-character page from a news site is not a read.
- **Fairness:** a user gets 30 provider-backed calls a day (`WEB_PROVIDER_USER_DAILY_CAP`, `0` turns it off); beyond that only the keyless path, and the model is told why. One user cannot drain the shared quota.
- **Never silent:** when providers are set up but none answered, the model gets a notice that the results are headlines only and must say so if the answer depends on more.
- **State:** rests and counters live in MongoDB on the hosted site (atomic `$inc`, TTL-expiring rows) and in memory elsewhere, because the local environment shares the production
  database and must not write counters into it. If the shared store itself fails, search and reading fall back to the keyless path instead of failing.
- **The bot-check rule stands** (AGENTS.md): BSE and NSE hosts are never sent to a provider, whose rendering or address rotation would be exactly the bypass the rule forbids; the user
  is asked to paste the filing. The maintainer can change that list (`providers/hosts.ts`).
- **Safety in front is unchanged:** the allow-list of addresses that may be opened (only addresses from a search in the same reply, or typed by the user; a provider's results are
  added the same way), the per-reply budget, and the fencing of all returned text as untrusted. Provider text is size-capped; keys are only ever request headers and are never logged;
  events record the provider and outcome only, never the query or an address.

- **Told, not silent:** a provider running out, hitting a rate limit, reaching its soft cap or refusing our key is written to the `/system` Logs feed on the hosted site (`source: web-access`; elsewhere to the server console, so a local run never writes to the shared database). The message names the provider and the outcome only, never a query, an address, a user or a key. Routine skips and empty answers stay quiet.

## Consequences

- Queries and the addresses to read are sent to third parties (TinyFish, Tavily, Firecrawl, LangSearch). The agent is already told to search public names only; this is stated in
  `docs/data-sources.md`. The research agent shares the same quota.
- The free quotas are shared by every hosted user, which is why there is a per-user cap and why the chain ends at the keyless path.
- The free terms are confirmed on each service's own pages (see `data-sources.md`): TinyFish Hobby (search and fetch free, daily allowance), Tavily Researcher (1,000 credits a month), Firecrawl Free (1,000 credits, no pay-as-you-go), LangSearch Free (daily token allowance). Tavily's pay-as-you-go and TinyFish's Builder wallet are opt-in plans that bill, so those accounts must stay on their free plans. The chain still keeps any one service from being a single point of failure.
- TinyFish's terms let it use inputs and outputs to improve its own models, so queries sent to it may be used that way.
- Adding the four keys to Vercel production is a maintainer action; until then the hosted site behaves as before.
