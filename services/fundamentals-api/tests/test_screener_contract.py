"""The filter list and row shapes the Next app and this service must agree on (#685).

`fixtures/screener_contract.json` is also asserted by
`src/lib/screener/contract.test.ts`, so a field added on one side only fails a test.
"""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api import deps
from app.api.routes.screener import ScreenerMetricOut
from app.main import app
from app.services import screener_service as svc
from app.services.board import BOARDS
from app.services.screener_rows import QuoteIngestRow

CONTRACT = json.loads((Path(__file__).parent / "fixtures" / "screener_contract.json").read_text())


@pytest.fixture
def seen(monkeypatch):
    filters: dict = {}

    async def fake_query(session, received):
        filters.update(received)
        return []

    async def fake_count(session, received):
        return 0

    monkeypatch.setattr("app.api.routes.screener.svc.query_screener_metrics", fake_query)
    monkeypatch.setattr("app.api.routes.screener.svc.count_screener_metrics", fake_count)
    return filters


@pytest.fixture
def client():
    async def fake_get_db():
        yield None

    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_the_service_filters_on_exactly_the_contract_fields():
    assert sorted(svc._NUMERIC_FIELDS) == sorted(CONTRACT["range_fields"])
    assert list(BOARDS) == CONTRACT["boards"]


def test_the_row_shapes_match():
    assert list(ScreenerMetricOut.model_fields) == CONTRACT["result_row_fields"]
    assert sorted(QuoteIngestRow.model_fields) == sorted(CONTRACT["quote_row_fields"])


@pytest.mark.parametrize("field", CONTRACT["range_fields"])
def test_every_field_reaches_the_service_as_a_bound_and_a_sort(client, seen, field):
    response = client.get(f"/screener?{field}_min=1&{field}_max=2&sort_by={field}")
    assert response.status_code == 200
    assert (seen[f"{field}_min"], seen[f"{field}_max"], seen["sort_by"]) == (1, 2, field)


@pytest.mark.parametrize("order", CONTRACT["orders"])
def test_every_order_is_accepted(client, seen, order):
    assert client.get(f"/screener?order={order}").status_code == 200


def test_the_limits_match(client, seen):
    text, search = CONTRACT["max_text_filter_length"], CONTRACT["max_search_length"]
    page, offset = CONTRACT["max_page_size"], CONTRACT["max_offset"]
    for name, length in (("sector", text), ("industry", text), ("q", search)):
        assert client.get(f"/screener?{name}={'x' * length}").status_code == 200
        assert client.get(f"/screener?{name}={'x' * (length + 1)}").status_code == 422
    assert client.get(f"/screener?limit={page}&offset={offset}").status_code == 200
    assert client.get(f"/screener?limit={page + 1}").status_code == 422
    assert client.get(f"/screener?offset={offset + 1}").status_code == 422


@pytest.mark.parametrize(
    "query",
    ["sort_by=symbol", "sort_by=nonsense", "pe_min=nan", "roe_max=inf", "market_cap_min=-inf", "pe_min=20&pe_max=10"],
)
def test_a_filter_that_cannot_be_honoured_is_refused_not_ignored(client, seen, query):
    assert client.get(f"/screener?{query}").status_code == 422
    assert seen == {}


def test_equal_bounds_are_allowed(client, seen):
    assert client.get("/screener?pe_min=10&pe_max=10").status_code == 200
