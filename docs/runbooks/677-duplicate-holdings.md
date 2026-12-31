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

From the repository root. `run` sets the production variables without printing them.

```bash
run() { vercel env run -e production -- sh -c 'node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/dedupe-holdings.mjs "$@"' sh "$@"; }

run                                  # dry run: writes nothing
run --apply                          # if no rows are exactly alike
run --apply --identical=keep-one     # or: --identical=sum
```

The `database:` line must name the production database and cluster. `REFUSED ... is not set` means Vercel gave no value for it: set
`MONGODB_URI` and `MONGODB_DB` in the shell yourself, without echoing them.

## Rows that are exactly alike

Same symbol, quantity and price, and not given different purchase dates or lots. The script cannot tell two real purchases from a double submit, so `--apply` refuses until you choose:

- `--identical=keep-one`: they were added twice by mistake. Likely when the dry run shows they were created within 10 minutes.
- `--identical=sum`: they are two purchases.

The choice covers every such group. A wrong choice doubles or halves a position, so look at them first (by the ids in the samples, up to
10 groups).

## What to expect

The dry run prints counts and record ids, never a user, a symbol or an amount. `left as they are` groups are not touched:
`bad_amounts` (a quantity or price that is not a positive number) and `lots_unclear` (saved lots that would seem to cover shares they are
not about). Fix those by hand, then run again; until then the index is not created and the exit code is 1.

`--apply` prints `backup written: ~/marketmitra-backups/677-holdings-<time>.json`, then `merged: N`, `symbols still held more than once: 0`
and `unique index user_symbol_unique: in place`. Each group is one transaction. `changed while running` means the user edited it
meanwhile: run again. After an interrupted run, run again; each run writes its own backup, so keep all of them.

Not changed by the script: repeated default alerts left by the double add (counted; delete them on the Alerts page), and Mitra's search
copy of the holdings, which catches up at that user's next holding change. Alerts follow the symbol, so they now judge the merged
position and a portfolio alert may fire at its next check. A merged holding with more than 50 lots must be trimmed before its lots can be
saved again.

## Undo

```bash
run --restore=$HOME/marketmitra-backups/677-holdings-<time>.json           # says what can be restored
run --restore=$HOME/marketmitra-backups/677-holdings-<time>.json --apply
```

Restore drops the unique index (the old rows repeat a symbol), puts each group back, and leaves any group the user has changed since. Run
`run --apply` again later to merge and recreate the index.

The backup files hold users' holdings. Delete them once you are satisfied.
