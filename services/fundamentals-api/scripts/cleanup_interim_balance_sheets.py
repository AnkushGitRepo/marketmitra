#!/usr/bin/env python3
"""One-off cleanup for #976: half-year balance sheets that were stored as year ends.

Before ae61bc9 the Screener parser stored a column such as "Sep 2026" of a March company as `annual`. The fixed parser
stores it as `quarterly`, and because `period_type` is part of the unique key the old row stays beside the new one.

A row is deleted only when all of these hold:
  - it is an `annual` `tier3_screener` balance sheet row,
  - the same company, date and label now has a `quarterly` `tier3_screener` row, read later than it,
  - no stored P&L year (annual or irregular) ended on that date,
  - a Screener P&L year did end earlier, in a different month (so it cannot be a year end the P&L has not caught up with).
Everything else is kept and counted.

It reads DATABASE_URL from the environment only, never from a .env file. Without --apply it changes nothing.

  python scripts/cleanup_interim_balance_sheets.py                                    # dry run: counts and samples
  python scripts/cleanup_interim_balance_sheets.py --apply --confirm-host=HOST        # back up, then delete
  python scripts/cleanup_interim_balance_sheets.py --restore FILE                     # dry run of a restore
  python scripts/cleanup_interim_balance_sheets.py --restore FILE --apply --confirm-host=HOST  # put the rows back

HOST is the one the "database:" line prints. --apply against a database on another machine also needs
ALLOW_REMOTE_MIGRATION=1. A backup is only restored to the host and database it was taken from.
Runbook: docs/runbooks/976-interim-balance-sheets.md
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.config import _normalize_database_url
from app.db.migration_guard import require_local_or_allowed

COLUMNS = (
    "id", "company_id", "statement_type", "period_type", "period_end",
    "label", "value", "unit", "source_tier", "fetched_at",
)
CATEGORIES = ("delete", "kept_year_end", "kept_no_pnl", "kept_no_replacement", "kept_replacement_older")
Source = dict[str, str]  # {"host": ..., "database": ...}
_SAMPLES = 10
DEFAULT_BACKUP_DIR = Path.home() / "marketmitra-backups"

# One row per annual Screener balance sheet row that is either replaced or looks like a half year.
_CLASSIFY = """
WITH facts AS (
    SELECT b.*,
           q.fetched_at AS replaced_at,
           EXISTS (SELECT 1 FROM financial_line_items p
                    WHERE p.company_id = b.company_id AND p.statement_type = 'profit_and_loss'
                      AND p.period_type IN ('annual', 'irregular') AND p.period_end = b.period_end) AS year_ended,
           (SELECT EXTRACT(MONTH FROM max(p.period_end)) FROM financial_line_items p
             WHERE p.company_id = b.company_id AND p.statement_type = 'profit_and_loss'
               AND p.source_tier = 'tier3_screener'
               AND p.period_type IN ('annual', 'irregular') AND p.period_end < b.period_end) AS year_end_month
      FROM financial_line_items b
      LEFT JOIN financial_line_items q
        ON q.company_id = b.company_id AND q.statement_type = b.statement_type AND q.period_type = 'quarterly'
       AND q.source_tier = 'tier3_screener' AND q.period_end = b.period_end AND q.label = b.label
     WHERE b.statement_type = 'balance_sheet' AND b.period_type = 'annual' AND b.source_tier = 'tier3_screener'
), classified AS (
    SELECT f.*,
           CASE
             WHEN replaced_at IS NULL THEN
               CASE WHEN NOT year_ended AND year_end_month <> EXTRACT(MONTH FROM period_end)
                    THEN 'kept_no_replacement' END
             WHEN year_ended OR year_end_month = EXTRACT(MONTH FROM period_end) THEN 'kept_year_end'
             WHEN year_end_month IS NULL THEN 'kept_no_pnl'
             WHEN replaced_at <= fetched_at THEN 'kept_replacement_older'
             ELSE 'delete'
           END AS category
      FROM facts f
)
SELECT c.*, co.nse_symbol FROM classified c JOIN companies co ON co.id = c.company_id
 WHERE category IS NOT NULL ORDER BY c.id
"""


# Taken before the rows are classified, so a page read running meanwhile cannot change one after it was judged.
_LOCK = """
SELECT id FROM financial_line_items
 WHERE statement_type = 'balance_sheet' AND period_type = 'annual' AND source_tier = 'tier3_screener'
   FOR UPDATE
"""


class Refused(Exception):
    """A precondition failed; nothing was changed."""


@dataclass(frozen=True)
class CleanupResult:
    counts: dict[str, int]
    samples: list[str]
    deleted: int = 0
    backup: Path | None = None


@dataclass(frozen=True)
class RestoreResult:
    in_backup: int
    missing: int
    restored: int = 0


def _summarise(rows: list[asyncpg.Record]) -> tuple[dict[str, int], list[str]]:
    counts = {name: sum(1 for r in rows if r["category"] == name) for name in CATEGORIES}
    samples = [
        f"{name}: {r['nse_symbol']} {r['period_end']} {r['label']} = {r['value']}"
        for name in CATEGORIES
        for r in [x for x in rows if x["category"] == name][:_SAMPLES]
    ]
    return counts, samples


def _require_same_source(recorded: object, current: Source) -> None:
    """The ids in a backup mean something only in the database they came from."""
    if not isinstance(recorded, dict) or not recorded.get("host") or not recorded.get("database"):
        raise Refused("the backup does not say which database it came from")
    if recorded != current:
        raise Refused(
            f"the backup was taken from {recorded['database']} on {recorded['host']}, "
            "not from the database you are connected to"
        )


async def _require_schema(conn: asyncpg.Connection) -> None:
    """The backup holds exactly these columns, so a table that has grown one must not be touched."""
    found = await conn.fetch(
        "SELECT column_name FROM information_schema.columns"
        " WHERE table_name = 'financial_line_items' AND table_schema = current_schema()"
    )
    if {r["column_name"] for r in found} != set(COLUMNS):
        raise Refused("financial_line_items does not have the expected columns; update this script first")


async def _require_fixed_parser(conn: asyncpg.Connection, counts: dict[str, int]) -> None:
    # Only the fixed parser ever wrote a quarterly tier3 balance sheet row.
    written = await conn.fetchval(
        "SELECT count(*) FROM financial_line_items WHERE statement_type = 'balance_sheet'"
        " AND period_type = 'quarterly' AND source_tier = 'tier3_screener'"
    )
    if not written:
        raise Refused(
            "no quarterly Screener balance sheet rows exist: the parser fix (ae61bc9) is not deployed, "
            "or no balance sheet has been read since it was"
        )
    if counts["kept_replacement_older"]:
        raise Refused(
            f"{counts['kept_replacement_older']} annual rows were written after their quarterly twin: "
            "the old parser may still be running. Check the deployed data service before going on"
        )


def _to_json(row: asyncpg.Record) -> dict:
    return {
        name: (value.isoformat() if isinstance(value, date) else str(value) if isinstance(value, Decimal) else value)
        for name, value in ((c, row[c]) for c in COLUMNS)
    }


def _write_backup(backup_dir: Path, rows: list[asyncpg.Record], source: Source) -> Path:
    backup_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = backup_dir / f"976-interim-balance-sheets-{datetime.now(UTC):%Y%m%dT%H%M%S%fZ}.json"
    payload = {"script": "976", "source": source, "rows": [_to_json(r) for r in rows]}
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as handle:
        json.dump(payload, handle, indent=1)
        handle.flush()
        os.fsync(handle.fileno())
    if len(json.loads(path.read_text())["rows"]) != len(rows):
        raise Refused(f"the backup {path} did not read back whole")
    return path


async def run_cleanup(conn: asyncpg.Connection, *, apply: bool, backup_dir: Path, source: Source) -> CleanupResult:
    await _require_schema(conn)
    if not apply:
        async with conn.transaction(readonly=True):
            counts, samples = _summarise(await conn.fetch(_CLASSIFY))
        return CleanupResult(counts, samples)

    async with conn.transaction():
        await conn.execute("SET LOCAL lock_timeout = '5s'")
        await conn.execute("SET LOCAL statement_timeout = '120s'")
        await conn.execute(_LOCK)
        rows = await conn.fetch(_CLASSIFY)
        counts, samples = _summarise(rows)
        await _require_fixed_parser(conn, counts)
        chosen = [r["id"] for r in rows if r["category"] == "delete"]
        if not chosen:
            return CleanupResult(counts, samples)
        backup = _write_backup(backup_dir, [r for r in rows if r["category"] == "delete"], source)
        print(f"backup written: {backup}")
        deleted = await conn.fetch(
            "DELETE FROM financial_line_items WHERE id = ANY($1::int[])"
            " RETURNING company_id, period_end, label",
            chosen,
        )
        # Checked inside the transaction: a failure here rolls the delete back.
        twins = await conn.fetchval(
            "SELECT count(*) FROM unnest($1::int[], $2::date[], $3::text[]) AS d(company_id, period_end, label)"
            " JOIN financial_line_items q ON q.company_id = d.company_id AND q.period_end = d.period_end"
            " AND q.label = d.label AND q.statement_type = 'balance_sheet' AND q.period_type = 'quarterly'",
            [r["company_id"] for r in deleted],
            [r["period_end"] for r in deleted],
            [r["label"] for r in deleted],
        )
        left = sum(1 for r in await conn.fetch(_CLASSIFY) if r["category"] == "delete")
        if len(deleted) != len(chosen) or twins != len(chosen) or left:
            raise Refused(f"verification failed (deleted {len(deleted)}/{len(chosen)}, twins {twins}, left {left})")
    return CleanupResult(counts, samples, deleted=len(deleted), backup=backup)


async def run_restore(conn: asyncpg.Connection, backup: Path, *, apply: bool, source: Source) -> RestoreResult:
    await _require_schema(conn)
    payload = json.loads(backup.read_text())
    if payload.get("script") != "976":
        raise Refused(f"{backup} is not a backup made by this script")
    _require_same_source(payload.get("source"), source)
    rows = payload["rows"]
    values = [
        (
            r["id"], r["company_id"], r["statement_type"], r["period_type"], date.fromisoformat(r["period_end"]),
            r["label"], None if r["value"] is None else Decimal(r["value"]), r["unit"], r["source_tier"],
            datetime.fromisoformat(r["fetched_at"]),
        )
        for r in rows
    ]
    async with conn.transaction():
        present = await conn.fetchval(
            "SELECT count(*) FROM financial_line_items WHERE id = ANY($1::int[])", [r["id"] for r in rows]
        )
        missing = len(rows) - present
        if not apply:
            return RestoreResult(len(rows), missing)
        restored = 0
        for row in values:
            # Skips a row that is back already, under its old id or a new one, so a second run does nothing.
            status = await conn.execute(
                f"INSERT INTO financial_line_items ({', '.join(COLUMNS)})"
                " SELECT $1::int, $2::int, $3::varchar, $4::varchar, $5::date, $6::varchar, $7::numeric,"
                " $8::varchar, $9::varchar, $10::timestamptz"
                " WHERE EXISTS (SELECT 1 FROM companies WHERE id = $2::int)"
                " ON CONFLICT DO NOTHING",
                *row,
            )
            restored += int(status.split()[-1])
    return RestoreResult(len(rows), missing, restored)


def _source_of(url: str) -> Source:
    parts = urlsplit(url)
    # Without a host the driver takes one from PGHOST or a local socket: the operator could not tell which.
    if not parts.hostname:
        raise Refused("DATABASE_URL names no host")
    return {"host": parts.hostname, "database": parts.path.lstrip("/")}


async def _main(args: argparse.Namespace) -> None:
    raw = os.environ.get("DATABASE_URL")
    if not raw:
        raise Refused("DATABASE_URL is not set")
    url = _normalize_database_url(raw)
    source = _source_of(url)
    if args.apply:
        require_local_or_allowed(url, os.environ)
    print(f"database: {source['database']} on {source['host']}  mode: {'APPLY' if args.apply else 'dry run'}")
    if args.apply and args.confirm_host != source["host"]:
        raise Refused(
            'writing needs --confirm-host=<the host on the "database:" line above>. '
            "Read it first: it must be the database you mean to change"
        )
    conn = await asyncpg.connect(url.replace("postgresql+asyncpg://", "postgresql://"), statement_cache_size=0)
    try:
        if args.restore:
            restore = await run_restore(conn, args.restore, apply=args.apply, source=source)
            print(f"rows in backup: {restore.in_backup}, missing from the database: {restore.missing}")
            print(f"restored: {restore.restored}")
            return
        result = await run_cleanup(conn, apply=args.apply, backup_dir=args.backup_dir, source=source)
    finally:
        await conn.close()
    for name, count in result.counts.items():
        print(f"{name}: {count}")
    for sample in result.samples:
        print(f"  {sample}")
    print(f"deleted: {result.deleted}" if args.apply else "dry run: nothing was changed")


def _describe(error: Exception) -> str:
    """An error as its kind and code only: a driver's message can quote the connection string."""
    code = getattr(error, "sqlstate", None)
    return f"{type(error).__name__} ({code})" if code else type(error).__name__


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="make the change (default: dry run)")
    parser.add_argument("--confirm-host", help="the database host, as the dry run prints it; required with --apply")
    parser.add_argument("--backup-dir", type=Path, default=DEFAULT_BACKUP_DIR)
    parser.add_argument("--restore", type=Path, help="a backup file to put back")
    try:
        asyncio.run(_main(parser.parse_args()))
    except Refused as refusal:
        sys.exit(f"REFUSED, nothing was changed: {refusal}")
    except Exception as error:  # noqa: BLE001 - the last boundary: a traceback could print the connection string
        sys.exit(
            f"STOPPED by an error: {_describe(error)}. Its message is withheld. A change is one transaction: "
            "do a dry run to see where things stand"
        )


if __name__ == "__main__":
    main()
