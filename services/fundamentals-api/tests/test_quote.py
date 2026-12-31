"""Offline tests for GET /quote and the ingestion.quotes helpers — NSE/BSE
calls are monkeypatched, nothing hits the network. BSE is the only source here (ADR 0126) and needs a bse_code;
without one there is no price at all — never a yfinance call (ADR 0024).
"""

import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.api import deps
from app.ingestion import quotes, tier1_nse_bse
from app.main import app


@pytest.fixture(autouse=True)
def _clear_quote_cache():
    quotes._clear_cache()
    yield
    quotes._clear_cache()


@pytest.fixture
def client():
    async def fake_get_db():
        yield None

    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _fake_bse_quote(**overrides):
    base = {
        "last_price": 1400.0,
        "prev_close": 1350.0,
        "day_high": 1420.0,
        "day_low": 1390.0,
        "week52_high": 1600.0,
        "week52_low": 1100.0,
    }
    base.update(overrides)
    return base


def _serve(monkeypatch, quote, code: str | None = "500325") -> list[str]:
    """Stubs BSE to answer `quote` (a dict, or a function of the code) and every symbol to have `code`."""
    calls: list[str] = []

    async def fake_bse(bse_code: str) -> dict:
        calls.append(bse_code)
        return quote(bse_code) if callable(quote) else quote

    async def fake_bse_code(symbol: str, session) -> str | None:
        return f"{code}-{symbol}" if code else None

    monkeypatch.setattr(quotes.tier1_nse_bse, "get_bse_quote", fake_bse)
    monkeypatch.setattr(quotes, "_get_bse_code", fake_bse_code)
    return calls


def test_quote_batch_shapes_and_change_pct(client, monkeypatch):
    calls = _serve(monkeypatch, _fake_bse_quote())

    response = client.get("/quote", params={"symbols": "RELIANCE,TCS"})
    assert response.status_code == 200
    body = response.json()
    assert [q["symbol"] for q in body] == ["RELIANCE", "TCS"]
    assert calls == ["500325-RELIANCE", "500325-TCS"]

    first = body[0]
    assert first["price"] == "1400.0"
    assert first["prev_close"] == "1350.0"
    # (1400 - 1350) / 1350 * 100
    assert first["change_pct"].startswith("3.7037")
    assert first["week52_high"] == "1600.0"
    assert first["week52_low"] == "1100.0"
    assert first["source_tier"] == "tier1_nse_bse"
    assert first["as_of"] is None


def test_quote_returns_nothing_without_a_bse_code(client, monkeypatch):
    calls = _serve(monkeypatch, _fake_bse_quote(), code=None)

    response = client.get("/quote", params={"symbols": "RELIANCE"})
    assert response.status_code == 200
    assert response.json() == []
    assert calls == []


def test_quotes_module_has_no_yfinance_dependency():
    import ast
    import inspect

    source = inspect.getsource(quotes)
    tree = ast.parse(source)
    imported_names = {
        alias.name
        for node in ast.walk(tree)
        if isinstance(node, (ast.Import, ast.ImportFrom))
        for alias in node.names
    }
    assert "yfinance" not in imported_names


def test_quote_dedupes_and_is_cached(client, monkeypatch):
    calls = _serve(monkeypatch, _fake_bse_quote())

    client.get("/quote", params={"symbols": "RELIANCE,reliance , RELIANCE"})
    client.get("/quote", params={"symbols": "RELIANCE"})

    # Deduped within the first request, and the TTL cache absorbs the second.
    assert calls == ["500325-RELIANCE"]


def test_quote_skips_failed_and_priceless_symbols(client, monkeypatch):
    def answer(code: str) -> dict:
        if code.endswith("BOOM"):
            raise RuntimeError("upstream 503")
        return {} if code.endswith("NOPRICE") else _fake_bse_quote()

    _serve(monkeypatch, answer)

    response = client.get("/quote", params={"symbols": "RELIANCE,BOOM,NOPRICE"})
    assert response.status_code == 200
    assert [q["symbol"] for q in response.json()] == ["RELIANCE"]


def test_quote_missing_prev_close_gives_null_change_pct(client, monkeypatch):
    _serve(monkeypatch, _fake_bse_quote(prev_close=None))

    response = client.get("/quote", params={"symbols": "RELIANCE"})
    assert response.status_code == 200
    body = response.json()[0]
    assert body["prev_close"] is None
    assert body["change_pct"] is None


def test_quote_requires_symbols_param(client):
    assert client.get("/quote").status_code == 422
    assert client.get("/quote", params={"symbols": " , "}).json() == []


def test_quote_as_of_is_the_exchange_time_not_the_fetch_time(client, monkeypatch):
    _serve(monkeypatch, _fake_bse_quote(traded_at=datetime(2026, 9, 7, 10, 0, tzinfo=UTC)))

    body = client.get("/quote", params={"symbols": "RELIANCE"}).json()
    assert body[0]["as_of"] == "2026-09-07T10:00:00+00:00"


def test_quote_without_a_source_time_keeps_the_price_and_says_no_time(client, monkeypatch):
    _serve(monkeypatch, _fake_bse_quote())

    body = client.get("/quote", params={"symbols": "RELIANCE"}).json()
    assert body[0]["price"] == "1400.0"
    assert body[0]["as_of"] is None


@pytest.mark.parametrize(
    ("stamp", "expected"),
    [("07 Sep 26 | 03:30 PM", "2026-09-07T10:00:00+00:00"), ("soon", None), (None, None)],
)
def test_bse_quote_reads_the_exchange_timestamp_as_ist(monkeypatch, stamp, expected):
    client_stub = SimpleNamespace(getQuote=lambda _: {"currentValue": "999", "updatedOn": stamp})
    monkeypatch.setattr(tier1_nse_bse, "_get_bse_client", lambda: client_stub)

    got = asyncio.run(tier1_nse_bse.get_bse_quote("500325"))["traded_at"]
    assert (got.astimezone(UTC).isoformat() if got else None) == expected
