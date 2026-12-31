# 0126: No NSE website fetches, and an honest client name

Date: 2026-12-31
Status: accepted, built. Amends [0011](./0011-three-tier-fundamentals-data-sourcing.md) and
[0024](./0024-live-quote-yahoo-finance2-and-stock-aggregate-endpoint.md).

## Context

NSE's website refuses the data service: quotes answer HTTP 403 (#1058), shareholding and filing results answer 301 and
then 403 (#933, #939). Those requests also claimed to be a Chrome browser and did a cookie handshake, which the project's
rule against working around bot checks does not allow. Other fetches (Screener.in, InvestorGain, ipomarket.in, BSE, the
NSE company lists) sent a browser User-Agent too.

## Decision (maintainer, 2026-12-31)

- Remove the NSE website fetches: the quote (`nsepython`), shareholding (`/api/corporates-holdings`), filing results
  (`/api/corporates-financial-results`) and the uncalled corporate actions lookup. `nsepython` is no longer installed.
- Every request the service builds itself sends `MarketMitra/2 (+repository address)` (`app/ingestion/client_name.py`).
  It holds no personal data. A site that refuses it is not worked around.
- NSE's published company lists (`archives.nseindia.com`) stay, with their bundled copies as the fallback.
- No substitute source is added.

## Consequences

- Live quotes have one working source, Yahoo through the Next app. The service's `/quote` needs a BSE scrip code that
  nothing populates, so it returns no quotes; a symbol Yahoo cannot price is blank and its alerts wait, as they already
  did while NSE refused.
- Shareholding comes from Screener.in only, and statements from Screener.in unless a BSE filing is found (none today, for
  the same missing code). Rows stored with `tier1_nse_bse` are kept, so that value and its "NSE/BSE" label stay.
- With the honest name, Screener.in, the InvestorGain report and ipomarket.in each answered 200 to one request from a
  developer machine on 2026-12-31. The NSE company lists, BSE and the production server's address were not tried.
- `yfinance` and `bsedata` set their own browser identity inside the library. Not changed here (#1079).
