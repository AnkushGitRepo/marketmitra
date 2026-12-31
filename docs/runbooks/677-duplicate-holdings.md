# Runbook: one holding per symbol (#677)

Script: `scripts/dedupe-holdings.mjs`. It changes the app's MongoDB only: `holdings`, `holdingLots` and `holdingPurchaseDates`, then
creates the unique index `user_symbol_unique` on `{ userId, symbol }`.

## What a merge does

For each user and symbol held more than once (ignoring case and spaces): the oldest row is kept, quantities are added, the average price
is weighted by quantity, the other rows are deleted. Lots are joined under the kept row. Different purchase dates become lots. If some
shares have no date, no single date is kept, so the Tax page asks for it again instead of claiming it.

## Before

1. Deploy first (the maintainer's go-ahead): the new code answers 409, not an error, when the index refuses a second row.
2. Node 24 and `npm ci` done, on `main`.
3. Optional extra safety: check the Atlas cluster has a recent backup or snapshot.

## Run

**Do not use `vercel env run` for this.** It lets `.env*` files in the folder and variables already in your shell override the
production values, and fills a value Vercel will not give out from them, without saying so. Type the two production values in instead.
Copy them from the Vercel project's environment variables (Production), or the connection string from Atlas if Vercel does not show it.

From the repository root. Nothing typed is echoed, saved to history or exported.

```bash
printf 'production MONGODB_URI: '; read -rs PROD_URI; echo
printf 'production MONGODB_DB: '; read -r PROD_DB
run() { MONGODB_URI="$PROD_URI" MONGODB_DB="$PROD_DB" node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/dedupe-holdings.mjs "$@"; }

run                                                  # dry run: writes nothing
```

Read the first line, `database: <name> on <host>`. The host must be the production Atlas cluster and the name the production database.
Anything that writes needs that host repeated, and is refused without it:

```bash
run --apply --confirm-host=HOST                      # if no rows are exactly alike
run --apply --confirm-host=HOST --group=ID=keep-one --group=ID=sum --group=ID=skip
run --apply --confirm-host=HOST --identical=keep-one # or sum: the same answer for every group
```

`run` with the same `--group` and `--identical` options and no `--apply` shows what they would do. When you have finished:
`unset PROD_URI PROD_DB`.

## Rows that are exactly alike

Same symbol, quantity and price, and not given different purchase dates or lots. The script cannot tell two real purchases from a double
submit, so `--apply` refuses until every such group has an answer. The dry run lists **every** group with its record ids, whether all its
rows are alike (`identical`), only some (`partly_identical`) or none (`different`), and how far apart the oldest and newest were added.
Rows added seconds apart are likely a double submit; look at the records by id before deciding about the rest.

- `keep-one`: the alike rows were added twice by mistake. Each set of alike rows counts once; other rows of the group are still added.
  So 5 at 100, 5 at 100 and 3 at 120 becomes 8 shares.
- `sum`: they are separate purchases. The same three rows become 13 shares.
- `skip`: leave this group for now. The index is then not created (exit code 1).

`--group=ID=...` (the id after `group`) applies to one group and overrides `--identical`. A wrong answer doubles or halves a position.

## What to expect

The dry run prints counts and record ids, never a user, a symbol or an amount. `left` groups are not touched:
`identical_rows` (needs your answer), `chosen` (you said skip), `bad_amounts` (a quantity or price that is not a positive number),
`lots_unclear` (saved lots that would seem to cover shares they are not about) and `repeat_unclear` (`keep-one` with an undated row that
could repeat either of two different purchases). Fix the last three by hand, then run again; until every group is merged the index is not
created and the exit code is 1.

An unexpected database error prints only its kind and code (`STOPPED by an error: ...`), because the message can quote a user id or a
symbol. Each group is one transaction, so none is left half done.

`--apply` prints `backup written: ~/marketmitra-backups/677-holdings-<time>.json`, then `merged: N`, `symbols still held more than once: 0`
and `unique index user_symbol_unique: in place`. Each group is one transaction. `changed while running` means the user edited it
meanwhile: run again. After an interrupted run, run again; each run writes its own backup, so keep all of them.

Not changed by the script: repeated default alerts left by the double add (counted; delete them on the Alerts page), and Mitra's search
copy of the holdings, which catches up at that user's next holding change. Alerts follow the symbol, so they now judge the merged
position and a portfolio alert may fire at its next check. A merged holding with more than 50 lots must be trimmed before its lots can be
saved again.

## Undo

```bash
run --restore=$HOME/marketmitra-backups/677-holdings-<time>.json                              # says what can be restored
run --restore=$HOME/marketmitra-backups/677-holdings-<time>.json --apply --confirm-host=HOST
```

A backup records the host and database it was taken from, and is refused anywhere else.

Restore drops the unique index (the old rows repeat a symbol), puts each group back, and leaves any group the user has changed since. Run
`--apply` again later to merge and recreate the index.

The backup files hold users' holdings. Delete them once you are satisfied.
