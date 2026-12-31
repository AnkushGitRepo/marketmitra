# 0128 — Account deletion sends transactional emails

**Status:** accepted and built (2026-12-31, issue #738). Builds on [0097](./0097-account-deactivation-and-deletion.md) and [0115](./0115-opt-in-mailings.md).

## Context
A user was never told that their account was scheduled for deletion, that the date was near, or that the data was gone.
Someone who does not open the app, or whose session was used by somebody else, would find out too late.

## Decision
On hosted, email the sign-in account's verified primary address:

| When | Sent from |
| --- | --- |
| A deletion is scheduled | the account request |
| A scheduled deletion is cancelled (reactivate) | the account request |
| 7 days or fewer before the date, once | the daily `account-purge` job |
| The erasure and the sign-in removal are complete | whichever of the two finished it |

- **Transactional:** no opt-in and no unsubscribe, unlike the optional emails of ADR 0115. Deactivating sends nothing.
- **Address:** read from Clerk before the sign-in is deleted. It is not stored.
- **Never blocks:** a missing address or a failed, refused or slow send (5 seconds) leaves the account action as it was.
- **Kill switch and daily cap:** all go through `sendHtmlEmail`, so a stopped or capped instance sends none. A missed
  reminder is tried again on the next run; the other three are not retried.
- **Abuse:** the `accountEmail` rate limit (6 an hour per user) stops a schedule and cancel loop from using the day's
  email allowance. The completion email is exempt.
- **Reminder once:** `reminderSentAt` on the `accountLifecycle` record, claimed before sending. No migration.
- Self-host sends none: there is no sign-in account.

## Consequences
- If Clerk deletes the user but the answer is lost, the retry finds no address and sends no completion email.
- A deletion made in Clerk's own screens bypasses the app, so it sends nothing (still open in #738).
