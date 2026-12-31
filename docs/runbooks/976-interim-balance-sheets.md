# Runbook: remove half-year balance sheets stored as year ends (#976)

Script: `services/fundamentals-api/scripts/cleanup_interim_balance_sheets.py`. It changes the data service's Postgres only.

## What it deletes

An `annual` Screener balance sheet row, only when the same company, date and label now has a newer `quarterly` Screener row, no stored
P&L year ended on that date, and an earlier P&L year ended in a different month. So no figure is lost: each deleted row has a twin.

## Before

1. The data service must already run `main` with the parser fix (ae61bc9, #990). Deploy it first (see [HANDOFF](../HANDOFF.md)).
2. Rows get a twin only when a balance sheet is read again, which happens on a stock page view once the stored copy is 7 days old. It is
   fine to run early and run again later: a second run only touches what has since gained a twin.
3. Optional extra safety: make a Neon branch of the database, or note the time for point-in-time restore.

## Run

From `services/fundamentals-api`, with the virtualenv installed. `run` below sets the production URL without printing it.

```bash
cd services/fundamentals-api
run() { ALLOW_REMOTE_MIGRATION=1 vercel env run -e production -- sh -c 'DATABASE_URL="$DATABASE_URL_UNPOOLED" .venv/bin/python scripts/cleanup_interim_balance_sheets.py "$@"' sh "$@"; }

run            # dry run: changes nothing
run --apply    # backs up, deletes, verifies, commits
```

The first line of output names the database host. Check it is the data service's (Cloud Run reads the secret `fundamentals-database-url`).

## What to expect

| Line | Meaning |
| --- | --- |
| `delete` | rows that will be removed |
| `kept_year_end` | has a twin, but the date is, or looks like, a real year end |
| `kept_no_pnl` | has a twin, but no earlier P&L year is stored to judge it by |
| `kept_no_replacement` | looks like a half year, not read again yet (or its twin came from an exchange filing) |
| `kept_replacement_older` | the annual row is newer than its twin; `--apply` refuses while this is above 0 |

Samples show symbol, date, label and value. There is no personal data in these tables. Before `--apply`, look up two or three `delete`
samples on screener.in: the date should be a half year, not the company's year end.

`--apply` prints the backup path (`~/marketmitra-backups/976-interim-balance-sheets-<time>.json`), then `deleted: N`. It is one
transaction: any failed check rolls everything back. `REFUSED, nothing was changed` says why (parser not deployed, old parser still
writing, or the table has gained a column). A lock timeout means a page read was writing: run it again.

Afterwards: `gh workflow run clear-data-cache -f tag=fundamentals`, then `run` once more; `delete` should be 0.

Some `kept_no_replacement` rows may never get a twin: a company whose latest figures come from its exchange filing is not read from
Screener again, and Screener drops a half-year column after the next year end. This script leaves them.

## Undo

```bash
run --restore "$HOME/marketmitra-backups/976-interim-balance-sheets-<time>.json"           # says how many rows are missing
run --restore "$HOME/marketmitra-backups/976-interim-balance-sheets-<time>.json" --apply   # puts them back
```

Restore inserts the saved rows with their old ids. It never overwrites a row, and skips a company that no longer exists.
