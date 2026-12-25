# 0123 — The data export is derived from the account-erasure registry

**Status:** accepted and built (2026-12-25, issue #739)

## Context
The export (ADR 0038) kept its own list of 16 stores, beside the erasure list (ADR 0097) of more than 40 collections.
Each new feature was added to erasure, because a test forces it, and usually forgotten by the export. The file was also
built in memory, pretty-printed, with one query per conversation, so a heavy account could exceed the response limit.

## Decision
**One registry.** `src/lib/account/userDataRegistry.ts` lists every per-user collection (and GridFS bucket) with an export
disposition. Erasure removes every entry; the export reads every `exported` one.

| Disposition | Meaning | Collections |
| --- | --- | --- |
| `exported` | The user's content, or what we made or recorded for them | Everything not listed below, including uploaded files |
| `secret` | Credentials | `userAiKeys` |
| `derived` | Rebuilt from data that is exported | `chunks` |
| `operational` | Our bookkeeping | `analystRemovals`, `mitraChatMigrations`, `mitraReflectionUsage`, `web_provider_user_usage` |

A collection cannot be registered without a disposition, a source scan fails when a collection is not registered, and the
loader map is typed by the registry, so an `exported` entry with no loader does not compile. An entry for a removed feature
is marked `retired`, so old documents are still erased and exported.

**Never exported.**
- Any field, at any depth, whose name matches `key|secret|token|hash|webhook`. This is a last filter over the whole
  document, not the only guard. A test fails if one appears.
- Documents that sit beside credentials (`userSettings`, `apiTokens`, `welcomeEmails`, `mailingLog`, `costDaily`) are read
  through an allow-list, so a new field stays out until it is listed. Token prefixes and provider error text stay out.
- Other users' rows: every query is filtered by the caller's id, and shared rows (`userId: null`) do not match.

Where the filter would drop a field that is real content, it is renamed: `keyClaims` to `claims`, an insight's `key` to
`subject`, an advisor journal entry's `key` to `ref`, a mailing's `key` to `period`, token counts to `input` and `output`.
Internal de-duplication fields (`sentKeys` on an alert, an analyst journal `key`, `inputHash`) are dropped.

**Format.** The same JSON document and `version: 1`. The old top-level fields keep their names and shapes, except that
`alerts` no longer carry `sentKeys`; the rest is additive. Uploaded files are in `files`, base64.

**Size.** Compact JSON, streamed. Messages are read 20 conversations at a time and files one at a time. Vercel's 4.5 MB
limit is on buffered responses, not streamed ones. The trade journal is no longer cut at 500 entries.

**Limit.** 5 exports per user per hour (`export` tier; a no-op without Upstash, ADR 0019).

## Consequences
- A failure while loading the plain sections answers 500, as before. A failure while streaming messages or files cannot
  change the status: the download breaks and the file is not valid JSON, rather than looking complete.
- The export must finish within the route's 60 seconds. It was not measured against a real large account.
- A user's own text that contains a pasted secret is exported as written; the filter is on field names.
- Signed storage with a background job was not chosen: it needs a new store and a new place where user data rests.
