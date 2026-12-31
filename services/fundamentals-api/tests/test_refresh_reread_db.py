"""Real-SQL test: the request that refreshes a stale cache answers with what it has just written (#950).

The staleness check loads rows into the session, and `expire_on_commit=False` keeps them there, so without
`populate_existing` the read after the upsert hands back the old values. A fake session cannot show that.

Runs only against a throwaway Postgres: set REFRESH_TEST_DATABASE_URL to an asyncpg URL whose schema is migrated to
head. NEVER point it at a shared database: the test deletes the company it creates, and everything cascades from it.
"""

import os
from datetime import UTC, date, datetime, timedelta

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.models import (
    CompanyAnnouncementORM,
    CompanyORM,
    FinancialLineItemORM,
    PriceHistoryPointORM,
    ShareholdingEntryORM,
)
from app.schemas import PeriodType, StatementType
from app.services import fundamentals_service as svc

URL = os.environ.get("REFRESH_TEST_DATABASE_URL")
pytestmark = [
    pytest.mark.skipif(not URL, reason="REFRESH_TEST_DATABASE_URL not set"),
    pytest.mark.asyncio(loop_scope="module"),
]
SYMBOL = "ZZTESTREREAD"
YESTERDAY = datetime.now(UTC).date() - timedelta(days=1)
QUARTER_END = date(2026, 9, 30)


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def sessions():
    engine = create_async_engine(URL)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest_asyncio.fixture(loop_scope="module")
async def company(sessions):
    """A company of its own per test, committed, so the call under test can use a fresh session like a request does."""
    delete = text("DELETE FROM companies WHERE nse_symbol = :s")
    async with sessions() as s:
        await s.execute(delete, {"s": SYMBOL})
        row = CompanyORM(nse_symbol=SYMBOL, name="Test Reread Ltd", sector="Energy")
        s.add(row)
        await s.commit()
    yield row
    async with sessions() as s:
        await s.execute(delete, {"s": SYMBOL})
        await s.commit()


def _long_ago() -> datetime:
    return datetime.now(UTC) - timedelta(days=30)


async def _seed(sessions, *rows) -> None:
    async with sessions() as s:
        s.add_all(rows)
        await s.commit()


def _returns(value):
    async def fake(*_args, **_kwargs):
        return value

    return fake


def _line(company, label: str, value: int, source_tier: str) -> FinancialLineItemORM:
    return FinancialLineItemORM(
        company_id=company.id, statement_type=StatementType.BALANCE_SHEET.value, period_type=PeriodType.ANNUAL.value,
        period_end=QUARTER_END, label=label, value=value, source_tier=source_tier, fetched_at=_long_ago(),
    )


async def test_price_history_returns_the_refetched_newest_bar(sessions, company, monkeypatch):
    await _seed(sessions, PriceHistoryPointORM(
        company_id=company.id, exchange="NSE", trade_date=YESTERDAY, close=2, source_tier="tier2_yfinance",
        fetched_at=_long_ago(),
    ))
    bar = {"trade_date": YESTERDAY, "open": 6, "high": 6, "low": 6, "close": 6, "volume": 1}
    monkeypatch.setattr(svc.tier2_yfinance, "get_price_history", _returns([bar]))

    async with sessions() as s:
        points, _state = await svc.get_price_history(s, company, period="1mo")

    assert [float(p.close) for p in points] == [6.0]
    assert points[0].fetched_at > _long_ago() + timedelta(days=1)


async def test_shareholding_returns_the_refetched_percentage(sessions, company, monkeypatch):
    await _seed(sessions, ShareholdingEntryORM(
        company_id=company.id, category="Promoters", percentage=40, quarter_end=QUARTER_END,
        source_tier="tier3_screener", fetched_at=_long_ago(),
    ))
    entry = {"category": "Promoters", "percentage": 55, "quarter_end": QUARTER_END}
    monkeypatch.setattr(svc.tier1_nse_bse, "get_shareholding_pattern", _returns([entry]))

    async with sessions() as s:
        entries = await svc.get_shareholding(s, company)

    assert [float(e.percentage) for e in entries] == [55.0]


async def test_a_financial_statement_returns_the_refetched_values(sessions, company, monkeypatch):
    await _seed(sessions, _line(company, "Borrowings", 100, "tier3_screener"))
    item = {"label": "Borrowings", "period_type": PeriodType.ANNUAL, "period_end": QUARTER_END, "value": 200}
    monkeypatch.setattr(svc.filing_discovery, "discover_latest_financial_filing", _returns(None))
    monkeypatch.setattr(svc.tier3, "fetch_financial_statement", _returns([item]))
    monkeypatch.setattr(svc, "_enterprise_data", _returns(None))

    async with sessions() as s:
        items = await svc.get_financial_statement(s, company, StatementType.BALANCE_SHEET)

    assert [float(i.value) for i in items] == [200.0]


async def test_the_balance_sheet_returns_the_refetched_yahoo_debt(sessions, company, monkeypatch):
    label = svc.yahoo_enterprise.DEBT_LABEL
    screener = _line(company, "Borrowings", 100, "tier3_screener")
    screener.fetched_at = datetime.now(UTC)  # the base statement is fresh; only Yahoo's row is stale
    await _seed(sessions, screener, _line(company, label, 300, "tier2_yfinance"))
    row = {"label": label, "period_type": PeriodType.ANNUAL, "period_end": QUARTER_END, "value": 400}
    monkeypatch.setattr(svc, "_enterprise_data", _returns({"balance_sheet": {}}))
    monkeypatch.setattr(svc.yahoo_enterprise, "balance_sheet_items", lambda _sheet: [row])

    async with sessions() as s:
        items = await svc.get_financial_statement(s, company, StatementType.BALANCE_SHEET)

    assert {i.label: float(i.value) for i in items} == {"Borrowings": 100.0, label: 400.0}


async def test_announcements_return_the_new_fetch_time(sessions, company, monkeypatch):
    stored = {"announced_on": QUARTER_END, "title": "Results", "summary": None, "category": "other",
              "url": "https://example.test/ann/results.pdf"}
    await _seed(sessions, CompanyAnnouncementORM(
        company_id=company.id, source_tier="tier3_screener", fetched_at=_long_ago(), **stored,
    ))
    monkeypatch.setattr(svc.tier3, "fetch_announcements", _returns([stored]))

    async with sessions() as s:
        rows = await svc.get_announcements(s, company)

    assert rows[0].fetched_at > _long_ago() + timedelta(days=1)


async def test_an_old_filed_row_does_not_force_a_refetch_on_every_request(sessions, company, monkeypatch):
    filed = _line(company, "Net Cash from Operating Activities", 100, "tier1_nse_bse")
    filed.statement_type, filed.period_type = StatementType.CASH_FLOW.value, PeriodType.IRREGULAR.value
    year = _line(company, "Cash from Operating Activity", 200, "tier3_screener")
    year.statement_type, year.period_end = StatementType.CASH_FLOW.value, date(2026, 3, 31)
    year.fetched_at = datetime.now(UTC)
    await _seed(sessions, filed, year)

    async def refetch(*_args, **_kwargs):
        raise AssertionError("the statement was refreshed although it had just been read")

    monkeypatch.setattr(svc.filing_discovery, "discover_latest_financial_filing", refetch)
    monkeypatch.setattr(svc.tier3, "fetch_financial_statement", refetch)

    async with sessions() as s:
        items = await svc.get_financial_statement(s, company, StatementType.CASH_FLOW)

    assert len(items) == 2
