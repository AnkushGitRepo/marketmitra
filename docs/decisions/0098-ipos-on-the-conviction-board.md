# 0098 — IPOs on the conviction board

Date: 2026-12-13 · Status: accepted · Issue #421 (from #411)

## Context

ADR 0095 put funds on the board and left IPOs for later: "a note and an opens alert, with no price target". An IPO has no price
to watch until it lists, so the board's target price and P/E level do not apply, and an "opens" alert is useless once an IPO
is already open.

## Decision

- An entry has a third `kind`, `ipo`. `symbol` holds the IPO's slug from the data service (`GET /ipos` on fundamentals-api; corrected 2026-12-31, #696: there is no `/api/ipos` route), not an NSE symbol.
- The slug is stored **lower case** and may be up to 160 characters (a stock symbol or scheme code stays upper case, 30
  characters). The IPO alert matches the slug exactly, so upper-casing it, as the board does for symbols, would have made the
  alert never fire without any error. The schema validates and normalises per kind.
- The name and the alert come from the data service, never from the request, as for funds. `PUT` answers `404` for a slug that
  is not on the IPO list, unless the entry is already on the board (so its tag and note stay editable after the IPO drops off the list).
- The entry keeps **one** ordinary `ipo` alert, for the next date still ahead when it is added: `opens` for an upcoming IPO,
  `last_day` for an open one, `allotment_listing` for a closed one, and none once listed. The alert is made once and a later
  save never re-arms it, so one that fired stays fired. If the IPO could not be looked up on a later save the alert is left alone.
- No `targetPrice` or `maxPe` (rejected with 422). The IPO has no price row on the board; it shows its status and the date that matters.
- Entries are keyed `ipo:<slug>` on the client, apart from a stock or a fund of the same text. Markets quotes only stocks, with a
  positive check, so a scheme code or a slug is never looked up as a symbol.

## Consequences

An IPO added while upcoming keeps its `opens` alert and is not moved on to `last_day` automatically; the user can remove and add
it again, or set the other triggers from the IPO page. Listed IPOs get no alert. Mitra's alert tools do not create or edit this type.
