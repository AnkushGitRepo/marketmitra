"""get_price_history's period handling.

Previously, `/companies/{symbol}/prices?period=` ingested whatever range
first happened to trigger a cache fill for a company, and the read path
never filtered by period at all — every one of 1mo/6mo/1y/5y read back the
exact same unfiltered rows from Postgres, so the stock page's range tabs
only relabeled the chart's x-axis without ever changing the plotted series.
"""

from datetime import UTC, date, datetime, timedelta

import pytest

from app.db.models import CompanyORM, PriceHistoryPointORM
from app.services import fundamentals_service as svc


@pytest.fixture(autouse=True)
def _forget_price_misses():
    svc._price_misses.clear()
    yield
    svc._price_misses.clear()


class _Scalar:
    def __init__(self, value):
        self._value = value

    def scalar_one_or_none(self):
        return self._value


class _Scalars:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return iter(self._rows)


class _FakeSession:
    """Queues one canned result per `execute()` call, in order — the same
    convention `test_fundamentals_service.py` already uses."""

    def __init__(self, responses):
        self._responses = list(responses)

    async def execute(self, _stmt):
        return self._responses.pop(0)

    async def commit(self):
        pass


class _Recording(_FakeSession):
    """Keeps every statement, so a test can count the writes."""

    def __init__(self, responses):
        super().__init__(responses)
        self.statements: list = []

    async def execute(self, stmt):
        self.statements.append(stmt)
        return await super().execute(stmt)


@pytest.mark.parametrize(
    ("period", "expected_days_back"),
    [
        ("1mo", 30),
        ("6mo", 182),
        ("1y", 365),
        ("5y", 365 * 5),
    ],
)
def test_price_period_cutoff_maps_known_periods(period, expected_days_back):
    today = date(2026, 9, 27)
    assert svc.price_period_cutoff(period, today) == today - timedelta(days=expected_days_back)


def test_price_period_cutoff_falls_back_to_1y_for_an_unknown_period():
    today = date(2026, 9, 27)
    assert svc.price_period_cutoff("nonsense", today) == svc.price_period_cutoff("1y", today)


@pytest.mark.asyncio
async def test_get_price_history_ingests_at_full_width_regardless_of_requested_period(monkeypatch):
    """A caller asking for just '1mo' must not narrow what gets fetched
    from yfinance and cached — otherwise every other period reads back
    only that same narrow slice until the cache TTL next expires."""
    captured_period = {}

    async def fake_yfinance_history(nse_symbol, bse_code, period):
        captured_period["value"] = period
        return []

    monkeypatch.setattr(svc.tier2_yfinance, "get_price_history", fake_yfinance_history)

    company = CompanyORM(id=1, nse_symbol="HDFCBANK", name="HDFC Bank Limited")
    session = _FakeSession(
        [
            _Scalar(None),  # no cached row yet -> forces an ingest
            _Scalars([]),  # final filtered read, empty is fine for this test
        ]
    )

    await svc.get_price_history(session, company, period="1mo")

    assert captured_period["value"] == svc._PRICE_INGEST_PERIOD
    assert captured_period["value"] != "1mo"


@pytest.mark.asyncio
async def test_get_price_history_skips_ingest_when_cache_is_warm(monkeypatch):
    calls = []

    async def fake_yfinance_history(*_a, **_k):
        calls.append(1)
        return []

    monkeypatch.setattr(svc.tier2_yfinance, "get_price_history", fake_yfinance_history)

    company = CompanyORM(id=1, nse_symbol="HDFCBANK", name="HDFC Bank Limited")
    recent_point = PriceHistoryPointORM(
        id=1, company_id=1, exchange="NSE", trade_date=date.today(), fetched_at=datetime.now(UTC)
    )
    session = _FakeSession(
        [
            _Scalar(recent_point),  # cache is warm -> no ingest
            _Scalars([recent_point]),  # final filtered read
        ]
    )

    result = await svc.get_price_history(session, company, period="1y")

    assert calls == []
    assert result == ([recent_point], None)


@pytest.mark.asyncio
async def test_a_refetched_bar_replaces_the_whole_stored_bar(monkeypatch):
    """Yahoo re-adjusts history after splits and dividends; updating only close leaves it outside high/low."""
    from sqlalchemy.dialects import postgresql

    async def fake_history(*_args):
        return [{"trade_date": date(2026, 12, 1), "open": 10.0, "high": 11.0, "low": 9.0, "close": 10.5, "volume": 5}]

    monkeypatch.setattr(svc.tier2_yfinance, "get_price_history", fake_history)
    session = _Recording([_Scalar(None), None, _Scalars([])])
    await svc.get_price_history(session, CompanyORM(id=1, nse_symbol="ACME"), period="1y")

    upsert = str(session.statements[1].compile(dialect=postgresql.dialect()))
    update_part = upsert.split("DO UPDATE SET", 1)[1].replace(" ", "")
    for column in ("open", "high", "low", "close", "volume", "source_tier"):
        assert f"{column}=" in update_part, column


def _bar(day: date, close: float) -> dict:
    return {"trade_date": day, "open": close, "high": close, "low": close, "close": close, "volume": 1}


@pytest.mark.asyncio
async def test_a_five_year_history_is_written_in_one_statement(monkeypatch):
    """One statement per bar was ~1,240 round trips per symbol, and a page asking for 14 symbols took 16-36 s (#944)."""
    from sqlalchemy.dialects import postgresql

    first = date(2022, 1, 1)
    bars = [_bar(first + timedelta(days=i), 10.0) for i in range(1240)]

    async def fake_history(*_args):
        return bars

    monkeypatch.setattr(svc.tier2_yfinance, "get_price_history", fake_history)
    session = _Recording([_Scalar(None), None, _Scalars([])])
    await svc.get_price_history(session, CompanyORM(id=1, nse_symbol="ACME"), period="5y")

    assert len(session.statements) == 3  # latest row, one upsert, the read
    params = session.statements[1].compile(dialect=postgresql.dialect()).params
    assert len([name for name in params if name.startswith("trade_date")]) == 1240


@pytest.mark.asyncio
async def test_a_day_yahoo_repeats_is_written_once_with_its_last_values(monkeypatch):
    """Postgres rejects an upsert that touches the same row twice, which would fail the whole history."""
    from sqlalchemy.dialects import postgresql

    day = date(2026, 12, 1)

    async def fake_history(*_args):
        return [_bar(day, 10.0), _bar(day, 11.0)]

    monkeypatch.setattr(svc.tier2_yfinance, "get_price_history", fake_history)
    session = _Recording([_Scalar(None), None, _Scalars([])])
    await svc.get_price_history(session, CompanyORM(id=1, nse_symbol="ACME"), period="1y")

    params = session.statements[1].compile(dialect=postgresql.dialect()).params
    assert [value for name, value in params.items() if name.startswith("trade_date")] == [day]
    assert [value for name, value in params.items() if name.startswith("close")] == [11.0]


def _counting_history(monkeypatch, bars: list[dict]) -> list[int]:
    calls: list[int] = []

    async def fake_history(*_args):
        calls.append(1)
        return bars

    monkeypatch.setattr(svc.tier2_yfinance, "get_price_history", fake_history)
    return calls


def _stale_point(day: date) -> PriceHistoryPointORM:
    fetched = datetime.now(UTC) - timedelta(days=2)
    return PriceHistoryPointORM(id=1, company_id=1, exchange="NSE", trade_date=day, fetched_at=fetched)


@pytest.mark.asyncio
async def test_a_symbol_yahoo_has_nothing_for_is_not_fetched_again_at_once(monkeypatch):
    """Nothing is stored, so no `fetched_at` records the attempt: every request went back to Yahoo (#951)."""
    calls = _counting_history(monkeypatch, [])
    company = CompanyORM(id=1, nse_symbol="ACME")

    await svc.get_price_history(_FakeSession([_Scalar(None), _Scalars([])]), company)
    await svc.get_price_history(_FakeSession([_Scalar(None), _Scalars([])]), company)

    assert len(calls) == 1


@pytest.mark.asyncio
async def test_a_symbol_with_no_data_is_tried_again_after_the_retry_window(monkeypatch):
    calls = _counting_history(monkeypatch, [])
    company = CompanyORM(id=1, nse_symbol="ACME")

    await svc.get_price_history(_FakeSession([_Scalar(None), _Scalars([])]), company)
    svc._price_misses[1] -= svc._PRICE_MISS_RETRY
    await svc.get_price_history(_FakeSession([_Scalar(None), _Scalars([])]), company)

    assert len(calls) == 2


@pytest.mark.asyncio
async def test_a_stale_history_is_still_served_and_not_refetched_after_an_empty_answer(monkeypatch):
    calls = _counting_history(monkeypatch, [])
    company = CompanyORM(id=1, nse_symbol="ACME")
    stored = _stale_point(date.today() - timedelta(days=3))

    for _ in range(2):
        result = await svc.get_price_history(_FakeSession([_Scalar(stored), _Scalars([stored])]), company)
        assert result == ([stored], "not-updated")

    assert len(calls) == 1


@pytest.mark.asyncio
async def test_an_answer_older_than_the_stored_history_is_not_refetched_at_once(monkeypatch):
    """The newest stored bar keeps its old `fetched_at` when Yahoo's answer stops short of it."""
    today = date.today()
    calls = _counting_history(monkeypatch, [_bar(today - timedelta(days=400), 10.0)])
    company = CompanyORM(id=1, nse_symbol="ACME")
    stored = _stale_point(today - timedelta(days=3))

    await svc.get_price_history(_FakeSession([_Scalar(stored), None, _Scalars([stored])]), company)
    await svc.get_price_history(_FakeSession([_Scalar(stored), _Scalars([stored])]), company)

    assert len(calls) == 1


@pytest.mark.asyncio
async def test_a_good_answer_leaves_no_miss_behind(monkeypatch):
    """Freshness then rests on the stored `fetched_at` alone, so clearing the rows still forces a refetch."""
    calls = _counting_history(monkeypatch, [_bar(date.today(), 10.0)])
    company = CompanyORM(id=1, nse_symbol="ACME")

    for _ in range(2):
        await svc.get_price_history(_FakeSession([_Scalar(None), None, _Scalars([])]), company)

    assert len(calls) == 2
    assert svc._price_misses == {}


@pytest.mark.asyncio
async def test_a_deferred_read_serves_stored_rows_at_once_and_leaves_the_refresh_to_the_next_call(monkeypatch):
    """A rarely opened portfolio paid for Yahoo inside the page's 15 s read (#1069)."""
    calls = _counting_history(monkeypatch, [_bar(date.today(), 10.0)])
    company = CompanyORM(id=1, nse_symbol="ACME")
    stored = _stale_point(date.today() - timedelta(days=3))

    result = await svc.get_price_history(
        _FakeSession([_Scalar(stored), _Scalars([stored])]), company, defer_refresh=True
    )
    assert result == ([stored], "refresh-due")
    assert calls == [] and svc._price_misses == {}

    follow_up = await svc.get_price_history(_FakeSession([_Scalar(stored), None, _Scalars([])]), company)
    assert len(calls) == 1
    assert follow_up.state is None


@pytest.mark.asyncio
@pytest.mark.parametrize(("stored_age_days", "period"), [(None, "1mo"), (90, "1mo"), (11, "5y"), (90, "5y")])
async def test_a_deferred_read_still_fetches_when_nothing_recent_is_stored(monkeypatch, stored_age_days, period):
    """Old rows would leave the short ranges empty and drop the holding from them without a word."""
    calls = _counting_history(monkeypatch, [_bar(date.today(), 10.0)])
    stored = None if stored_age_days is None else _stale_point(datetime.now(UTC).date() - timedelta(days=stored_age_days))

    result = await svc.get_price_history(
        _FakeSession([_Scalar(stored), None, _Scalars([])]),
        CompanyORM(id=1, nse_symbol="ACME"),
        period=period,
        defer_refresh=True,
    )

    assert len(calls) == 1
    assert result.state is None


@pytest.mark.asyncio
async def test_rows_ten_days_old_are_still_recent_enough_to_show_first(monkeypatch):
    """Weekends and market holidays leave the newest bar several days behind."""
    calls = _counting_history(monkeypatch, [])
    stored = _stale_point(datetime.now(UTC).date() - timedelta(days=10))

    result = await svc.get_price_history(
        _FakeSession([_Scalar(stored), _Scalars([stored])]),
        CompanyORM(id=1, nse_symbol="ACME"),
        defer_refresh=True,
    )

    assert result.state == "refresh-due"
    assert calls == []


@pytest.mark.asyncio
async def test_a_deferred_read_after_an_empty_answer_says_the_rows_are_not_current_and_asks_for_nothing(monkeypatch):
    calls = _counting_history(monkeypatch, [])
    company = CompanyORM(id=1, nse_symbol="ACME")
    stored = _stale_point(date.today() - timedelta(days=3))
    svc._price_misses[1] = datetime.now(UTC)

    result = await svc.get_price_history(
        _FakeSession([_Scalar(stored), _Scalars([stored])]), company, defer_refresh=True
    )

    assert result == ([stored], "not-updated")
    assert calls == []


@pytest.mark.asyncio
async def test_current_rows_are_not_flagged_because_of_an_old_miss(monkeypatch):
    """Another instance may have refreshed the rows since this one's miss."""
    _counting_history(monkeypatch, [])
    fresh = PriceHistoryPointORM(
        id=1, company_id=1, exchange="NSE", trade_date=date.today(), fetched_at=datetime.now(UTC)
    )
    svc._price_misses[1] = datetime.now(UTC)

    result = await svc.get_price_history(
        _FakeSession([_Scalar(fresh), _Scalars([fresh])]), CompanyORM(id=1, nse_symbol="ACME"), defer_refresh=True
    )

    assert result.state is None


@pytest.mark.parametrize(
    ("query", "state", "deferred"),
    [("", None, False), ("?defer_refresh=true", "refresh-due", True)],
)
def test_the_route_defers_only_when_asked_and_reports_the_state_in_a_header(monkeypatch, query, state, deferred):
    """The body stays a plain list: API callers see no change."""
    from fastapi.testclient import TestClient

    from app.api import deps
    from app.api.routes import prices as route
    from app.main import app

    asked: list[bool] = []

    async def company(_symbol, _session):
        return CompanyORM(id=1, nse_symbol="ACME")

    async def history(_session, _company, period, defer_refresh):
        asked.append(defer_refresh)
        return svc.PriceHistory([], state)

    monkeypatch.setattr(route, "resolve_company", company)
    monkeypatch.setattr(svc, "get_price_history", history)
    app.dependency_overrides[deps.get_db] = lambda: None
    try:
        response = TestClient(app).get(f"/companies/ACME/prices{query}")
    finally:
        app.dependency_overrides.pop(deps.get_db)

    assert response.json() == []
    assert response.headers.get("x-history-state") == state
    assert asked == [deferred]
