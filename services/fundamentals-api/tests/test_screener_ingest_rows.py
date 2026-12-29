"""Ingest validation and batching for the screener write endpoints (#685). No network, no real DB."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.dialects import postgresql

from app.api import deps
from app.main import app
from app.services import screener_service as svc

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


class _Session:
    """Answers the pre-reads and records every statement."""

    def __init__(self, companies=(), quoted=(), sme=()):
        self.companies, self.quoted, self.sme = dict(companies), list(quoted), list(sme)
        self.statements = []

    async def execute(self, statement):
        self.statements.append(statement)
        sql = str(statement.compile(dialect=postgresql.dialect()))
        quoted, sme, companies = self.quoted, self.sme, self.companies

        class _Result:
            def scalars(self):
                return quoted if "quote_updated_at IS NOT NULL" in sql else sme

            def all(self):
                return [(s, n, s in sme) for s, n in companies.items()]

        return _Result()

    async def commit(self):
        return None

    def inserts(self):
        compiled = [s.compile(dialect=postgresql.dialect()) for s in self.statements]
        return [c for c in compiled if str(c).startswith("INSERT INTO screener_metrics")]


@pytest.mark.asyncio
async def test_a_scrape_batch_is_one_multi_row_statement():
    session = _Session()
    rows = [{"symbol": f"S{i}", "name": f"Company {i}", "roe": i} for i in range(100)]
    assert await svc.ingest_screener_metrics(session, rows) == {"ingested": 100}
    assert len(session.inserts()) == 1


@pytest.mark.asyncio
async def test_a_quote_batch_is_one_multi_row_statement():
    session = _Session(companies={f"S{i}": f"Company {i}" for i in range(100)})
    rows = [{"symbol": f"S{i}", "current_price": 10, "pe": 5} for i in range(100)]
    assert await svc.ingest_quotes(session, rows) == {"ingested": 100, "skipped": 0}
    assert len(session.inserts()) == 1


@pytest.mark.asyncio
async def test_a_symbol_repeated_in_a_batch_is_written_once_with_the_later_values():
    """Postgres refuses to upsert the same row twice in one statement."""
    for ingest, rows in (
        (svc.ingest_screener_metrics, [{"symbol": "a", "name": "A", "roe": 1}, {"symbol": "A", "name": "A", "roe": 2}]),
        (svc.ingest_quotes, [{"symbol": "a", "current_price": 1}, {"symbol": "A", "current_price": 2}]),
    ):
        session = _Session(companies={"A": "A Ltd"})
        assert (await ingest(session, rows))["ingested"] == 1
        (insert,) = session.inserts()
        values = [v for k, v in insert.params.items() if k.startswith(("roe", "current_price"))]
        assert values == [2]


@pytest.mark.asyncio
async def test_the_pre_read_of_quoted_symbols_is_limited_to_the_batch():
    session = _Session()
    await svc.ingest_screener_metrics(session, [{"symbol": "a", "name": "A"}])
    reads = [str(s.compile(dialect=postgresql.dialect())) for s in session.statements[:2]]
    assert all(" IN (" in sql for sql in reads)


@pytest.mark.parametrize("path", ["/screener/ingest", "/screener/quotes"])
@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nope"}])
def test_a_caller_without_the_token_is_refused_before_the_rows_are_looked_at(client, received, caplog, path, headers):
    """Validation logs every dropped value, so it must not run for a stranger."""
    for rows in ([{"symbol": "ACME", "pe": "junk"}], [{"symbol": "ACME", "nope": 1}]):
        assert client.post(path, json={"rows": rows}, headers=headers).status_code == 401
    assert "screener ingest" not in caplog.text
    assert received == []


def test_a_dropped_value_is_cut_short_in_the_log(client, received, caplog):
    client.post("/screener/ingest", json={"rows": [{"symbol": "ACME", "pe": "x" * 100_000}]}, headers=AUTH)
    assert "dropped pe=" in caplog.text
    assert len(caplog.text) < 500
