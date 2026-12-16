# 0107. End-to-end tests with Playwright

- Status: accepted (2026-12-16)
- Issue: #421

## Context

The execution and review layer (#411 to #414) asks for end-to-end flows. Unit tests mock storage, so nothing checked a page, its API and the database together.

## Decision

- Use Playwright (Chromium only). Specs live in `e2e/`; `npm run e2e` builds the app and runs it on port 3100 in self-host mode.
- The database is a local MongoDB, dropped before each run. A non-local address is refused, and every variable in `.env.local.example` is set to empty so real keys and the shared database are not used.
- Specs do not depend on live market data, AI or email.
- CI runs them in their own `e2e` job. It is not a required check until it has proved stable.

## Consequences

A developer needs a local `mongod` (or `E2E_MONGODB_URI` pointing at one) and `npm run e2e:install` once. Hosted (Clerk) flows are not covered.
