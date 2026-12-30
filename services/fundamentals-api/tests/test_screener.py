"""Offline tests for the Screener feature (ADR 0025): the /screener route
shapes (service monkeypatched, same pattern as test_ipos.py) and
screener_service's pure row-mapping logic. No network, no real DB.
"""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.api import deps
from app.main import app
from app.services import screener_service as svc


@pytest.fixture
def client():
    async def fake_get_db():
        yield None

    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _fake_row(**overrides):
    base = {
        "symbol": "TESTA",
        "name": "Test Alpha Ltd",
        "sector": "Information Technology",
        "industry": "IT Services",
        "market_cap": 5000.0,
        "current_price": 100.0,
        "pe": 15.0,
        "book_value": 50.0,
        "pb": 2.0,
        "dividend_yield": 1.5,
        "roce": 20.0,
        "roe": 18.0,
        "face_value": 10.0,
        "debt_to_equity": 0.1,
        "sales_growth_3y_cagr": 0.12,
        "profit_growth_3y_cagr": 0.15,
        "fetch_status": "ok",
        "source_tier": "tier3_screener_bulk",
        "fetched_at": datetime(2026, 9, 13, 2, 0, tzinfo=UTC),
    }
    base.update(overrides)
    return type("Row", (), base)()  # attribute access, like an ORM row


def test_get_screener_route_shape(client, monkeypatch):
    seen = {}

    async def fake_query(session, filters):
        seen.update(filters)
        return [(_fake_row(), False)]

    async def fake_count(session, filters):
        return 137

    monkeypatch.setattr("app.api.routes.screener.svc.query_screener_metrics", fake_query)
    monkeypatch.setattr("app.api.routes.screener.svc.count_screener_metrics", fake_count)
    res = client.get("/screener?pe_max=20&sector=Information+Technology&q=tcs&offset=50&limit=25")
    assert res.status_code == 200
    assert res.headers["x-total-count"] == "137"
    assert (seen["q"], seen["offset"], seen["limit"]) == ("tcs", 50, 25)
    body = res.json()
    assert body[0]["symbol"] == "TESTA"
    assert body[0]["pe"] == 15.0
    assert body[0]["fetch_status"] == "ok"


def test_get_screener_facets_route_shape(client, monkeypatch):
    seen = {}

    async def fake_facets(session, sector=None, board="mainboard"):
        seen["sector"] = sector
        return {"sectors": ["Banking", "Information Technology"], "industries": ["IT Services"]}

    monkeypatch.setattr("app.api.routes.screener.svc.get_screener_facets", fake_facets)
    res = client.get("/screener/facets?sector=Information+Technology")
    assert res.status_code == 200
    assert res.json()["industries"] == ["IT Services"]
    assert seen["sector"] == "Information Technology"


def test_screener_ingest_requires_token(client):
    # screener_ingest_token is unset in tests -> 503
    assert client.post("/screener/ingest", json={"rows": []}).status_code == 503


def test_screener_ingest_token_matrix(client, monkeypatch):
    monkeypatch.setattr("app.api.routes.screener._settings.screener_ingest_token", "s3cret")

    async def fake_ingest(session, rows):
        return {"ingested": len(rows)}

    monkeypatch.setattr("app.api.routes.screener.svc.ingest_screener_metrics", fake_ingest)

    assert client.post("/screener/ingest", json={"rows": []}).status_code == 401
    assert client.post(
        "/screener/ingest", json={"rows": []}, headers={"Authorization": "Bearer nope"}
    ).status_code == 401
    ok = client.post(
        "/screener/ingest",
        json={"rows": [{"symbol": "x", "name": "X"}]},
        headers={"Authorization": "Bearer s3cret"},
    )
    assert ok.status_code == 200
    assert ok.json()["ingested"] == 1


class TestRowToValues:
    def test_uppercases_symbol_and_fills_defaults(self):
        values = svc._row_to_values({"symbol": "testa", "name": "Test Alpha", "pe": 15.0})
        assert values["symbol"] == "TESTA"
        assert values["fetch_status"] == "ok"
        assert values["source_tier"] == "tier3_screener_bulk"
        assert values["pe"] == 15.0

    def test_drops_rows_without_symbol_or_name(self):
        assert svc._row_to_values({"name": "No Symbol"}) is None
        assert svc._row_to_values({"symbol": "NONAME"}) is None

    def test_ignores_unknown_keys(self):
        values = svc._row_to_values({"symbol": "TESTA", "name": "Test Alpha", "made_up_field": 1})
        assert "made_up_field" not in values


def test_quotes_and_stale_require_token(client):
    assert client.post("/screener/quotes", json={"rows": []}).status_code == 503
    assert client.get("/screener/stale").status_code == 503


def test_quotes_and_stale_token_matrix(client, monkeypatch):
    monkeypatch.setattr("app.api.routes.screener._settings.screener_ingest_token", "s3cret")
    seen = {}

    async def fake_quotes(session, rows):
        seen["rows"] = rows
        return {"ingested": len(rows), "skipped": 0}

    async def fake_stale(session, limit):
        seen["limit"] = limit
        return [{"symbol": "TCS", "name": "Tata Consultancy Services Limited"}]

    monkeypatch.setattr("app.api.routes.screener.svc.ingest_quotes", fake_quotes)
    monkeypatch.setattr("app.api.routes.screener.svc.stale_symbols", fake_stale)
    auth = {"Authorization": "Bearer s3cret"}

    assert client.post("/screener/quotes", json={"rows": []}).status_code == 401
    assert client.get("/screener/stale", headers={"Authorization": "Bearer nope"}).status_code == 401

    ok = client.post("/screener/quotes", json={"rows": [{"symbol": "TCS", "pe": 25}]}, headers=auth)
    assert ok.status_code == 200 and ok.json()["ingested"] == 1
    stale = client.get("/screener/stale?limit=50", headers=auth)
    assert stale.json()[0]["symbol"] == "TCS" and seen["limit"] == 50


def test_stale_limit_is_bounded(client, monkeypatch):
    monkeypatch.setattr("app.api.routes.screener._settings.screener_ingest_token", "s3cret")
    response = client.get("/screener/stale?limit=999999", headers={"Authorization": "Bearer s3cret"})
    assert response.status_code == 422


def test_fundamentals_ingest_stamps_freshness():
    values = svc._row_to_values({"symbol": "tcs", "name": "TCS", "roe": 50})
    assert values["symbol"] == "TCS"
    assert values["fundamentals_updated_at"] == values["fetched_at"]


def test_sort_by_is_allow_listed():
    from app.db.models import ScreenerMetricsORM

    clause = svc._order_by({"sort_by": "roe", "order": "asc"})[0]
    assert "roe" in str(clause) and "ASC" in str(clause) and "NULLS LAST" in str(clause)
    # Unknown / injected column names fall back to the market-cap default.
    fallback = svc._order_by({"sort_by": "symbol; DROP TABLE x"})
    assert str(fallback[0]) == str(ScreenerMetricsORM.market_cap.desc().nullslast())


def _where(filters: dict) -> str:
    from sqlalchemy import select
    from sqlalchemy.dialects import postgresql

    from app.db.models import ScreenerMetricsORM

    stmt = svc._apply_range_filters(select(ScreenerMetricsORM.symbol), filters)
    return str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


@pytest.mark.parametrize("field", ["debt_to_equity", "pb"])
def test_an_at_most_filter_leaves_out_negative_net_worth(field):
    # A negative ratio here means negative equity, not "little debt" or "cheap" (#883).
    shown = "END" if field == "pb" else f"screener_metrics.{field}"  # pb is filtered as shown (#911)
    assert f"{shown} >= 0" in _where({f"{field}_max": 1})


def test_a_negative_minimum_still_asks_for_negative_ratios():
    assert ">= 0" not in _where({"debt_to_equity_max": 1, "debt_to_equity_min": -100})
    assert ">= 0" not in _where({"roe_max": 1})


@pytest.mark.parametrize("field", ["debt_to_equity", "pb"])
def test_ascending_sort_puts_negative_net_worth_after_real_values(field):
    clauses = [str(c) for c in svc._order_by({"sort_by": field, "order": "asc"})]
    shown = "END" if field == "pb" else f"screener_metrics.{field}"
    assert f"{shown} < " in clauses[0]
    assert clauses[1].endswith(f"{shown} ASC NULLS LAST")


@pytest.mark.parametrize(
    ("book_value", "pb", "shown"),
    [(-0.44, 140.8, None), (0, 3.0, None), (-5, -2.0, -2.0), (50, 3.0, 3.0), (None, 3.0, 3.0), (-1, None, None)],
)
def test_a_positive_pb_is_blank_when_book_value_is_not_positive(book_value, pb, shown):
    # P/B comes from the daily quote and book value from the slower scrape, so they can disagree (#911).
    assert svc.shown_pb(book_value, pb) == shown


@pytest.mark.parametrize("filters", [{"pb_min": 1}, {"pb_max": 200}])
def test_pb_filters_judge_the_figure_that_is_shown(filters):
    where = _where(filters)
    assert "screener_metrics.book_value <= 0" in where and "screener_metrics.pb > 0" in where


@pytest.mark.parametrize("order", ["asc", "desc"])
def test_pb_sort_uses_the_figure_that_is_shown(order):
    clauses = [str(c) for c in svc._order_by({"sort_by": "pb", "order": order})]
    assert any("screener_metrics.book_value" in c and "NULLS LAST" in c for c in clauses)


def test_the_reply_blanks_a_pb_that_contradicts_book_value():
    from datetime import UTC, datetime

    from app.api.routes.screener import _to_out
    from app.db.models import ScreenerMetricsORM

    row = ScreenerMetricsORM(
        symbol="AQYLON", name="Aqylon", book_value=-0.44, pb=140.8,
        fetch_status="ok", source_tier="t", fetched_at=datetime.now(tz=UTC),
    )
    out = _to_out(row)
    assert (out.book_value, out.pb) == (-0.44, None)


def test_stats_route_shape(client, monkeypatch):
    async def fake_stats(session, board="mainboard"):
        return {"universe": 2400, "with_quotes": 2300, "with_fundamentals": 400,
                "quotes_updated_at": None, "fundamentals_updated_at": None}

    monkeypatch.setattr("app.api.routes.screener.svc.get_screener_stats", fake_stats)
    body = client.get("/screener/stats").json()
    assert body["with_fundamentals"] == 400


def test_offset_and_limit_are_bounded(client):
    assert client.get("/screener?offset=-1").status_code == 422
    assert client.get("/screener?limit=501").status_code == 422


def test_like_pattern_escapes_wildcards():
    assert svc._escape_like("50%_off\\") == "50\\%\\_off\\\\"


class _RecordingSession:
    """Stands in for an AsyncSession: answers the company-name lookup and records every statement."""

    def __init__(self, names, sme=()):
        self._names = names
        self._sme = set(sme)
        self.statements = []

    async def execute(self, statement):
        self.statements.append(statement)

        class _Result:
            def __init__(self, rows):
                self._rows = rows

            def all(self):
                return self._rows

        return _Result([(sym, name, sym in self._sme) for sym, name in self._names.items()])

    async def commit(self):
        return None


def _upserts(session):
    from sqlalchemy.dialects import postgresql

    sqls = [str(s.compile(dialect=postgresql.dialect())) for s in session.statements]
    return [q for q in sqls if "INSERT INTO screener_metrics" in q]


@pytest.mark.asyncio
async def test_ingest_quotes_clears_a_pe_that_the_quote_no_longer_has():
    """A company that turns loss-making has no positive P/E any more: the stored one must go, not stay at 12."""
    session = _RecordingSession({"ACME": "Acme Ltd"})
    result = await svc.ingest_quotes(session, [{"symbol": "ACME", "current_price": 100.0, "market_cap": 5000.0}])
    assert result["ingested"] == 1
    (upsert,) = _upserts(session)
    update_part = upsert.split("DO UPDATE SET", 1)[1]
    compact = update_part.replace(" ", "")
    for field in ("pe", "pb", "dividend_yield"):
        assert f"{field}=" in compact, field


@pytest.mark.asyncio
async def test_ingest_quotes_keeps_a_stored_market_cap_when_the_quote_lacks_one():
    """Market cap is a transient feed gap more often than a real change, so a missing one never wipes the stored figure."""
    session = _RecordingSession({"ACME": "Acme Ltd"})
    await svc.ingest_quotes(session, [{"symbol": "ACME", "current_price": 100.0, "pe": 12.0}])
    (upsert,) = _upserts(session)
    update_part = upsert.split("DO UPDATE SET", 1)[1].replace(" ", "")
    assert "market_cap=" not in update_part
    assert "pe=" in update_part


def _cleared_fields(upsert):
    update_part = upsert.split("DO UPDATE SET", 1)[1].replace(" ", "")
    return [f for f in ("pe", "pb", "dividend_yield") if f"{f}=" in update_part]


@pytest.mark.asyncio
async def test_ingest_quotes_price_only_quote_leaves_stored_valuations_alone():
    """A quote with no valuation at all says nothing about P/E, P/B or yield (#766)."""
    session = _RecordingSession({"ACME": "Acme Ltd"})
    await svc.ingest_quotes(session, [{"symbol": "ACME", "current_price": 100.0}])
    (upsert,) = _upserts(session)
    assert _cleared_fields(upsert) == []


@pytest.mark.asyncio
async def test_ingest_quotes_never_clears_an_sme_valuation():
    """SME valuations come from the Screener.in scrape, so a partial Yahoo quote cannot retire them (#766)."""
    session = _RecordingSession({"TINY": "Tiny Ltd"}, sme={"TINY"})
    await svc.ingest_quotes(session, [{"symbol": "TINY", "current_price": 50.0, "dividend_yield": 1.0}])
    (upsert,) = _upserts(session)
    assert _cleared_fields(upsert) == ["dividend_yield"]  # the value the quote did carry
