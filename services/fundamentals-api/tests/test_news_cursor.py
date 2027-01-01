from __future__ import annotations

import base64
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import news_service as svc


def test_parse_cursor_round_trips_and_allows_empty() -> None:
    assert svc.parse_cursor(None) is None
    assert svc.parse_cursor("") is None
    ts = datetime(2027, 1, 1, 10, 30, tzinfo=UTC)
    token = svc._encode_cursor(ts, 42)
    assert svc.parse_cursor(token) == (ts, 42)


@pytest.mark.parametrize(
    "bad",
    [
        "not-base64!!!",
        base64.urlsafe_b64encode(b"{}").decode(),
        base64.urlsafe_b64encode(b'["only-one"]').decode(),
        base64.urlsafe_b64encode(b'["not-a-date", 1]').decode(),
        base64.urlsafe_b64encode(b'["2027-01-01T10:30:00+00:00", "abc"]').decode(),
    ],
)
def test_parse_cursor_rejects_malformed_tokens(bad: str) -> None:
    with pytest.raises(ValueError, match="Invalid cursor"):
        svc.parse_cursor(bad)


def test_news_route_returns_400_for_malformed_cursor() -> None:
    client = TestClient(app)
    resp = client.get("/news", params={"cursor": "not-a-valid-cursor"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Invalid cursor"
