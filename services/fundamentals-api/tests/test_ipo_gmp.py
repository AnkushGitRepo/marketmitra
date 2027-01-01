"""GMP from ipomarket.in (#599): the parser against a saved page, the merge into InvestorGain's calendar rows, and fetch failure.
No network."""

from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from app.ingestion.tier3_ipo_scraper import gmp, scraper

FIXTURE = Path(__file__).parent / "fixtures" / "ipomarket_gmp.html"
REF = date(2026, 12, 17)
IST = ZoneInfo("Asia/Kolkata")


@pytest.fixture(scope="module")
def entries() -> list[dict]:
    return gmp.parse_gmp_page(FIXTURE.read_text(encoding="utf-8"), ref=REF)


def _row(name: str, price: float | None, **extra) -> dict:
    return {"slug": name.lower().replace(" ", "-"), "name": name, "price": price, **extra}


class TestParse:
    def test_reads_both_live_tables_and_not_the_listed_history(self, entries):
        names = {e["name"] for e in entries}
        assert {"Anjali Labtech", "Dasra Healthcare"} <= names
        assert "Lalbaba Engineering" not in names

    def test_values(self, entries):
        e = next(e for e in entries if e["name"] == "Anjali Labtech")
        assert (e["price"], e["gmp"], e["gmp_pct"]) == (539.0, 303.0, 56.22)
        assert e["gmp_updated_at"] == datetime(2026, 12, 17, 15, 32, tzinfo=IST)

    def test_dash_is_none_and_zero_stays_zero(self, entries):
        by = {e["name"]: e for e in entries}
        assert by["Supreet Chemicals"]["gmp"] is None
        assert by["Supreet Chemicals"]["gmp_updated_at"] is None
        assert by["Hotel Polo Towers"]["gmp"] == 0.0

    def test_negative(self):
        html = (
            "<table><caption>SME IPO GMP</caption><tr><th>Company</th><th>Price Band</th><th>GMP (₹)</th><th>GMP %</th>"
            "<th>Updated</th></tr><tr><td>Acme</td><td>₹100</td><td>-₹5</td><td>-5.00%</td><td>—</td></tr></table>"
        )
        assert gmp.parse_gmp_page(html, ref=REF)[0]["gmp"] == -5.0

    def test_unrecognised_page_is_empty(self):
        assert gmp.parse_gmp_page("<html><body><p>blocked</p></body></html>", ref=REF) == []


class TestMerge:
    @pytest.mark.parametrize(
        ("name", "price", "expected"),
        [
            ("Anjali Labtech", 539.0, 303.0),
            ("Appl Containers", 819.0, 26.0),  # "APPL" there
            ("NDR InvIT Trust InvIT", 145.0, None),
            ("Harit Industries", 120.0, 0.0),
        ],
    )
    def test_matches_by_name_and_upper_price(self, entries, name, price, expected):
        merged = gmp.merge_gmp([_row(name, price)], entries)[0]
        assert "gmp" in merged
        assert merged["gmp"] == expected
        assert (merged["gmp_low"], merged["gmp_high"]) == (None, None)

    def test_price_mismatch_or_unknown_company_adds_no_gmp_keys(self, entries):
        rows = [_row("Anjali Labtech", 100.0), _row("OYO", 30.0), _row("Anjali Labtech", None)]
        assert gmp.merge_gmp(rows, entries) == rows

    def test_a_value_wins_over_a_blank_duplicate(self):
        blank = {"name": "Acme", "price": 10.0, "gmp": None, "gmp_pct": None, "gmp_updated_at": None}
        value = {**blank, "name": "Acme IPO", "gmp": 2.0}
        for entries_ in ([blank, value], [value, blank]):
            assert gmp.merge_gmp([_row("Acme", 10.0)], entries_)[0]["gmp"] == 2.0

    def test_input_rows_are_not_mutated(self, entries):
        row = _row("Anjali Labtech", 539.0)
        gmp.merge_gmp([row], entries)
        assert "gmp" not in row


class TestFetch:
    async def test_failure_returns_no_entries(self, monkeypatch):
        import httpx

        real_client = httpx.AsyncClient

        def boom(_request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("down")

        monkeypatch.setattr(gmp.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(boom), **kw))
        assert await gmp.fetch_gmp_entries() == []


def test_investorgain_rows_carry_no_gmp_keys():
    html = (Path(__file__).parent / "fixtures" / "investorgain_ipo_gmp.html").read_text(encoding="utf-8", errors="replace")
    rows = scraper._parse_ipo_rows(html, ref=date(2026, 9, 6))
    assert rows
    assert not any(k.startswith("gmp") or k == "updated_on" for r in rows for k in r)


def test_rating_reads_the_renamed_cell_label():
    html = (
        "<table><tr><td data-label='Name'><a href='/gmp/acme-ipo/1/' title='Acme'>Acme</a></td>"
        "<td data-label='&amp;#128293;Rating'>&#128293;&#128293;&#128293;</td></tr></table>"
    )
    assert scraper._parse_ipo_rows(html, ref=REF)[0]["rating"] == 3


async def test_the_read_path_fetch_merges_gmp(monkeypatch):
    """`fetch_ipo_list` is what the deployed service runs when its stored rows are stale."""
    import httpx

    page = "".join(
        f"<tr><td data-label='Name'><a href='/gmp/{slug}/1/' title='{name}'>{name}</a></td><td data-label='Price (₹)'>{price}</td></tr>"
        for slug, name, price in [("acme-ipo", "Acme", 100), ("other-ipo", "Other", 50)]
    )

    real_client = httpx.AsyncClient

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=f"<table>{page}</table>")

    async def fake_entries():
        return [{"name": "Acme", "price": 100.0, "gmp": 7.0, "gmp_pct": 7.0, "gmp_updated_at": None}]

    monkeypatch.setattr(scraper.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(scraper, "fetch_gmp_entries", fake_entries)
    acme, other = await scraper.fetch_ipo_list()
    assert acme["gmp"] == 7.0
    assert not any(k.startswith("gmp") for k in other)


async def test_fetch_ipo_list_refuses_redirects_and_oversized_pages(monkeypatch):
    import httpx

    real_client = httpx.AsyncClient

    def redirect_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "https://evil.example/"})

    monkeypatch.setattr(scraper.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(redirect_handler), **kw))
    assert await scraper.fetch_ipo_list() == []

    def huge_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * (scraper.MAX_PAGE_BYTES + 1))

    monkeypatch.setattr(scraper.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(huge_handler), **kw))
    assert await scraper.fetch_ipo_list() == []


async def test_fetch_gmp_entries_refuses_redirects(monkeypatch):
    import httpx

    from app.ingestion.tier3_ipo_scraper import gmp

    real_client = httpx.AsyncClient

    def redirect_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "https://evil.example/"})

    monkeypatch.setattr(gmp.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(redirect_handler), **kw))
    assert await gmp.fetch_gmp_entries() == []


def test_a_row_without_gmp_leaves_the_stored_columns_alone():
    from app.services.ipo_service import _row_to_values

    values = _row_to_values({"slug": "a", "name": "A", "price": 10.0})
    assert values is not None
    assert not any(k.startswith("gmp") for k in values)


def _entry_(name: str, price: float, value: float) -> dict:
    return {"name": name, "price": price, "gmp": value, "gmp_pct": 5.0, "gmp_updated_at": None}


@pytest.mark.parametrize("price", [None, 0.0])
def test_an_unpriced_live_issue_matches_on_a_unique_name(price):
    rows = [{"name": "Acme IPO", "price": price, "status": "upcoming"}]
    assert gmp.merge_gmp(rows, [_entry_("Acme Ltd", 100.0, 7.0)])[0]["gmp"] == 7.0


def test_the_name_only_match_refuses_anything_ambiguous():
    entries = [_entry_("Acme", 100.0, 7.0)]
    closed = [{"name": "Acme", "price": None, "status": "closed"}]
    twice = [{"name": "Acme", "price": None, "status": "upcoming"}, {"name": "Acme SME", "price": 40.0, "status": "open"}]
    assert gmp.merge_gmp(closed, entries) == closed
    assert gmp.merge_gmp(twice, entries) == twice
    row = [{"name": "Acme", "price": None, "status": "upcoming"}]
    assert gmp.merge_gmp(row, [*entries, _entry_("Acme", 200.0, 9.0)]) == row
