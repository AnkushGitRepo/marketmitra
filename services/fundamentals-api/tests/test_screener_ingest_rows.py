"""Ingest validation for the screener write endpoints (#685). No network, no real DB."""

import pytest
from fastapi.testclient import TestClient

from app.api import deps
from app.main import app

AUTH = {"Authorization": "Bearer s3cret"}


@pytest.fixture
def client(monkeypatch):
    async def fake_get_db():
        yield None

    monkeypatch.setattr("app.api.routes.screener._settings.screener_ingest_token", "s3cret")
    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def received(monkeypatch):
    seen: list[dict] = []

    async def fake(session, rows):
        seen.extend(rows)
        return {"ingested": len(rows)}

    monkeypatch.setattr("app.api.routes.screener.svc.ingest_screener_metrics", fake)
    monkeypatch.setattr("app.api.routes.screener.svc.ingest_quotes", fake)
    return seen


@pytest.mark.parametrize("path", ["/screener/ingest", "/screener/quotes"])
class TestIngestValidation:
    def test_a_value_too_big_for_its_column_is_nulled_and_the_rest_is_kept(self, client, received, path):
        row = {"symbol": "ACME", "current_price": "10", "dividend_yield": "12000", "market_cap": "5000"}
        assert client.post(path, json={"rows": [row]}, headers=AUTH).status_code == 200
        assert received[0]["dividend_yield"] is None
        assert received[0]["market_cap"] == 5000
        assert received[0]["current_price"] == 10

    @pytest.mark.parametrize("bad", ["NaN", "Infinity", "-Infinity", "n/a", 1e300])
    def test_a_value_that_is_not_a_finite_number_is_nulled(self, client, received, path, bad):
        response = client.post(path, json={"rows": [{"symbol": "ACME", "pe": bad}]}, headers=AUTH)
        assert response.status_code == 200
        assert received[0]["pe"] is None

    def test_a_key_that_was_not_sent_stays_absent(self, client, received, path):
        client.post(path, json={"rows": [{"symbol": "ACME", "pe": 1}]}, headers=AUTH)
        assert set(received[0]) == {"symbol", "pe"}

    def test_an_unknown_key_is_rejected(self, client, received, path):
        response = client.post(path, json={"rows": [{"symbol": "ACME", "nope": 1}]}, headers=AUTH)
        assert response.status_code == 422
        assert received == []

    def test_a_batch_over_the_cap_is_rejected(self, client, received, path):
        rows = [{"symbol": f"S{i}"} for i in range(501)]
        assert client.post(path, json={"rows": rows}, headers=AUTH).status_code == 422
        assert received == []


def test_the_rounding_edge_of_a_column_is_nulled(client, received):
    rows = [{"symbol": "A", "roe": 9999.99996}, {"symbol": "B", "roe": -9999.9999}]
    client.post("/screener/ingest", json={"rows": rows}, headers=AUTH)
    assert [r["roe"] for r in received] == [None, -9999.9999]


def test_long_text_is_cut_to_the_column_length(client, received):
    row = {"symbol": "ACME", "name": "n" * 300, "sector": "s" * 200, "industry": "i" * 200}
    assert client.post("/screener/ingest", json={"rows": [row]}, headers=AUTH).status_code == 200
    assert (len(received[0]["name"]), len(received[0]["sector"]), len(received[0]["industry"])) == (256, 128, 128)
