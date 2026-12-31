"""The #976 cleanup script against a real Postgres: what it deletes, what it keeps, its refusals and its restore.

Runs only against a throwaway Postgres: set CLEANUP_TEST_DATABASE_URL to an asyncpg URL whose schema is migrated to
head. NEVER point it at a shared database — the test truncates companies and everything that hangs off them.
"""

import json
import os
import sys
from datetime import UTC, date, datetime

import asyncpg
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import cleanup_interim_balance_sheets as cleanup

URL = os.environ.get("CLEANUP_TEST_DATABASE_URL", "").replace("postgresql+asyncpg://", "postgresql://")
pytestmark = [pytest.mark.skipif(not URL, reason="CLEANUP_TEST_DATABASE_URL not set"), pytest.mark.asyncio]

OLD = datetime(2026, 11, 1, tzinfo=UTC)
NEW = datetime(2026, 12, 31, tzinfo=UTC)
MAR = date(2026, 3, 31)
SEP = date(2026, 9, 30)


@pytest.fixture
async def conn():
    connection = await asyncpg.connect(URL)
    await connection.execute("TRUNCATE companies CASCADE")
    yield connection
    await connection.close()


async def _company(conn, symbol: str) -> int:
    return await conn.fetchval("INSERT INTO companies (nse_symbol, name) VALUES ($1, $1) RETURNING id", symbol)


async def _item(conn, company, statement, period_type, period_end, label="Borrowings", value=10, fetched=OLD,
                tier="tier3_screener") -> int:
    return await conn.fetchval(
        "INSERT INTO financial_line_items (company_id, statement_type, period_type, period_end, label, value, unit,"
        " source_tier, fetched_at) VALUES ($1,$2,$3,$4,$5,$6,'INR_CR',$7,$8) RETURNING id",
        company, statement, period_type, period_end, label, value, tier, fetched,
    )


async def _march_year_end(conn, symbol="AAA") -> tuple[int, int, int]:
    """A March company with a half-year balance stored both ways. Returns (company, stale id, year-end id)."""
    company = await _company(conn, symbol)
    await _item(conn, company, "profit_and_loss", "annual", MAR, "Sales")
    year_end = await _item(conn, company, "balance_sheet", "annual", MAR, fetched=NEW)
    stale = await _item(conn, company, "balance_sheet", "annual", SEP)
    await _item(conn, company, "balance_sheet", "quarterly", SEP, fetched=NEW)
    return company, stale, year_end


async def _rows(conn) -> list[tuple]:
    records = await conn.fetch("SELECT * FROM financial_line_items ORDER BY id")
    return [tuple(r.values()) for r in records]


async def test_dry_run_changes_nothing_and_writes_no_backup(conn, tmp_path):
    await _march_year_end(conn)
    before = await _rows(conn)
    result = await cleanup.run_cleanup(conn, apply=False, backup_dir=tmp_path)
    assert result.counts["delete"] == 1
    assert result.deleted == 0
    assert await _rows(conn) == before
    assert list(tmp_path.iterdir()) == []


async def test_apply_deletes_only_the_replaced_interim_row_then_restore_puts_it_back(conn, tmp_path):
    _, stale, _ = await _march_year_end(conn)
    before = await _rows(conn)
    result = await cleanup.run_cleanup(conn, apply=True, backup_dir=tmp_path)
    assert result.deleted == 1
    assert [r[0] for r in await _rows(conn)] == [r[0] for r in before if r[0] != stale]
    assert [row["id"] for row in json.loads(result.backup.read_text())["rows"]] == [stale]
    assert result.backup.stat().st_mode & 0o777 == 0o600

    again = await cleanup.run_cleanup(conn, apply=True, backup_dir=tmp_path)
    assert again.deleted == 0
    assert again.backup is None

    assert (await cleanup.run_restore(conn, result.backup, apply=False)).restored == 0
    assert (await cleanup.run_restore(conn, result.backup, apply=True)).restored == 1
    assert await _rows(conn) == before
    assert (await cleanup.run_restore(conn, result.backup, apply=True)).restored == 0


async def test_real_year_ends_and_unconfirmed_rows_are_kept(conn, tmp_path):
    await _march_year_end(conn)
    # A quarterly twin of a date the P&L calls a year end: the stored P&L was behind when the page was read.
    company = await _company(conn, "BBB")
    await _item(conn, company, "profit_and_loss", "annual", MAR, "Sales")
    await _item(conn, company, "balance_sheet", "annual", MAR)
    await _item(conn, company, "balance_sheet", "quarterly", MAR, fetched=NEW)
    # Same month as the last year end, with no P&L column yet.
    company = await _company(conn, "CCC")
    await _item(conn, company, "profit_and_loss", "annual", date(2025, 3, 31), "Sales")
    await _item(conn, company, "balance_sheet", "annual", MAR)
    await _item(conn, company, "balance_sheet", "quarterly", MAR, fetched=NEW)
    # No P&L stored at all.
    company = await _company(conn, "DDD")
    await _item(conn, company, "balance_sheet", "annual", SEP)
    await _item(conn, company, "balance_sheet", "quarterly", SEP, fetched=NEW)
    # Interim-looking, but not re-scraped yet, and a row from another source.
    company = await _company(conn, "EEE")
    await _item(conn, company, "profit_and_loss", "annual", MAR, "Sales")
    await _item(conn, company, "balance_sheet", "annual", SEP)
    await _item(conn, company, "balance_sheet", "annual", SEP, "Total Debt", tier="tier2_yfinance")

    result = await cleanup.run_cleanup(conn, apply=True, backup_dir=tmp_path)
    assert result.deleted == 1
    assert result.counts == {
        "delete": 1,
        "kept_year_end": 2,
        "kept_no_pnl": 1,
        "kept_no_replacement": 1,
        "kept_replacement_older": 0,
    }


async def test_a_part_year_from_a_filing_does_not_move_the_year_end(conn, tmp_path):
    company = await _company(conn, "AAA")
    await _item(conn, company, "profit_and_loss", "annual", date(2025, 3, 31), "Sales")
    await _item(conn, company, "profit_and_loss", "irregular", date(2025, 9, 30), "Sales", tier="tier1_nse_bse")
    # A real year end the stored P&L has not reached yet.
    await _item(conn, company, "balance_sheet", "annual", MAR)
    await _item(conn, company, "balance_sheet", "quarterly", MAR, fetched=NEW)
    result = await cleanup.run_cleanup(conn, apply=False, backup_dir=tmp_path)
    assert (result.counts["delete"], result.counts["kept_year_end"]) == (0, 1)


async def test_apply_refuses_when_the_fixed_parser_has_written_nothing(conn, tmp_path):
    company = await _company(conn, "AAA")
    await _item(conn, company, "balance_sheet", "annual", SEP)
    with pytest.raises(cleanup.Refused, match="quarterly"):
        await cleanup.run_cleanup(conn, apply=True, backup_dir=tmp_path)
    assert len(await _rows(conn)) == 1


async def test_apply_refuses_when_an_annual_row_is_newer_than_its_quarterly_twin(conn, tmp_path):
    await _march_year_end(conn)
    company = await _company(conn, "BBB")
    await _item(conn, company, "profit_and_loss", "annual", MAR, "Sales")
    await _item(conn, company, "balance_sheet", "annual", SEP, fetched=NEW)
    await _item(conn, company, "balance_sheet", "quarterly", SEP, fetched=OLD)
    before = await _rows(conn)
    with pytest.raises(cleanup.Refused, match="old parser"):
        await cleanup.run_cleanup(conn, apply=True, backup_dir=tmp_path)
    assert await _rows(conn) == before


async def test_nothing_is_deleted_when_the_backup_cannot_be_written(conn, tmp_path):
    await _march_year_end(conn)
    before = await _rows(conn)
    not_a_directory = tmp_path / "file"
    not_a_directory.write_text("x")
    with pytest.raises(OSError):
        await cleanup.run_cleanup(conn, apply=True, backup_dir=not_a_directory)
    assert await _rows(conn) == before
