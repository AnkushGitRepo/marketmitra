"""Tests for full-group peer-stats medians and single-sweep scheme finalisation (#690)."""

from __future__ import annotations

from datetime import date
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api import deps
from app.api.routes import funds as funds_route
from app.db.models import MfFactsheetORM, MfMetricsORM, MfSchemeORM
from app.main import app
from app.services import mf_ingest, mf_query
from scripts import refresh_funds


@pytest.fixture
def client(monkeypatch):
    async def fake_get_db():
        yield None

    monkeypatch.setattr(funds_route._settings, "mf_ingest_token", "secret-token")
    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _scheme_tuple(code: int, name: str, ret_3y: float | None, er: float | None = 0.5):
    scheme = MfSchemeORM(
        scheme_code=code,
        name=name,
        base_name=name,
        fund_house="AMC",
        scheme_type="Open Ended",
        category="Equity",
        sub_category="Flexi Cap Fund",
        plan="direct",
        option="growth",
        is_active=True,
    )
    metrics = MfMetricsORM(scheme_code=code, ret_3y=ret_3y) if ret_3y is not None else None
    fact = MfFactsheetORM(scheme_code=code, expense_ratio=er) if er is not None else None
    return (scheme, metrics, fact)


@pytest.mark.asyncio
async def test_get_peer_stats_uses_full_group_not_top_eight():
    me = _scheme_tuple(1, "Alpha Flexi Cap Direct Growth", 12.0)[0]
    # 10 peers: returns 1..10 -> true median is 5.5 (top 8 would give 6.5).
    peers = [_scheme_tuple(10 + i, f"Peer {i} Flexi Cap Direct Growth", float(i)) for i in range(1, 11)]

    class FakeSession:
        async def get(self, _model, code: int):
            return me if code == 1 else None

        async def execute(self, _stmt):
            return SimpleNamespace(all=lambda: [_scheme_tuple(1, me.name, 12.0), *peers])

    stats = await mf_query.get_peer_stats(FakeSession(), 1)
    assert stats is not None
    assert stats["count"] == 10
    assert stats["ret_3y"] == 5.5
    assert stats["expense_ratio"] == 0.5


def test_peer_stats_route_shape_and_404(client, monkeypatch):
    async def fake_stats(_session, code: int):
        if code == 999:
            return None
        return {
            "peer_group": "Flexi Cap Fund",
            "sub_category": "Flexi Cap Fund",
            "count": 42,
            "ret_3y": 14.25,
            "sharpe_3y": 0.91,
        }

    monkeypatch.setattr(mf_query, "get_peer_stats", fake_stats)
    res = client.get("/funds/120503/peer-stats")
    assert res.status_code == 200
    assert res.json()["count"] == 42
    assert res.json()["ret_3y"] == 14.25
    assert client.get("/funds/999/peer-stats").status_code == 404


def test_ingest_schemes_passes_sweep_flag_and_finalize_endpoint(client, monkeypatch):
    seen: list[tuple[str, object]] = []

    async def fake_ingest(_session, rows, *, as_of=None, sweep=True):
        seen.append(("ingest", (len(rows), as_of, sweep)))
        return {"schemes": len(rows), "skipped": 0, "nav_points": 0, "deactivated": 0, "sweep_refused": False}

    async def fake_finalize(_session, as_of):
        seen.append(("finalize", as_of))
        return {"deactivated": 3, "sweep_refused": False}

    monkeypatch.setattr(mf_ingest, "ingest_schemes", fake_ingest)
    monkeypatch.setattr(mf_ingest, "finalize_schemes", fake_finalize)

    headers = {"Authorization": "Bearer secret-token"}
    r1 = client.post("/funds/ingest/schemes", json={"rows": [], "as_of": "2026-11-10", "sweep": False}, headers=headers)
    assert r1.status_code == 200
    assert seen[-1] == ("ingest", (0, date(2026, 11, 10), False))

    assert client.post("/funds/ingest/schemes/finalize", json={"as_of": "2026-11-10"}).status_code == 401
    r2 = client.post("/funds/ingest/schemes/finalize", json={"as_of": "2026-11-10"}, headers=headers)
    assert r2.status_code == 200
    assert r2.json() == {"deactivated": 3, "sweep_refused": False}
    assert seen[-1] == ("finalize", date(2026, 11, 10))


@pytest.mark.asyncio
async def test_refresh_funds_stage_schemes_sweeps_once_after_all_batches(monkeypatch):
    calls: list[tuple[str, dict]] = []

    class FakeRow:
        scheme_code = 1
        name = "Alpha"
        base_name = "Alpha"
        fund_house = "AMC"
        scheme_type = "Open Ended"
        category = "Equity"
        sub_category = "Flexi Cap Fund"
        plan = "direct"
        option = "growth"
        isin_growth = None
        isin_reinvest = None
        nav = 10.0
        nav_date = date(2026, 11, 10)

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        calls.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={"ok": True})

    async def fake_fetch():
        return "raw"

    monkeypatch.setattr(refresh_funds.mf_amfi, "fetch_navall", fake_fetch)
    monkeypatch.setattr(refresh_funds.mf_amfi, "parse_navall", lambda _t: [FakeRow()])
    monkeypatch.setattr(refresh_funds, "_json_row", lambda _r: {"scheme_code": 1})

    async with httpx.AsyncClient(base_url="https://example.test", transport=httpx.MockTransport(handler)) as api:
        failures: list[str] = []
        await refresh_funds.stage_schemes(api, failures)

    assert failures == []
    assert [path for path, _ in calls] == ["/funds/ingest/schemes", "/funds/ingest/schemes/finalize"]
    assert calls[0][1]["sweep"] is False
    assert calls[1][1] == {"as_of": "2026-11-10"}
