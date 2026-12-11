# 0094 — Purchase lots for the tax view

Date: 2026-12-11 · Status: accepted · Issue #414

## Context

A holding is one quantity and one average price, so a stock bought in several tranches was taxed as one lot on one date.

## Decision

- Lots are optional detail in their own collection (`holdingLots`, one document per holding). The holding stays the
  source of truth; nothing is migrated.
- Lots are used only while their quantities add up to the holding and their average cost is within 1% of its average
  price. Otherwise the holding is one lot again, and the page says so.
- Shares are assumed sold first in, first out, so a loss behind a lot that is not losing is not offered for harvesting.
  The rule applies per demat account; the app does not record accounts, so it treats a holding as one account.
- Lots bought before 1 February 2018 are grandfathered: their cost depends on the 31 January 2018 price, which is not
  held, so they are shown and left out of the estimate.

The maintainer chose optional lots over inferring them from holding edits, and leaving old lots out over asking for the
2018 price.

## Basis

Secondary sources only: first in, first out for demat shares (s.45(2A), Income-tax Act 1961; the 2025 Act's section was
not found) and the 31 January 2018 rule (s.55(2)(ac)). For example
https://taxguru.in/income-tax/fifo-wins-cherry-picked-shares-mumbai-itat-calls-selective-share-identification-colourable-device-tax-avoidance.html

## Consequences

Someone holding one stock in two demat accounts may see a loss held back that could in fact be booked. Lots entered
before a later change to the holding stop being used until corrected.
