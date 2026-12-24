# 0116 — The admin users page is derived from data we already hold

**Status:** accepted and built (2026-12-24, issue #652)

## Context
The operator could not see who uses the app: how many users, how many are active, who joined today, who has set an AI key and who has
not, and what people use. The privacy page promises cookieless analytics that cannot single anyone out, so measuring behaviour with a new
per-user tracker would break a promise we made. Joined and last-active dates already exist in Clerk, and what a person has done is already
in MongoDB (holdings, alerts, chats, keys, usage counters).

## Decision
- **No new tracking.** Every figure is read from Clerk or from collections we already keep. Page views, sessions and time-in-app are out
  of scope; they would need a privacy-page change and the maintainer's sign-off first (the "Tier B" option).
- **Counts, never content.** The page and the CSV carry names, e-mail addresses, dates and counts. They never carry note or chat text,
  holdings or their values, key text, masks or labels, or webhook addresses.
- **Admin only, hosted only.** `isAdminUser` gates the page (404) and the API (403). Self-hosted there is one user, so the page says it
  does not apply.
- **Read-only.** The local environment shares the production database, so nothing here writes to it. The one cache is in memory.
- **Honest numbers.** A source that fails shows `—`, never `0`. Days are India days (the audience is Indian); `costDaily` stays UTC and
  says so where it is shown.
- **Pure core.** `userReport.ts` and `userPeople.ts` take their inputs as parameters (users, grouped counts, the clock) and are tested
  without a database or Clerk; `userStatsLoad.ts` is the only part that does I/O: one `$group` per collection, never a query per user.

## Definitions
- **Joined:** Clerk `createdAt`, bucketed by India day. "Today" is the India day.
- **Active:** Clerk `lastActiveAt` within the window (24 h, 7 d, 30 d). The activity bar is exclusive: last 24 h, 2–7 days ago, 8–30 days
  ago, over 30 days ago, and "no activity recorded".
- **Has an AI key:** a user with at least one *enabled* key, counted across the key vault **and** the older single key kept on the
  settings document (it is moved to the vault lazily, so a user who set a key long ago and has not returned is still on the old shape).
  Counting only the vault would understate it.
- **Adoption of a feature:** users with at least one item (holding, watchlist, alert, question asked to Mitra, note, analyst, live API token),
  as a share of all users, with the median and the largest count among those who use it.
- **Milestones** are parallel shares of all users, not a strict funnel: people do not do these in order, and a strict funnel would
  misstate them.

## Layout (the design)
Reading order is the order of the questions asked: how many, who is new, who is active, who has a key, what do they use, then the
people. One `h1`, one `h2` per section, one primary action (Download CSV) top right.

```
SYSTEM                                                   [ Download CSV ]
Users
One line: what this shows, "counts only, no content", India days, as-of time.

┌ Total users ┐ ┌ Joined today ┐ ┌ Active, 7 days ┐ ┌ With an AI key ┐   ← 4 metric cards: label, big number,
│ 142         │ │ 3            │ │ 38  (27%)      │ │ 51  (36%)      │     one quiet line (e.g. "+12 this week")
└─────────────┘ └──────────────┘ └────────────────┘ └────────────────┘
Growth       30 bars, one per India day; text summary beneath ("12 joined in the last 7 days, 31 in 30")
Activity     one stacked bar + a legend list with the count and share of each band
AI keys      with a key vs without (two numbers and a bar); by provider; AI calls in 7 days by key holders
What people use   table: feature · users · share · median · most        (numbers right-aligned)
Milestones   bars: signed up → key → holding → alert → asked Mitra → came back
Preferences  email opt-ins (four), alert e-mails off, delivery channels set up
People       search · filter chips · sortable columns · 25 per page · count of matches
```

- A card never repeats a figure another card already shows; the headline row is the only place for the totals.
- Colour carries meaning only: teal for the positive series, neutral tints for bands, and every band also has a text label and a number.
- Each section has its own loading (skeleton), empty and error state, so one failed source does not blank the page.
- The people table keeps sort and filters across pages, has a sticky header and a horizontally scrolling body on phones.
- The CSV is the filtered people table's full column set for **all** users (not just the page shown), with a leading apostrophe on any
  cell that starts with `=`, `+`, `-` or `@` so a spreadsheet cannot run it as a formula.

## Consequences
- The page is only as fresh as Clerk's `lastActiveAt` and a five-minute in-memory cache (a "Refresh" action bypasses it).
- Clerk lists are fetched 500 at a time up to a cap of 5,000 users; beyond that the page says the table is truncated.
- No new collection holds user ids, so the erasure registry needs no change.
