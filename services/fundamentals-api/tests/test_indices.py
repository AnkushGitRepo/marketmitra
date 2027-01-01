from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.ingestion.indices import get_index_quote
from app.main import app


class _FakeSeries:
    def __init__(self, values: list[float]) -> None:
        self._values = values

    def tolist(self) -> list[float]:
        return self._values


class _FakeHistory:
    def __init__(self, dates: list[datetime], closes: list[float]) -> None:
        self.index = dates
        self._closes = closes

    def __getitem__(self, key: str) -> _FakeSeries:
        assert key == "Close"
        return _FakeSeries(self._closes)


class _FakeTicker:
    def __init__(self, history: _FakeHistory) -> None:
        self._history = history

    def history(self, period: str = "1mo") -> _FakeHistory:
        assert period == "1mo"
        return self._history


def test_get_index_quote_returns_as_of_of_latest_non_nan_close() -> None:
    history = _FakeHistory(
        [
            datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc),
            datetime(2026, 12, 30, 10, 0, tzinfo=timezone.utc),
            datetime(2026, 12, 31, 10, 0, tzinfo=timezone.utc),
        ],
        [24000.0, 24100.0, float("nan")],
    )
    with patch("app.ingestion.indices.yf.Ticker", return_value=_FakeTicker(history)):
        quote = asyncio.run(get_index_quote("NIFTY 50", "^NSEI"))

    assert quote is not None
    assert quote["name"] == "NIFTY 50"
    assert quote["value"] == Decimal("24100.0")
    assert quote["change"] == Decimal("100.0")
    assert quote["as_of"] == "2026-12-30"
    assert quote["spark"] == [24000.0, 24100.0]


def test_get_index_quote_returns_none_with_fewer_than_two_valid_closes() -> None:
    history = _FakeHistory([datetime(2026, 12, 31, 10, 0, tzinfo=timezone.utc)], [24100.0])
    with patch("app.ingestion.indices.yf.Ticker", return_value=_FakeTicker(history)):
        assert asyncio.run(get_index_quote("NIFTY 50", "^NSEI")) is None


def test_indices_route_exposes_as_of() -> None:
    sample = [
        {
            "name": "NIFTY 50",
            "value": Decimal("24100.0"),
            "change": Decimal("100.0"),
            "change_pct": Decimal("0.42"),
            "spark": [24000.0, 24100.0],
            "as_of": "2026-12-30",
        }
    ]
    with patch("app.api.routes.indices.get_all_index_quotes", return_value=sample):
        client = TestClient(app)
        resp = client.get("/indices")

    assert resp.status_code == 200
    assert resp.json()[0]["as_of"] == "2026-12-30"
