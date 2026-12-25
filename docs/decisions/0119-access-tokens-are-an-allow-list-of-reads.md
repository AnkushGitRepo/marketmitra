# 0119 — Personal access tokens reach only a listed set of read routes

**Status:** accepted and built (2026-12-25, issue #665). Amends [0053](./0053-personal-access-tokens.md).

## Context
ADR 0053 refused tokens on a few path prefixes and allowed everything else, so every new route accepted them by default.
A token could read and write Mitra chats, memory and files, spend the owner's AI key through chat, insights and research,
and change the portfolio, although tokens exist for scripts that read their owner's data.

## Decision
Default deny. A token may `GET` or `HEAD` the routes below and nothing else.

| Family | Routes a token can read |
| --- | --- |
| The owner's data | `/api/holdings`, `/api/watchlists` (and the deprecated `/api/wishlists`), `/api/alerts`, `/api/notes`, `/api/notifications`, `/api/tax`, `/api/cash`, `/api/bullion`, `/api/journal`, `/api/conviction`, `/api/what-if/scenarios` |
| Stocks and screener | `/api/search`, `/api/search/universe`, `/api/stock/{ticker}` with `/prices`, `/candles`, `/live`, `/sip-history`, `/api/screener` with `/sip`, `/facets`, `/export` |
| Funds | `/api/funds`, `/export`, `/facets`, `/compare`, `/api/funds/{code}` with `/nav`, `/peers` |
| Market and product | `/api/news`, `/api/markets/overview`, `/api/commodities`, `/api/research/themes`, `/api/status`, `/api/version`, `/api/changelog` |

The second to fourth rows are public anyway; they are listed so a script that sends its token on every call still works.
The list is in `src/lib/tokens/patPolicy.ts` and is enforced twice:

1. `src/proxy.ts` refuses any other token request with 403 before a database lookup. It matches the method and the raw
   path: nothing is decoded or lower-cased, so an unusual spelling does not match.
2. `getCurrentUserId()` returns null for a token unless the handler passes `allowPat: true`, which only the `GET`
   handlers of the first row do. A route stays closed even if the proxy rule changes or is not run.

`patPolicy.test.ts` keeps the list, the handlers and the `bearerAuth` labels in `openapi.json` in step. Mitra's platform
tool is unaffected: it forwards the session cookie, never a token, and chat itself is closed to tokens.

**Scope.** `write` is no longer offered or accepted at creation (422). Existing `mm_pat_w_` tokens keep working as read
tokens and are listed as read.

## What a token can no longer do (breaking)

| Family | Now refused |
| --- | --- |
| Portfolio writes | `POST /api/holdings`; `PATCH`, `DELETE /api/holdings/{id}`; `PUT /api/holdings/{id}/lots`, `/purchase-date`; `POST /api/portfolio-import/extract`, `/confirm`; `POST /api/cash`, `PATCH`, `DELETE /api/cash/{id}`; `POST /api/bullion`, `PATCH`, `DELETE /api/bullion/{id}`; `PUT /api/tax` |
| Lists, alerts, notes | `POST /api/watchlists` (and `/api/wishlists`), `PATCH`, `DELETE` on a list, adding and removing its symbols; `POST /api/alerts`, `PATCH`, `DELETE /api/alerts/{id}`; `POST /api/notes`, `PATCH`, `DELETE /api/notes/{id}`; `POST /api/notifications/read` |
| Journal, conviction, what-if | `PATCH`, `DELETE /api/journal/{id}`; `DELETE /api/journal`; `PUT /api/conviction`; `DELETE /api/conviction/{symbol}`; `PUT`, `DELETE /api/what-if/scenarios`; `POST /api/what-if/simulate` |
| Mitra (all of it, reads included) | every `/api/mitra/*` route (conversations, messages, titles, feedback, memories, experience, skills, files, models, context) and `GET /api/mitra-activity` |
| AI and research | `POST`, `DELETE /api/ai/chat`; every `/api/insights/*` route, including `GET` of saved chart overlays; `POST /api/research` and the report routes |
| Other reads | `GET /api/funds/{code}/xray` (Mitra's Fund X-Ray), `GET /api/github/repo`, `GET /api/cost-controls/operator-ai` |
| Public writes | `/api/mcp` (it needs no token: remove the header), `POST /api/email/unsubscribe` |

Unchanged: `/api/settings/*`, `/api/cron`, `/api/advisor`, `/api/system`, `/api/analysts/*`, `/api/onboarding` and Mitra
speech already refused tokens.

The multi-agent routes (`/api/agents/*`) accepted tokens until they were removed (ADR 0122).

## Consequences
- A leaked token can read the data above and nothing else.
- Adding a token-readable route is a deliberate change in two places (the list, and `allowPat: true` for owner data).
- A script that wrote with a token now gets 403, and there is no replacement: writes need the browser session.
- Not done here: the rate limit is still counted per token, not per owner (the third point of #665), so ten tokens have
  ten budgets. Mitra chat can still call the advisor tools for an admin's own session (#758); a token no longer can.
