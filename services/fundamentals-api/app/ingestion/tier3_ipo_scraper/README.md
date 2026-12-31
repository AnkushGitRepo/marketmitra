# Tier 3 — IPO calendar + subscription + GMP

Isolated, swappable scrapers for IPO data. The calendar, rating and subscription come from InvestorGain's "Live IPO GMP" report
(`investorgain.com/report/ipo-gmp-live/331/`), which **no longer has a GMP column**. **Grey-market premium (GMP)**, which has no
official or free-API source, comes from `ipomarket.in/gmp` (`gmp.py`, #599,
[ADR 0109](../../../../../docs/decisions/0109-ipo-gmp-from-ipomarket.md)). Its terms also forbid scraping: the same accepted risk as
below. Rows are joined on company name and upper price; a miss or a failed fetch leaves the stored GMP alone.

**Category-wise subscription (#285, [ADR 0074](../../../../../docs/decisions/0074-ipo-category-subscription-and-odds.md)):** each dashboard row
links to `/ipo/<slug>/<id>/` (`/gmp/` before #1111); the same slug and id under `/subscription/` is the subscription page, whose `bid-table` has one row per bidding
day (QIB, NII, small NII, big NII, retail, total). `subscription.py` turns that link into the page URL (only an `investorgain.com/ipo/...` or `/gmp/...`
link is accepted) and parses the latest row; `scripts/refresh_ipos.py` fetches those pages after the dashboard with a plain GET, paced and capped
(the table is in the page's server payload, read when the DOM has none, #296), and a page that fails is skipped. Fixture: `tests/fixtures/investorgain_subscription_sme.html`. Same source, same ToS position as below.

See [ADR 0017](../../../../../docs/decisions/0017-ipo-tracker-gmp-scope.md)
for scope and the ToS position.

## ToS position (accepted known risk)

Reviewed 2026-09-06. InvestorGain / Chittorgarh and similar aggregators are
small commercial sites whose data *is* their product; none licenses
redistribution, and their terms prohibit content reuse without written
permission. **This is not a sanctioned integration.** It is accepted on the
same terms as the Screener.in scraper (ADR 0011):

- Kept in this one module. Swapping the source or dropping GMP is a
  contained edit — nothing else in the IPO tracker imports the aggregator.
- GMP is surfaced **only** with the caveat "unofficial estimate from
  grey-market dealers, compiled by a third-party tracker — not from any
  exchange, not a prediction", and degrades to "GMP unavailable" the moment
  a scrape fails. Alerts on GMP **skip** rather than fire on missing data.
- Polite pacing, an honest `User-Agent` (`client_name.py`, ADR 0126), a wide cache TTL
  (`ipo_cache_ttl_minutes`).

## Fetching

The report used to be a client-rendered SPA. As of #599 its server response carries the rows, so the service's lazy refresh
(`fetch_ipo_list`, on `GET /ipos` once `ipo_cache_ttl_minutes` has passed) reads it with a plain GET and merges GMP.

`scripts/refresh_ipos.py` (run from `.github/workflows/refresh-ipos.yml`) still renders the page with Playwright Chromium, parses it
with `_parse_ipo_rows`, adds GMP and category subscription, and `POST`s to `/ipos/ingest` (guarded by `ipo_ingest_token`). Dates
cross that JSON boundary as ISO strings; `ipo_service._coerce` turns them back.

## Parsing

`_parse_ipo_rows(html, ref)` is pure and tested against a maintainer-saved
page (`tests/fixtures/investorgain_ipo_gmp.html`) — see
`tests/test_ipos.py`. It reads the `<td data-label="...">` report table:
Name (→ slug + category + status),
Rating, Sub, Price, IPO Size, Lot, Open / Close / BoA Dt / Listing,
Anchor. `status` is derived from the dates vs `ref` (IST
today), cross-checked with the row's badges.
