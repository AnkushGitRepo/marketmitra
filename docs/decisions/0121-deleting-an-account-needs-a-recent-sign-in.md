# 0121 — Deleting an account needs a recent sign-in

**Status:** accepted and built (2026-12-25, issue #738). Builds on [0097](./0097-account-deactivation-and-deletion.md).

## Context
`delete_now` and `schedule_deletion` were one `POST`. The only confirmation was the fixed word `DELETE`, sent by the
client. It guards against a mis-click, not against someone else holding the session: a stolen one could erase all data
and the sign-in account.

## Decision
On hosted, both actions require Clerk reverification at the `strict` level: verified within the last 10 minutes, with
the second factor when the user has one, otherwise the first.

- **Server** (`/api/settings/account`): after the body is validated and before anything changes,
  `auth().has({ reverification: 'strict' })`. If it fails, the answer is `reverificationErrorResponse('strict')`:
  403 with `clerk_error`, not the usual envelope, because that is what the client hook reads.
- **Browser:** `useReverification` shows Clerk's modal and repeats the request once the user has verified. Closing it
  changes nothing. The typed-phrase dialog closes first, so a modal `<dialog>` does not cover Clerk's.
- `deactivate` and `reactivate` are not covered: both can be undone and erase nothing.
- Self-host has no sign-in and is unchanged.

The daily purge is unaffected: it completes deletions that were already confirmed.

## Consequences
- A stolen session alone can no longer delete an account.
- The modal needs a factor Clerk can verify (password, email code, phone code or passkey). A user who only signs in
  through a social provider may not be offered one; signing out, signing in again and deleting within 10 minutes should
  satisfy the check, because the session is then freshly verified. The message shown when verification is closed says
  so. Not tried against a real Clerk instance.
- Every retry of a failed deletion asks again once 10 minutes have passed.
