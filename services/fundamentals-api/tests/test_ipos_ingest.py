from __future__ import annotations

from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.api.routes import ipos as ipos_route
from app.main import app


def _client() -> TestClient:
    return TestClient(app)


def _valid_row(**over) -> dict:
    base = {
        "slug": "acme-ipo",
        "name": "Acme Ltd",
        "source_url": "https://www.investorgain.com/ipo/acme/123/",
        "category": "mainboard",
        "status": "open",
        "price": 120.0,
        "gmp": -10.0,
        "gmp_pct": -8.33,
    }
    base.update(over)
    return base


def test_ingest_accepts_valid_rows_and_negative_gmp() -> None:
    mock_ingest = AsyncMock(return_value={"ingested": 1, "rejected": [], "total": 1})
    with (
        patch.object(ipos_route, "_settings", type("S", (), {"ipo_ingest_token": "tok"})()),
        patch.object(ipos_route.svc, "ingest_ipos", mock_ingest),
    ):
        resp = _client().post(
            "/ipos/ingest",
            headers={"authorization": "Bearer tok"},
            json={"rows": [_valid_row()]},
        )
    assert resp.status_code == 200
    assert resp.json() == {"ingested": 1, "rejected": [], "total": 1}
    mock_ingest.assert_awaited_once()


def test_ingest_keeps_valid_rows_and_reports_rejected_ones() -> None:
    mock_ingest = AsyncMock(return_value={"ingested": 1, "rejected": [], "total": 1})
    with (
        patch.object(ipos_route, "_settings", type("S", (), {"ipo_ingest_token": "tok"})()),
        patch.object(ipos_route.svc, "ingest_ipos", mock_ingest),
    ):
        resp = _client().post(
            "/ipos/ingest",
            headers={"authorization": "Bearer tok"},
            json={"rows": [_valid_row(), _valid_row(slug="bad-ipo", price=-5.0)]},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["ingested"] == 1
    assert len(body["rejected"]) == 1
    assert body["rejected"][0]["slug"] == "bad-ipo"
    assert len(mock_ingest.await_args.args[1]) == 1


def test_ingest_rejects_invalid_category_status_url_and_negative_price() -> None:
    with patch.object(ipos_route, "_settings", type("S", (), {"ipo_ingest_token": "tok"})()):
        client = _client()
        for bad in [
            _valid_row(category="crypto"),
            _valid_row(status="rumored"),
            _valid_row(source_url="javascript:alert(1)"),
            _valid_row(price=-1.0),
            _valid_row(slug=""),
            _valid_row(rating=6),
        ]:
            resp = client.post(
                "/ipos/ingest",
                headers={"authorization": "Bearer tok"},
                json={"rows": [bad]},
            )
            assert resp.status_code == 422, f"expected 422 for {bad}, got {resp.status_code}"


def test_ingest_rejects_batches_over_max_length() -> None:
    rows = [_valid_row(slug=f"ipo-{i}") for i in range(ipos_route.MAX_INGEST_ROWS + 1)]
    with patch.object(ipos_route, "_settings", type("S", (), {"ipo_ingest_token": "tok"})()):
        resp = _client().post(
            "/ipos/ingest",
            headers={"authorization": "Bearer tok"},
            json={"rows": rows},
        )
    assert resp.status_code == 422
