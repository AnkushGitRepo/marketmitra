# 0106. Cost dashboard, kill switches and limits

**Status:** accepted (2026-12-16, #577)

## Context

Vercel paused the project on a free-tier limit, and the operator had no view of what the app spends or a way to stop it
without a redeploy.

## Decision

- The app counts its own usage per UTC day in MongoDB (`costDaily`): model calls and tokens per user and for the
  operator, and emails. Metering is one wrapper around every model, so a new feature is counted without extra code.
- Three switches (operator AI, emails, scheduled jobs), two daily limits and two token rates live in one document
  (`costControls`), read where the money is spent. The app itself stays up.
- Unreadable switches: operator AI stays off; emails and jobs carry on, because a lost alert is worse than a sent one.
- The status check and the account purge are never paused.
- The data service asks `GET /api/cost-controls/operator-ai` before scoring news and treats anything but yes as no.
  The answer is public: it reveals only whether that switch is on, and needs no new secret.
- Rupee figures come from rates the operator types in. No provider prices are hard-coded.

## Not covered

Provider billing and usage APIs (they need tokens), Vercel, Neon, Upstash and Cloud Run usage (shown as not measured),
news scoring call counts, speech and Decision API calls on users' own keys, and the data-refresh GitHub workflows that
call the data service directly. These can follow.
