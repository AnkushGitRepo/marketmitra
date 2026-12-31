"""The screener SQL against a real Postgres: filters, the two write paths over time and the stale queue (#685).

Runs only against a throwaway Postgres: set SCREENER_TEST_DATABASE_URL to an
asyncpg URL whose schema is migrated to head. NEVER point it at a shared
database — the test truncates screener_metrics and company_master.
"""

import os

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.models import CompanyMasterORM, ScreenerMetricsORM
from app.services import screener_service as svc
from app.services.screener_rows import ScreenerIngestRow

URL = os.environ.get("SCREENER_TEST_DATABASE_URL")
pytestmark = [pytest.mark.skipif(not URL, reason="SCREENER_TEST_DATABASE_URL not set"), pytest.mark.asyncio]


@pytest.fixture
async def session():
    engine = create_async_engine(URL)
    async with engine.begin() as conn:
        await conn.execute(text("TRUNCATE screener_metrics, company_master CASCADE"))
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        s.add_all(
            [
                CompanyMasterORM(symbol="BIG", name="Big Ltd", is_sme=False),
                CompanyMasterORM(symbol="MID", name="Mid_Cap 100% Ltd", is_sme=False),
                CompanyMasterORM(symbol="TINY", name="TINY", is_sme=True),
            ]
        )
        await s.commit()
        yield s
    await engine.dispose()


async def _row(session: AsyncSession, symbol: str) -> ScreenerMetricsORM:
    query = select(ScreenerMetricsORM).where(ScreenerMetricsORM.symbol == symbol).execution_options(populate_existing=True)
    return (await session.execute(query)).scalar_one()


def _scrape(symbol: str, name: str, **values) -> dict:
    return ScreenerIngestRow(symbol=symbol, name=name, **values).model_dump(exclude_unset=True)


async def _symbols(session: AsyncSession, **filters) -> list[str]:
    rows, total = await svc.query_screener_page(session, filters)
    assert total >= len(rows)
    return [row.symbol for row, _ in rows]


async def test_filters_sorting_and_the_board(session):
    await svc.ingest_screener_metrics(
        session,
        [
            _scrape("BIG", "Big Ltd", market_cap=9000, roe=10, sector="IT"),
            _scrape("MID", "Mid_Cap 100% Ltd", market_cap=500, roe=30, sector="Banks"),
            _scrape("TINY", "Tiny Ltd", market_cap=20, roe=None),
        ],
    )
    assert await _symbols(session) == ["BIG", "MID"]
    assert await _symbols(session, board="all") == ["BIG", "MID", "TINY"]
    assert await _symbols(session, board="all", sort_by="roe", order="asc") == ["BIG", "MID", "TINY"]
    assert await _symbols(session, board="all", sort_by="roe", order="desc") == ["MID", "BIG", "TINY"]
    assert await _symbols(session, roe_min=10, roe_max=10) == ["BIG"]
    assert await _symbols(session, sector="Banks") == ["MID"]
    assert await _symbols(session, q="d_cap 100%") == ["MID"]
    assert await _symbols(session, q="b_g") == []


async def test_negative_net_worth_is_not_low_debt(session):
    await svc.ingest_screener_metrics(
        session,
        [
            _scrape("BIG", "Big Ltd", market_cap=9000, debt_to_equity=-4.5),
            _scrape("MID", "Mid_Cap 100% Ltd", market_cap=500, debt_to_equity=0.5),
            _scrape("TINY", "Tiny Ltd", market_cap=20, debt_to_equity=None),
        ],
    )
    assert await _symbols(session, board="all", debt_to_equity_max=1) == ["MID"]
    assert await _symbols(session, board="all", sort_by="debt_to_equity", order="asc") == ["MID", "BIG", "TINY"]


async def test_scrapes_and_quotes_merge_over_time(session):
    await svc.ingest_quotes(session, [{"symbol": "BIG", "current_price": 100, "pe": 20, "market_cap": 9000}])
    row = await _row(session, "BIG")
    assert (row.fetch_status, row.name, float(row.pe), row.pb) == ("quote_only", "Big Ltd", 20, None)

    # The scrape fills the gaps (pb) and the fundamentals, and leaves the quote's figures.
    await svc.ingest_screener_metrics(session, [_scrape("BIG", "Big Ltd", pe=99, pb=3, roe=15)])
    row = await _row(session, "BIG")
    assert (row.fetch_status, float(row.pe), float(row.pb), float(row.roe)) == ("ok", 20, 3, 15)

    # A later quote with no P/E means the company no longer has one; fundamentals stay.
    await svc.ingest_quotes(session, [{"symbol": "BIG", "current_price": 90, "market_cap": 8000}])
    row = await _row(session, "BIG")
    assert (row.pe, row.pb, float(row.roe), float(row.current_price), row.fetch_status) == (None, None, 15, 90, "ok")


async def test_one_batch_can_mix_rows_with_different_columns_and_ownership(session):
    await svc.ingest_quotes(
        session,
        [
            {"symbol": "BIG", "current_price": 100, "pe": 20},
            {"symbol": "TINY", "current_price": 50, "name": "Tiny Ltd"},
        ],
    )
    result = await svc.ingest_screener_metrics(
        session,
        [
            _scrape("BIG", "Big Ltd", pe=11, current_price=1),
            _scrape("MID", "Mid_Cap 100% Ltd", pe=12),
            _scrape("TINY", "TINY", pe=13, current_price=2, roe=12000),
        ],
    )
    assert result == {"ingested": 3}
    big, mid, tiny = [await _row(session, s) for s in ("BIG", "MID", "TINY")]
    assert (float(big.pe), float(big.current_price)) == (20, 100)
    assert float(mid.pe) == 12
    assert (tiny.name, float(tiny.pe), float(tiny.current_price), tiny.roe) == ("Tiny Ltd", 13, 50, None)


async def test_one_quote_batch_updates_each_row_by_what_it_carries(session):
    await svc.ingest_quotes(
        session,
        [{"symbol": s, "current_price": 10, "pe": 5, "market_cap": 100} for s in ("BIG", "MID", "TINY")],
    )
    result = await svc.ingest_quotes(
        session,
        [
            {"symbol": "BIG", "current_price": 11},
            {"symbol": "MID", "current_price": 12, "market_cap": 200},
            {"symbol": "TINY", "current_price": 13, "market_cap": 300},
            {"symbol": "GHOST", "current_price": 1},
        ],
    )
    assert result == {"ingested": 3, "skipped": 1}
    big, mid, tiny = [await _row(session, s) for s in ("BIG", "MID", "TINY")]
    assert (float(big.pe), float(big.market_cap), float(big.current_price)) == (5, 100, 11)
    assert (mid.pe, float(mid.market_cap)) == (None, 200)
    assert (float(tiny.pe), float(tiny.market_cap)) == (5, 300)


async def test_the_stale_queue_takes_never_scraped_first_then_the_bigger_company(session):
    await svc.ingest_quotes(
        session,
        [{"symbol": "BIG", "current_price": 1, "market_cap": 9000}, {"symbol": "MID", "current_price": 1, "market_cap": 500}],
    )
    assert [c["symbol"] for c in await svc.stale_symbols(session, 10)] == ["BIG", "MID", "TINY"]
    await svc.ingest_screener_metrics(session, [_scrape("BIG", "Big Ltd", roe=1)])
    assert [c["symbol"] for c in await svc.stale_symbols(session, 10)] == ["MID", "BIG", "TINY"]


async def test_stats_count_what_the_latest_price_run_covered_and_date_the_oldest_fundamentals(session):
    await svc.ingest_quotes(session, [{"symbol": s, "current_price": 1} for s in ("BIG", "MID")])
    await svc.ingest_screener_metrics(session, [_scrape("BIG", "Big Ltd", roe=1), _scrape("MID", "Mid_Cap 100% Ltd", roe=2)])
    await session.execute(text("UPDATE screener_metrics SET quote_updated_at = now() - interval '10 days', "
                               "fundamentals_updated_at = now() - interval '30 days' WHERE symbol = 'MID'"))
    await session.commit()

    stats = await svc.get_screener_stats(session, "all")
    assert (stats["with_quotes"], stats["quotes_current"]) == (2, 1)
    assert (stats["fundamentals_updated_at"] - stats["fundamentals_oldest_at"]).days >= 29


async def test_a_price_from_yesterdays_run_is_not_counted_as_current(session):
    await svc.ingest_quotes(session, [{"symbol": s, "current_price": 1} for s in ("BIG", "MID")])
    await session.execute(text("UPDATE screener_metrics SET quote_updated_at = now() - interval '24 hours' WHERE symbol = 'MID'"))
    await session.commit()

    stats = await svc.get_screener_stats(session, "all")
    assert (stats["with_quotes"], stats["quotes_current"]) == (2, 1)


async def test_one_page_carries_the_total_even_past_the_end(session):
    await svc.ingest_screener_metrics(session, [_scrape("BIG", "Big Ltd", market_cap=2), _scrape("MID", "Mid_Cap 100% Ltd", market_cap=1)])
    rows, total = await svc.query_screener_page(session, {"limit": 1})
    assert ([row.symbol for row, _ in rows], total) == (["BIG"], 2)
    assert await svc.query_screener_page(session, {"limit": 1, "offset": 5}) == ([], 2)
    assert await svc.query_screener_page(session, {"q": "nothing"}) == ([], 0)
