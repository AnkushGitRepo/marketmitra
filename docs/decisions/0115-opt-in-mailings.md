# 0115 — Optional emails are opt-in, signed to unsubscribe, and sent once

**Status:** accepted (2026-12-23, issues #648 and #649)

## Context
ADR 0040 designed four emails with no sender (digest, Mitra summary, what's new, promo) and listed what they need: an audience, an
opt-in, a schedule and one-click unsubscribe. ADR 0114 linked every template to its sender and left these four `unwired`.

## Decision
- **Four categories** (`src/lib/mailings/categories.ts`): `digest`, `mitra_summary`, `whats_new`, `promo`. **Off for everyone until they
  turn it on** (a missing or non-`true` value reads as off), stored as `mailingPrefs` on the user's settings document. Settings →
  Alert settings → "Emails from MarketMitra"; `GET/PUT /api/settings/mailings`. A category appears there only once something sends it
  (`available`), so nobody opts in to an email that never comes.
- **Unsubscribe:** every one of these emails carries a signed link (`/unsubscribe?t=…`, HMAC-SHA256 over user and category, domain-
  separated, no expiry) and the `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058, `POST /api/email/unsubscribe?t=…`). The
  page confirms with a form POST, so a mail scanner that only fetches the link cannot unsubscribe anyone. The key is
  `EMAIL_UNSUBSCRIBE_SECRET`, or `CRON_SECRET` when unset; with neither, nothing is sent.
- **Sent once:** a ledger (`mailingLog`, unique on user, category, key) is claimed before sending and given back if the send fails. The
  key is the day (digest), the week (summary), the version (what's new) or the admin's campaign slug (promo), so any run can repeat safely.
  The runner (`runMailing`) takes every I/O step as a parameter and is tested without a database. `mailingLog` is in the account-erasure list.
- **What's new:** `POST /api/cron/send-whats-new`, daily by a GitHub workflow (not time-critical, so no Cloud Scheduler job: its free tier is
  three jobs). It mails only the newest published release, only while it is under two weeks old.
- **Promo:** admin-only `POST /api/system/emails/promo` with the copy in the body, once per `campaign`, refused unless `EMAIL_CONTACT_LINE`
  is set (ADR 0040), with a `dryRun` that only counts the audience.

## Not built
The digest and the Mitra summary have their opt-in and unsubscribe but no content or schedule yet (#649).

## Consequences
A self-hosted instance mails only the local user, at `ALERT_EMAIL_TO`. Resend rate limits and the daily email cost cap still apply to every
send (`claimEmail`); a run that hits the cap releases its claims and finishes on the next run.
