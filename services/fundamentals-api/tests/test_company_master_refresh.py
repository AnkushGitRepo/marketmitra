"""Tests for #684: add-only company master refresh, orphan logging, no bundled fallback."""

from __future__ import annotations

import logging
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.ingestion import company_master
from app.services import search_service


@pytest.mark.asyncio
async def test_fetch_equity_list_refuses_bundled_when_disallowed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(company_master, "_fetch_text", AsyncMock(return_value=None))
    bundled_spy = MagicMock(return_value="SYMBOL,NAME OF COMPANY\nTCS,Tata\n")
    monkeypatch.setattr(company_master, "_bundled_text", bundled_spy)

    rows = await company_master.fetch_equity_list(allow_bundled=False)

    assert rows == []
    bundled_spy.assert_not_called()


@pytest.mark.asyncio
async def test_refresh_company_master_is_add_only_and_logs_orphans(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    live = [{"symbol": f"SYM{i}", "name": f"Co {i}", "is_sme": False} for i in range(2005)]
    fetch_mock = AsyncMock(return_value=live)
    monkeypatch.setattr(search_service, "fetch_equity_list", fetch_mock)

    orphan_result = MagicMock()
    orphan_result.scalars.return_value.all.return_value = ["OLDCO", "DELISTED"]

    executed_sql: list[str] = []

    async def fake_execute(stmt):
        executed_sql.append(str(stmt))
        if "SELECT" in str(stmt).upper():
            return orphan_result
        return MagicMock()

    session = MagicMock()
    session.execute = AsyncMock(side_effect=fake_execute)
    session.commit = AsyncMock()

    with caplog.at_level(logging.WARNING, logger="fundamentals.search"):
        count = await search_service.refresh_company_master(session)

    assert count == 2005
    fetch_mock.assert_awaited_once_with(allow_bundled=False)
    assert all("DELETE" not in sql.upper() for sql in executed_sql)
    assert "2 orphan symbol(s)" in caplog.text
    assert "DELISTED" in caplog.text
    assert "OLDCO" in caplog.text
