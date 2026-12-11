# 0095 — Mutual funds on the conviction board

Date: 2026-12-11 · Status: accepted · Issue #421 (from #411)

## Context

The conviction board held only stocks. #411 asked for funds too. A fund has no live price or P/E, only a daily NAV.

## Decision

- An entry has a `kind` (`stock` or `fund`). `symbol` holds the NSE symbol or the scheme code. Entries saved earlier have
  no kind and are stocks; nothing is migrated, and a stock is matched with or without it.
- A fund's name is looked up from the data service when saved, never taken from the request.
- A NAV target is a new alert type, `nav_threshold`, with the scheme code in its parameters and no symbol, so it is never
  quoted or linked as a stock. It reads the stored daily NAV once per scheme per cycle.
- IPOs follow separately: a note and an opens alert, with no price target.

## Consequences

Alerts are evaluated only during NSE trading hours, so a NAV published in the evening alerts on the next trading day;
the notification shows the NAV date. Mitra's alert tools do not create or edit this type.
