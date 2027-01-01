"""Offline tests: the IPO/GMP aggregator parser against the maintainer-saved
fixture, plus the /ipos route shape (service monkeypatched). No network, no DB.
"""

from datetime import UTC, date, datetime
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app.api import deps
from app.db.models import IpoORM
from app.ingestion.tier3_ipo_scraper import scraper
from app.ingestion.tier3_ipo_scraper.scraper import (
    _category_from_badges,
    _parse_dmon,
    _parse_ipo_rows,
)
from app.main import app
from app.services import ipo_service

FIXTURE = Path(__file__).parent / "fixtures" / "investorgain_ipo_gmp.html"
REF = date(2026, 9, 6)  # the day the fixture was saved
SME_FIXTURE = Path(__file__).parent / "fixtures" / "investorgain_sme_rows.html"


@pytest.fixture(scope="module")
def rows() -> list[dict]:
    return _parse_ipo_rows(FIXTURE.read_text(encoding="utf-8", errors="replace"), ref=REF)


def _by_name(rows: list[dict], needle: str) -> dict:
    return next(r for r in rows if needle.lower() in r["name"].lower())


class TestCategory:
    """SME vs mainboard comes from the badge beside the name. Regression: the
    aggregator badges SME issues "BSE SME" / "NSE SME", and an exact-match
    check on "SME" classified every one of them as mainboard."""

    @pytest.mark.parametrize(
        ("badges", "expected"),
        [
            (["NSE SME"], "sme"),
            (["BSE SME"], "sme"),
            (["SME"], "sme"),
            (["bse sme", "C", "Allotted"], "sme"),
            (["IPO"], "mainboard"),
            (["IPO", "U"], "mainboard"),
            ([], "mainboard"),
            (["ASMER"], "mainboard"),  # SME must be a word, not a substring
        ],
    )
    def test_category_from_badges(self, badges, expected):
        assert _category_from_badges(badges) == expected

    def test_real_rows_are_classified_from_their_badges(self):
        rows = _parse_ipo_rows(SME_FIXTURE.read_text(encoding="utf-8"), ref=date(2026, 11, 10))
        by = {r["name"]: r["category"] for r in rows}
        assert by == {
            "Vedant Poly Fabs": "sme",  # NSE SME
            "Johnsoncab Electricals": "sme",  # BSE SME
            "Bombay Coated and Special Steels": "mainboard",  # IPO
        }

    def test_sme_rows_still_parse_their_numbers(self):
        rows = _parse_ipo_rows(SME_FIXTURE.read_text(encoding="utf-8"), ref=date(2026, 11, 10))
        vedant = next(r for r in rows if r["name"] == "Vedant Poly Fabs")
        assert (vedant["price"], vedant["lot_size"], vedant["ipo_size_cr"]) == (94.0, 1200, 56.68)


class TestIpoPageLinks:
    """The report moved its row links from `/gmp/` to `/ipo/` (#1111), and every row was dropped."""

    def test_rows_linking_to_the_ipo_page_are_parsed(self):
        html = (FIXTURE.parent / "investorgain_ipo_links.html").read_text(encoding="utf-8")
        parsed = _parse_ipo_rows(html, ref=date(2026, 12, 31))

        assert [(r["slug"], r["category"], r["source_url"]) for r in parsed] == [
            ("nexa-defence-ipo", "sme", "/ipo/nexa-defence-ipo/2439/"),
            ("oswal-cables-ipo", "mainboard", "/ipo/oswal-cables-ipo/1942/"),
        ]


class TestParser:
    def test_row_count_and_uniqueness(self, rows):
        assert len(rows) >= 20
        slugs = [r["slug"] for r in rows]
        assert len(slugs) == len(set(slugs))
        assert all(r["name"] and r["slug"] and r["category"] in ("mainboard", "sme") for r in rows)

    def test_upcoming_ipo_fields(self, rows):
        r = _by_name(rows, "Veegaland Developers")
        assert r["status"] == "upcoming"
        assert r["slug"] == "veegaland-developers-ipo"
        assert r["rating"] == 4
        assert r["price"] == 140.0
        assert r["ipo_size_cr"] == 210.0
        assert r["lot_size"] == 107
        assert r["open_date"] == date(2026, 9, 10)
        assert r["close_date"] == date(2026, 9, 15)
        assert r["allotment_date"] == date(2026, 9, 16)
        assert r["listing_date"] == date(2026, 9, 18)
        assert r["anchor"] is True
        assert r["subscription_times"] is None  # not open yet
        assert r["source_url"].endswith("/veegaland-developers-ipo/1601/")

    def test_listed_ipo_has_subscription_and_status(self, rows):
        r = _by_name(rows, "Symbiotec Pharmalab")
        assert r["status"] == "listed"
        assert r["subscription_times"] == 75.08
        assert r["listing_date"] < REF


class TestParseDmon:
    def test_basic(self):
        assert _parse_dmon("10-Sep", date(2026, 9, 6)) == date(2026, 9, 10)

    def test_year_rollover_backwards(self):
        # "28-Dec" seen in early January belongs to the previous year
        assert _parse_dmon("28-Dec", date(2027, 1, 3)) == date(2026, 12, 28)

    def test_ignores_trailing_noise(self):
        assert _parse_dmon("1-Sep GMP: 44", date(2026, 9, 6)) == date(2026, 9, 1)

    def test_none_on_garbage(self):
        assert _parse_dmon("", date(2026, 9, 6)) is None
        assert _parse_dmon("soon", date(2026, 9, 6)) is None


@pytest.fixture
def client():
    async def fake_get_db():
        yield None

    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_ipos_route_shape(client, monkeypatch):
    async def fake_get_ipos(session, status=None):
        return [
            {
                "slug": "acme-ipo", "name": "Acme", "source_url": None,
                "category": "mainboard", "status": "open", "price": 100.0,
                "ipo_size_cr": 500.0, "lot_size": 10, "rating": 3,
                "subscription_times": 2.5, "anchor": True,
                "sub_qib": 1.2, "sub_nii": 3.4, "sub_snii": 2.9, "sub_bnii": 3.7,
                "sub_retail": 2.5, "sub_as_of": datetime(2026, 9, 6, 13, 30, tzinfo=UTC),
                "gmp": 12.0, "gmp_pct": 12.0, "gmp_low": 8.0, "gmp_high": 15.0,
                "gmp_updated_at": datetime(2026, 9, 6, 14, 0, tzinfo=UTC),
                "open_date": date(2026, 9, 5), "close_date": date(2026, 9, 8),
                "allotment_date": date(2026, 9, 9), "listing_date": date(2026, 9, 12),
                "source_tier": "tier3_ipo_aggregator",
                "fetched_at": datetime(2026, 9, 6, 14, 5, tzinfo=UTC),
            }
        ]

    monkeypatch.setattr("app.api.routes.ipos.svc.get_ipos", fake_get_ipos)
    res = client.get("/ipos?status=open")
    assert res.status_code == 200
    body = res.json()
    assert body[0]["slug"] == "acme-ipo"
    assert body[0]["gmp_pct"] == 12.0
    assert body[0]["category"] == "mainboard"
    assert body[0]["sub_retail"] == 2.5
    assert body[0]["sub_bnii"] == 3.7
    assert body[0]["sub_as_of"].startswith("2026-09-06T13:30")


def test_ipos_route_rejects_bad_status(client):
    assert client.get("/ipos?status=pending").status_code == 422


def test_ipos_ingest_requires_token(client, monkeypatch):
    # no ipo_ingest_token configured -> 503 (set explicitly so a token in the
    # developer's local .env can't change the outcome)
    monkeypatch.setattr("app.api.routes.ipos._settings.ipo_ingest_token", "")
    res = client.post("/ipos/ingest", json={"rows": []})
    assert res.status_code == 503


def test_ipos_ingest_token_matrix(client, monkeypatch):
    monkeypatch.setattr("app.api.routes.ipos._settings.ipo_ingest_token", "s3cret")

    async def fake_ingest(session, rows):
        return {"ingested": len(rows), "total": len(rows)}

    monkeypatch.setattr("app.api.routes.ipos.svc.ingest_ipos", fake_ingest)

    assert client.post("/ipos/ingest", json={"rows": []}).status_code == 401
    assert client.post(
        "/ipos/ingest", json={"rows": []}, headers={"Authorization": "Bearer nope"}
    ).status_code == 401
    ok = client.post(
        "/ipos/ingest", json={"rows": [{"slug": "x", "name": "X"}]},
        headers={"Authorization": "Bearer s3cret"},
    )
    assert ok.status_code == 200
    assert ok.json()["ingested"] == 1


class TestRowToValues:
    """The ingest job POSTs JSON — dates arrive as ISO strings and must
    round-trip back to date/datetime (`_coerce`)."""

    def test_iso_strings_coerced(self):
        from app.services.ipo_service import _row_to_values

        v = _row_to_values(
            {
                "slug": "acme-ipo",
                "name": "Acme",
                "open_date": "2026-09-10",
                "listing_date": "2026-09-18T00:00:00",
                "gmp_updated_at": "2026-09-06T14:30:00+05:30",
                "gmp": 30.0,
            }
        )
        assert v is not None
        assert v["open_date"] == date(2026, 9, 10)
        assert v["listing_date"] == date(2026, 9, 18)
        assert isinstance(v["gmp_updated_at"], datetime)
        assert v["gmp"] == 30.0

    def test_native_types_pass_through(self):
        from app.services.ipo_service import _row_to_values

        v = _row_to_values({"slug": "a", "name": "A", "open_date": date(2026, 9, 1)})
        assert v["open_date"] == date(2026, 9, 1)

    def test_drops_rows_without_slug_or_name(self):
        from app.services.ipo_service import _row_to_values

        assert _row_to_values({"name": "A"}) is None
        assert _row_to_values({"slug": "a"}) is None


def test_ipos_route_leaves_category_subscription_null_when_unknown(client, monkeypatch):
    async def fake_get_ipos(session, status=None):
        return [
            {
                "slug": "bare-ipo", "name": "Bare", "source_url": None, "category": "sme", "status": "upcoming",
                "price": None, "ipo_size_cr": None, "lot_size": None, "rating": None, "subscription_times": None,
                "anchor": None, "gmp": None, "gmp_pct": None, "gmp_low": None, "gmp_high": None,
                "gmp_updated_at": None, "open_date": None, "close_date": None, "allotment_date": None,
                "listing_date": None, "source_tier": "tier3_ipo_aggregator", "fetched_at": datetime(2026, 9, 6, 14, 5, tzinfo=UTC),
            }
        ]

    monkeypatch.setattr("app.api.routes.ipos.svc.get_ipos", fake_get_ipos)
    row = client.get("/ipos").json()[0]
    assert all(row[k] is None for k in ("sub_qib", "sub_nii", "sub_snii", "sub_bnii", "sub_retail", "sub_as_of"))


def test_ingest_row_keeps_stored_subscription_when_the_refresh_has_none():
    from app.services.ipo_service import _row_to_values

    dashboard_only = _row_to_values({"slug": "a", "name": "A", "gmp": 5.0})
    assert dashboard_only is not None
    assert not any(k.startswith("sub_") for k in dashboard_only)  # so the upsert leaves the stored columns alone


def test_ingest_row_carries_category_subscription_and_reads_its_timestamp():
    from app.services.ipo_service import _row_to_values

    values = _row_to_values(
        {"slug": "a", "name": "A", "sub_retail": 15.42, "sub_snii": 13.23, "sub_bnii": 23.39, "sub_nii": 20.0,
         "sub_qib": 0.0, "sub_as_of": "2026-11-20T17:56:00+05:30", "sub_total": 11.98}
    )
    assert values is not None
    assert values["sub_retail"] == 15.42
    assert values["sub_qib"] == 0.0
    assert values["sub_as_of"] == datetime.fromisoformat("2026-11-20T17:56:00+05:30")
    assert "sub_total" not in values  # check-only, not a column


def test_ingest_row_never_writes_a_missing_value_over_a_stored_one():
    """A relabelled column or an unparseable date arrives as None; the upsert must keep what is stored."""
    from app.services.ipo_service import _row_to_values

    values = _row_to_values(
        {"slug": "a", "name": "A", "price": None, "lot_size": None, "close_date": "not-a-date",
         "listing_date": "2026-12-30", "gmp": 5.0}
    )
    assert values is not None
    assert "price" not in values and "lot_size" not in values and "close_date" not in values
    assert values["listing_date"].isoformat() == "2026-12-30"
    assert values["gmp"] == 5.0


@pytest.mark.asyncio
async def test_a_failed_scrape_is_not_repeated_by_every_reader(monkeypatch):
    """When the source is down, readers must not each pay for a fresh scrape: back off after one empty answer."""
    from app.services import ipo_service

    calls = {"n": 0}

    async def empty_fetch():
        calls["n"] += 1
        return []

    class _Session:
        async def scalar(self, _stmt):
            return None  # nothing stored yet, so it is "stale"

    monkeypatch.setattr(ipo_service.ipo_scraper, "fetch_ipo_list", empty_fetch)
    monkeypatch.setattr(ipo_service, "_last_failed_scrape", None)
    for _ in range(5):
        await ipo_service._refresh_if_stale(_Session())
    assert calls["n"] == 1


@pytest.mark.parametrize(("hour", "expected"), [(8, "closed"), (10, "listed")])
def test_listing_day_is_listed_only_once_trading_has_started(hour, expected):
    now = datetime(2026, 11, 10, hour, 30, tzinfo=ZoneInfo("Asia/Kolkata"))
    day = date(2026, 11, 10)
    status = scraper._derive_status(date(2026, 11, 1), date(2026, 11, 3), day, day, "Acme", scraper.listed_through(now))
    assert status == expected


@pytest.mark.parametrize(
    ("open_d", "close_d", "listing_d", "name_text", "expected"),
    [
        (date(2026, 11, 12), date(2026, 11, 14), None, "Acme L@210", "listed"),
        (date(2026, 11, 10), date(2026, 11, 10), None, "Acme", "open"),
        (date(2026, 11, 11), date(2026, 11, 13), None, "Acme", "upcoming"),
        (None, date(2026, 11, 9), None, "Acme", "closed"),
        (date(2026, 11, 10), None, None, "Acme", "upcoming"),
        (None, None, None, "Acme", "upcoming"),
        (date(2026, 11, 1), date(2026, 11, 3), date(2026, 11, 10), "Acme", "listed"),
    ],
)
def test_derive_status_edges(open_d, close_d, listing_d, name_text, expected):
    ref = date(2026, 11, 10)
    assert scraper._derive_status(open_d, close_d, listing_d, ref, name_text) == expected


@pytest.mark.parametrize(
    ("stored", "open_d", "close_d", "listing_d", "expected"),
    [
        ("open", date(2000, 1, 1), date(2000, 1, 3), None, "closed"),
        ("upcoming", date(2000, 1, 1), date(2999, 1, 1), None, "open"),
        ("closed", None, None, date(2000, 1, 9), "listed"),
        ("closed", None, None, None, "closed"),
        ("listed", None, None, None, "listed"),
    ],
)
async def test_the_read_derives_status_from_the_dates(monkeypatch, stored, open_d, close_d, listing_d, expected):
    row = IpoORM(slug="a", name="A", status=stored, open_date=open_d, close_date=close_d, listing_date=listing_d)

    class Session:
        async def execute(self, _stmt):
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [row]))

    async def no_refresh(_session):
        return None

    monkeypatch.setattr(ipo_service, "_refresh_if_stale", no_refresh)
    assert [r["status"] for r in await ipo_service.get_ipos(Session())] == [expected]
    assert len(await ipo_service.get_ipos(Session(), status=expected)) == 1
    assert row.status == stored
