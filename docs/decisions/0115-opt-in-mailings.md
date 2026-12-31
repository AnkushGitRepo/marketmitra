# 0115 — Optional emails are opt-in, signed to unsubscribe, and sent once

**Status:** accepted and built (2026-12-23, issues #648 and #649)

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
  `EMAIL_UNSUBSCRIBE_SECRET`, or `CRON_SECRET` when unset; with neither, nothing is sent. A link signed with either key is accepted,
  so setting the dedicated key later does not break emails already sent (#661).
- **Sent once:** a ledger (`mailingLog`, unique on user, category, key) is claimed before sending and given back if the send fails. The
  key is the day (digest), the week (summary), the version (what's new) or the admin's campaign slug (promo), so any run can repeat safely.
  The runner (`runMailing`) takes every I/O step as a parameter and is tested without a database. `mailingLog` is in the account-erasure list.
- **What's new:** `POST /api/cron/send-whats-new`, daily by a GitHub workflow (not time-critical, so no Cloud Scheduler job: its free tier is
  three jobs). It mails only the newest published release, only while it is under two weeks old.
- **Promo:** admin-only `POST /api/system/emails/promo` with the copy in the body, once per `campaign`, refused unless `EMAIL_CONTACT_LINE`
  is set (ADR 0040), with a `dryRun` that only counts the audience.

## The digest and the summary (#649)
- **Digest** (`POST /api/cron/send-digest`, weekdays 08:00 IST): NIFTY 50, Sensex, Bank Nifty and VIX, the three biggest NIFTY 50 gainers and
  losers, up to three open IPOs, and one sentence written by rule from those figures (no AI call). Quotes are fetched once per run, not per
  user. With no NIFTY 50 level it sends nothing. VIX never takes a gain or loss colour.
- **Mitra summary** (`POST /api/cron/send-mitra-summary`, Mondays 08:30 IST): questions asked, alerts that fired, holdings and watchlist size and
  the last three questions, over the seven India days before. A week with no question and no alert sends nothing.
- Both run from GitHub workflows (not Cloud Scheduler: the free tier is three jobs, and these are not time-critical), accept `?force=1` for a
  manual run on another day, and are keyed by the India day and the week's Monday.

## Consequences
A self-hosted instance mails only the local user, at `ALERT_EMAIL_TO`. Resend rate limits and the daily email cost cap still apply to every
send (`claimEmail`); a run that hits the cap releases its claims and finishes on the next run.
