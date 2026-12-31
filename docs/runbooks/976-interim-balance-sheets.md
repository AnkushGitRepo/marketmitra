# Runbook: remove half-year balance sheets stored as year ends (#976)

Script: `services/fundamentals-api/scripts/cleanup_interim_balance_sheets.py`. It changes the data service's Postgres only.

## What it deletes

An `annual` Screener balance sheet row, only when the same company, date and label now has a newer `quarterly` Screener row, no stored
P&L year ended on that date, and an earlier Screener P&L year ended in a different month. Each deleted row has a twin for the same company,
date and label, but the two values are not compared: the twin comes from a later read, so Screener may have restated it. The old value then
survives only in the backup file.

## Before

1. The data service must already run `main` with the parser fix (ae61bc9, #990). Deploy it first (see [HANDOFF](../HANDOFF.md)).
2. Rows get a twin only when a balance sheet is read again, which happens on a stock page view once the stored copy is 7 days old. It is
   fine to run early and run again later: a second run only touches what has since gained a twin.
3. Optional extra safety: make a Neon branch of the database, or note the time for point-in-time restore.

## Run

**Do not use `vercel env run` for this.** It lets local `.env*` files and variables already in your shell override the production values,
without saying so. The data service runs on Cloud Run and reads its database URL from the secret `fundamentals-database-url`, so read it
from there.

From `services/fundamentals-api`, with the virtualenv installed and `gcloud` signed in. The URL is never printed; `2>/dev/null` stays on
every read of it.

```bash
cd services/fundamentals-api
export CLOUDSDK_PYTHON="$PWD/.venv/bin/python3.12"
prod_url() { gcloud secrets versions access latest --secret=fundamentals-database-url --project marketmitra-data-6292 2>/dev/null; }

# Prints the host and nothing else. "None" or a blank line means the secret could not be read.
prod_url | .venv/bin/python -c 'import sys; from urllib.parse import urlsplit; print(urlsplit(sys.stdin.read().strip()).hostname)' 2>/dev/null

run() { DATABASE_URL="$(prod_url)" ALLOW_REMOTE_MIGRATION=1 .venv/bin/python scripts/cleanup_interim_balance_sheets.py "$@"; }

run                                    # dry run: changes nothing
run --apply --confirm-host=HOST        # backs up, deletes, verifies, commits
```

The first line of the script's output is `database: <name> on <host>`. The host must be the Neon host the command above printed, and
`--apply` is refused unless you repeat it in `--confirm-host`. `REFUSED ... DATABASE_URL is not set` means `gcloud` returned nothing.

## What to expect

| Line | Meaning |
| --- | --- |
| `delete` | rows that will be removed |
| `kept_year_end` | has a twin, but the date is, or looks like, a real year end |
| `kept_no_pnl` | has a twin, but no earlier Screener P&L year is stored to judge it by |
| `kept_no_replacement` | looks like a half year, not read again yet (or its twin came from an exchange filing) |
| `kept_replacement_older` | the annual row is newer than its twin; `--apply` refuses while this is above 0 |

Samples show symbol, date, label and value. There is no personal data in these tables. Before `--apply`, look up two or three `delete`
samples on screener.in: the date should be a half year, not the company's year end.

`--apply` prints the backup path (`~/marketmitra-backups/976-interim-balance-sheets-<time>.json`), then `deleted: N`. It is one
transaction: any failed check rolls everything back. `REFUSED, nothing was changed` says why (parser not deployed, old parser still
writing, or the table has gained a column). A lock timeout shows as `STOPPED by an error: LockNotAvailableError` and means a page read was writing: run it again. Any
`STOPPED by an error` line gives only the kind of error, because a driver message can quote the connection string.

Afterwards: `gh workflow run clear-data-cache -f tag=fundamentals`, then `run` once more; `delete` should be 0.

Some `kept_no_replacement` rows may never get a twin: a company nobody views is not read again, and Screener drops a half-year column
after the next year end. This script leaves them.

## Undo

```bash
run --restore "$HOME/marketmitra-backups/976-interim-balance-sheets-<time>.json"                              # how many rows are missing
run --restore "$HOME/marketmitra-backups/976-interim-balance-sheets-<time>.json" --apply --confirm-host=HOST  # puts them back
```

Restore inserts the saved rows with their old ids. It never overwrites a row, and skips a company that no longer exists. A backup records
the host and database it was taken from, and is refused anywhere else.
