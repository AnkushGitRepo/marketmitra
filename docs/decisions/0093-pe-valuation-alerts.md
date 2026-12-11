# 0093 — P/E valuation alerts

Date: 2026-12-11 · Status: accepted · Issue #421 (from #411)

## Context

The conviction board could only wait for a price. #411 also asked for a valuation trigger ("P/E at or below N"), which
needs an alert type of its own.

## Decision

- A new alert type, `valuation_pe`, with one parameter, `maxPe`. It goes through the existing alert pipeline.
- The P/E is the `Stock P/E` company ratio, the same figure the stock page shows. Live quotes carry no P/E.
- A missing, zero or negative P/E is skipped. A loss-making company must never read as cheap.
- The evaluation reads the ratios once per distinct symbol per cycle, from the cached fetch the pages already use.
- A conviction entry may hold `maxPe`, kept as a second alert beside its price alert. As with the price (#512), the
  alert is re-armed only when the level changes.
- Mitra's alert tools do not create or edit this type.

## Consequences

The figure rests on the last reported earnings and is only as fresh as the scraped ratios, so a notification can lag a
results announcement. The message says which earnings it is based on.
