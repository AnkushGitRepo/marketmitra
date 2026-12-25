# 0120 — A paused account cannot write or use AI from its signed-in browser

**Status:** accepted and built (2026-12-25, issue #738)

## Context
A deactivated account, or one waiting to be deleted, is paused (ADR 0097): background work skips it and its personal access
tokens stop. A browser that was still signed in could call every `/api/*` route. During the one-hour "being deleted" marker that
let a lingering session write new data, or spend an AI key, after the erasure.

## Decision
`src/proxy.ts` answers **423** with the standard envelope when a signed-in session belongs to a paused account and the request is:
- any API call other than `GET`, `HEAD` or `OPTIONS`; or
- anything under `/api/ai` or `/api/insights`, whatever the method.

Always open: `/api/settings/account` (status, reactivate, delete), `/api/settings/export`, `/api/email/unsubscribe`, and the
routes that act on no session (`/api/mcp`, `/api/cron`). Sign-out is handled by Clerk outside `/api`. Ordinary reads stay open.
The rule is `src/lib/account/pausedGate.ts`.

If the account state cannot be read, a request the rule covers gets **503** and is not run.

## Consequences
- One indexed `_id` lookup for each write or AI request by a signed-in user; reads cost nothing. The proxy (Node runtime) now
  opens its own MongoDB connection.
- A new route that generates AI text on `GET` must live under `/api/ai` or `/api/insights`, or be added to the list.
- Self-host has no pause (there is nothing to deactivate), so nothing changes there.
- Pages are unchanged; this covers API routes.
