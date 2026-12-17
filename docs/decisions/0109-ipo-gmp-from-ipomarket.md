# 0109: IPO GMP comes from ipomarket.in

- **Status:** accepted (2026-12-17, #599)
- **Changes:** the GMP source in [ADR 0017](./0017-ipo-tracker-gmp-scope.md)

## Context

InvestorGain's "Live IPO GMP" report no longer has a GMP column, so every refresh stored `gmp = null`. The maintainer pointed to
`ipomarket.in/gmp`, a server-rendered page with GMP for open and upcoming mainboard and SME issues.

## Decision

- InvestorGain stays the source of the calendar, rating, overall and category subscription. ipomarket supplies GMP only.
- The two are joined before the upsert, on a normalised company name **and** the upper price of the band. A miss shows no GMP; it
  never attaches another company's figure.
- An unmatched row carries no GMP keys, so a failed fetch or a delisted entry leaves the stored value and its time in place.
- ipomarket publishes no day range, so `gmp_low`/`gmp_high` are cleared on matched rows.

## Consequences

- InvestorGain's report now renders on the server, so the service's read-path refresh delivers GMP even while the scheduled
  `refresh-ipos` job fails.
- A closed issue that ipomarket has dropped keeps the last figure read while it was listed there. Issues that closed during the
  outage have none.
- ipomarket's terms forbid scraping without written permission. Accepted on the same terms as InvestorGain: isolated in
  `tier3_ipo_scraper/gmp.py`, labelled unofficial, and removable without touching the rest of the tracker.
