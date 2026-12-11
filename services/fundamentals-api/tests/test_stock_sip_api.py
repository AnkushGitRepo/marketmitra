"""Offline tests for the Stock SIP screener routes, SQL filters, and batch script helpers (issue #462)."""

from __future__ import annotations

from datetime import UTC, datetime

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.dialects import postgresql

from app.api import deps
from app.main import app
from app.services import stock_sip_service as sip_svc
from scripts import refresh_stock_sips

SAMPLE_SIP_ROW = {
    "symbol": "TCS",
    "company_name": "Tata Consultancy Services Ltd",
    "sector": "Information Technology",
    "market_cap": 1450000.0,
    "market_cap_tier": "Large",
    "current_price": 4120.5,
    "avg_daily_volume": 2100000,
    "sip_xirr_1y": 14.2,
    "sip_xirr_3y": 15.8,
    "sip_xirr_5y": 16.4,
    "sip_xirr_10y": 17.1,
    "total_invested_5y": 300000.0,
    "corpus_1y": 64200.0,
    "corpus_3y": 228500.0,
    "corpus_5y": 462000.0,
    "corpus_10y": 1520000.0,
    "max_sip_drawdown_5y": -14.8,
    "nifty50_sip_alpha_5y": 2.4,
    "rolling_3y_consistency_pct": 72.5,
    "min_single_share_sip": 4120.5,
    "updated_at": datetime(2026, 11, 17, 11, 15, tzinfo=UTC),
}


@pytest.fixture
def client():
    async def fake_get_db():
        yield None

    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


class TestStockSipRoutes:
    def test_list_sip_metrics_passes_filters_and_total_header(self, client, monkeypatch) -> None:
        seen: dict = {}

        async def fake_query(session, filters):
            seen["query"] = filters
            return [SAMPLE_SIP_ROW]

        async def fake_count(session, filters):
            seen["count"] = filters
            return 1

        monkeypatch.setattr("app.api.routes.screener.sip_svc.query_stock_sip_metrics", fake_query)
        monkeypatch.setattr("app.api.routes.screener.sip_svc.count_stock_sip_metrics", fake_count)

        resp = client.get(
            "/screener/sip?sector=Information+Technology&market_cap_tier=Large"
            "&min_market_cap=1000&min_avg_volume=50000&max_price=5000"
            "&sort_by=sip_xirr_5y&order=desc&limit=50&offset=0&board=mainboard"
        )
        assert resp.status_code == 200
        assert resp.headers["X-Total-Count"] == "1"
        body = resp.json()
        assert len(body) == 1
        assert body[0]["symbol"] == "TCS"
        assert body[0]["rolling_3y_consistency_pct"] == 72.5
        assert body[0]["avg_daily_volume"] == 2100000
        assert seen["query"]["sector"] == "Information Technology"
        assert seen["query"]["market_cap_tier"] == "Large"
        assert seen["query"]["min_market_cap"] == 1000.0
        assert seen["query"]["min_avg_volume"] == 50000
        assert seen["query"]["max_price"] == 5000.0
        assert seen["query"]["board"] == "mainboard"

    def test_list_sip_metrics_validates_bounds(self, client) -> None:
        assert client.get("/screener/sip?limit=501").status_code == 422
        assert client.get("/screener/sip?offset=-1").status_code == 422
        assert client.get("/screener/sip?min_market_cap=-1").status_code == 422
        assert client.get("/screener/sip?max_price=0").status_code == 422
        assert client.get("/screener/sip?min_avg_volume=-10").status_code == 422
        assert client.get("/screener/sip?board=nasdaq").status_code == 422

    def test_ingest_sip_requires_bearer_token_matrix(self, client, monkeypatch) -> None:
        payload = {"rows": [{"symbol": "TCS", "sip_xirr_5y": 16.4}]}

        # 503 fail-closed when token is unconfigured
        monkeypatch.setattr("app.api.routes.screener._settings.screener_ingest_token", "")
        assert client.post("/screener/sip/ingest", json=payload).status_code == 503

        # 401 when missing or invalid token
        monkeypatch.setattr("app.api.routes.screener._settings.screener_ingest_token", "s3cret")
        assert client.post("/screener/sip/ingest", json=payload).status_code == 401
        assert (
            client.post(
                "/screener/sip/ingest",
                json=payload,
                headers={"Authorization": "Bearer wrong"},
            ).status_code
            == 401
        )

        async def fake_ingest(session, rows):
            return {"ingested": len(rows), "skipped": 0}

        monkeypatch.setattr("app.api.routes.screener.sip_svc.ingest_stock_sip_metrics", fake_ingest)
        ok = client.post(
            "/screener/sip/ingest",
            json=payload,
            headers={"Authorization": "Bearer s3cret"},
        )
        assert ok.status_code == 200
        assert ok.json() == {"ingested": 1, "skipped": 0}


class TestStockSipService:
    @staticmethod
    def _compile_sql(filters: dict) -> str:
        from sqlalchemy import select

        from app.db.models import StockSipMetricsORM

        stmt = sip_svc._filtered(select(StockSipMetricsORM), filters)
        stmt = stmt.order_by(*sip_svc._order_by(filters))
        return str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))

    def test_filters_and_nulls_last_sort_compile(self) -> None:
        sql = self._compile_sql(
            {
                "sector": "IT",
                "market_cap_tier": "Large",
                "min_market_cap": 1000.0,
                "min_avg_volume": 50000,
                "max_price": 3000.0,
                "search": "50%_tc",
                "board": "mainboard",
                "sort_by": "sip_xirr_5y",
                "order": "desc",
            }
        )
        assert "stock_sip_metrics.market_cap >= 1000.0" in sql
        assert "stock_sip_metrics.avg_daily_volume >= 50000" in sql
        assert "stock_sip_metrics.current_price <= 3000.0" in sql
        assert "stock_sip_metrics.market_cap_tier = 'Large'" in sql
        assert "company_master.is_sme IS false" in sql
        compiled = sip_svc._filtered(
            __import__("sqlalchemy").select(__import__("app.db.models", fromlist=["StockSipMetricsORM"]).StockSipMetricsORM),
            {"search": "50%_tc"},
        ).compile(dialect=postgresql.dialect())
        assert "%50\\%\\_tc%" in compiled.params.values()
        assert "ESCAPE" in str(compiled)
        assert "DESC NULLS LAST" in sql

    def test_unknown_sort_falls_back_to_sip_xirr_5y(self) -> None:
        sql = self._compile_sql({"sort_by": "symbol; DROP TABLE x", "board": "all"})
        assert "stock_sip_metrics.sip_xirr_5y DESC NULLS LAST" in sql
        assert "company_master" not in sql

    def test_row_to_values_normalizes_and_sanitizes(self) -> None:
        assert sip_svc._row_to_values({"company_name": "Missing Symbol"}) is None
        vals = sip_svc._row_to_values(
            {
                "symbol": " tcs ",
                "company_name": "TCS",
                "market_cap": 1400000,
                "sip_xirr_5y": float("nan"),
                "corpus_5y": 460000.5,
                "unknown_col": 123,
            }
        )
        assert vals is not None
        assert vals["symbol"] == "TCS"
        assert vals["sip_xirr_5y"] is None
        assert vals["corpus_5y"] == 460000.5
        assert "unknown_col" not in vals


class TestRefreshStockSipsHelpers:
    def test_extract_series_from_single_and_multi_dataframe(self) -> None:
        idx = pd.to_datetime(["2026-11-15", "2026-11-16", "2026-11-17"])
        single_df = pd.DataFrame(
            {"Close": [100.0, float("nan"), 104.0], "Volume": [1000, 0, 2500]},
            index=idx,
        )
        prices, vols = refresh_stock_sips.extract_series(single_df)
        assert len(prices) == 2 and prices[-1][1] == 104.0
        assert len(vols) == 2 and vols[-1][1] == 2500.0

        multi = pd.concat({"TCS.NS": single_df}, axis=1)
        m_prices, m_vols = refresh_stock_sips.extract_series(multi, ticker="TCS.NS")
        assert m_prices == prices and m_vols == vols

    def test_select_best_series_prefers_live_sme_suffix_over_stale_plain(self) -> None:
        stale_plain = ([(pd.Timestamp("2024-07-23").date(), 50.0)], [])
        live_sme = ([(pd.Timestamp("2026-11-17").date(), 85.0)], [])
        best = refresh_stock_sips.select_best_series(
            [("KDL.NS", stale_plain), ("KDL-SM.NS", live_sme)]
        )
        assert best == live_sme
