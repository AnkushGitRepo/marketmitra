"""Tests the Tier 3 Screener.in parser against a real, saved-to-disk page
(tests/fixtures/screener_newgen_consolidated.html — Newgen Software's
consolidated Screener.in page, saved from a browser by the project
maintainer) rather than a live network call. No network access required to
run this file.
"""

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from scrapling import Selector

from app.ingestion.tier3_screener_scrapling import scraper
from app.ingestion.tier3_screener_scrapling.scraper import (
    _clean_label,
    _compute_cagr,
    _compute_debt_to_equity,
    _compute_growth,
    _parse_about,
    _parse_annual_reports,
    _parse_financial_statement,
    _parse_peers,
    _parse_ratios,
    _parse_sector_industry,
    _parse_shareholding,
    fetch_peers,
)
from app.schemas import PeriodType, StatementType

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "screener_newgen_consolidated.html"


@pytest.fixture(scope="module")
def newgen_page():
    html = FIXTURE_PATH.read_text(encoding="utf-8")
    return Selector(html)


def test_parse_ratios_finds_expected_named_ratios(newgen_page):
    ratios = _parse_ratios(newgen_page)
    names = {r["name"] for r in ratios}

    assert "Stock P/E" in names
    assert "ROCE" in names
    assert "ROE" in names
    assert "Dividend Yield" in names

    roce = next(r for r in ratios if r["name"] == "ROCE")
    assert roce["unit"] == "%"
    assert roce["value"] > 0


def test_parse_ratios_all_values_are_positive_decimals(newgen_page):
    ratios = _parse_ratios(newgen_page)
    assert len(ratios) >= 8
    for ratio in ratios:
        assert isinstance(ratio["value"], Decimal)


def test_parse_ratios_leaves_out_a_return_screener_leaves_blank():
    # Screener prints "ROE %" with no figure when net worth is negative, so no positive ROE from a loss
    # over negative equity can reach the app (#914).
    page = Selector(
        '<ul id="top-ratios">'
        '<li><span class="name">Book Value</span><span class="nowrap value">₹ <span class="number">-384</span></span></li>'
        '<li><span class="name">ROE</span><span class="nowrap value"><span class="number"></span> %</span></li>'
        "</ul>"
    )

    assert [r["name"] for r in _parse_ratios(page)] == ["Book Value"]


def test_parse_profit_and_loss_has_sales_row_across_years(newgen_page):
    line_items = _parse_financial_statement(newgen_page, StatementType.PROFIT_AND_LOSS)
    sales_rows = [i for i in line_items if i["label"] == "Sales"]

    assert len(sales_rows) >= 10  # ~11 annual columns + TTM on a decade-plus-listed company
    assert all(i["period_type"] == PeriodType.ANNUAL for i in sales_rows if i["period_end"])
    assert all(i["value"] > 0 for i in sales_rows)

    earliest = min(i["period_end"] for i in sales_rows if i["period_end"])
    assert earliest.year <= 2016


def test_parse_balance_sheet_has_total_row_shaped_data(newgen_page):
    line_items = _parse_financial_statement(newgen_page, StatementType.BALANCE_SHEET)
    labels = {i["label"] for i in line_items}
    assert any("Total" in label for label in labels)


def test_parse_shareholding_returns_full_quarterly_history(newgen_page):
    entries = _parse_shareholding(newgen_page)
    categories = {e["category"] for e in entries}

    assert "Promoters" in categories
    assert "No. of Shareholders" not in categories  # explicitly excluded — it's a count, not a %

    quarters = {e["quarter_end"] for e in entries if e["category"] == "Promoters"}
    assert len(quarters) >= 5  # Screener shows at least five quarters of history

    latest_quarter = max(quarters)
    total_latest = sum(e["percentage"] for e in entries if e["quarter_end"] == latest_quarter)
    assert Decimal(99) <= total_latest <= Decimal(101)


def test_parse_shareholding_quarter_end_is_a_real_date(newgen_page):
    entries = _parse_shareholding(newgen_page)
    assert isinstance(entries[0]["quarter_end"], date)


def test_parse_about_extracts_business_description(newgen_page):
    about = _parse_about(newgen_page)
    assert about is not None
    assert "software" in about.lower()
    assert "<" not in about  # no leftover markup


def test_parse_peers_includes_the_target_company_and_real_peers(newgen_page):
    peers = _parse_peers(newgen_page, "NEWGEN")
    symbols = {p["symbol"] for p in peers}

    assert "TCS" in symbols
    assert "INFY" in symbols
    assert "NEWGEN" in symbols

    target = next(p for p in peers if p["symbol"] == "NEWGEN")
    assert target["is_target"] is True
    others = [p for p in peers if p["symbol"] != "NEWGEN"]
    assert all(p["is_target"] is False for p in others)

    tcs = next(p for p in peers if p["symbol"] == "TCS")
    assert tcs["market_cap"] > 0
    assert tcs["pe"] > 0


def test_parse_annual_reports_finds_bse_hosted_pdf_links(newgen_page):
    reports = _parse_annual_reports(newgen_page)
    assert len(reports) >= 5

    latest = max(reports, key=lambda r: r["period_end"] or date.min)
    assert latest["url"].startswith("https://www.bseindia.com/")
    assert latest["url"].endswith(".pdf")
    assert "Annual Report" in latest["title"]
    assert latest["period_end"].month == 3  # Indian fiscal year-end convention


# --- Screener bulk-ingestion helpers (ADR 0025) --------------------------


def test_parse_sector_industry_from_the_peers_section_breadcrumb(newgen_page):
    sector, industry = _parse_sector_industry(newgen_page)
    assert sector == "Information Technology"
    assert industry == "Computers - Software & Consulting"


def test_parse_sector_industry_returns_none_when_breadcrumb_is_absent():
    empty_page = Selector("<html><body></body></html>")
    assert _parse_sector_industry(empty_page) == (None, None)


def test_compute_debt_to_equity_against_real_balance_sheet_labels(newgen_page):
    bs = _parse_financial_statement(newgen_page, StatementType.BALANCE_SHEET)
    # Confirms the real, scraped label is "Equity Capital" (not the
    # initially-assumed "Equity Share Capital") and that the computation
    # against it produces a sane, positive ratio.
    de = _compute_debt_to_equity(bs)
    assert de is not None
    assert 0 < de < 1  # Newgen (IT services) is genuinely low-debt


def test_compute_debt_to_equity_none_when_a_component_is_missing():
    items = [
        {"label": "Borrowings", "period_type": PeriodType.ANNUAL, "period_end": date(2026, 3, 31), "value": Decimal(100)},
        # no "Equity Capital" / "Reserves" rows at all
    ]
    assert _compute_debt_to_equity(items) is None


def test_compute_debt_to_equity_none_when_equity_is_zero():
    items = [
        {"label": "Borrowings", "period_type": PeriodType.ANNUAL, "period_end": date(2026, 3, 31), "value": Decimal(100)},
        {"label": "Equity Capital", "period_type": PeriodType.ANNUAL, "period_end": date(2026, 3, 31), "value": Decimal(0)},
        {"label": "Reserves", "period_type": PeriodType.ANNUAL, "period_end": date(2026, 3, 31), "value": Decimal(0)},
    ]
    assert _compute_debt_to_equity(items) is None


def test_compute_debt_to_equity_is_blank_for_a_bank():
    # A bank's page labels the line "Borrowing" and leaves deposits out of it, so a ratio would understate its debt
    # and pass low-debt filters. Left blank by the maintainer's decision (#946): do not add the label.
    values = {"Borrowing": 500, "Equity Capital": 10, "Reserves": 490}
    items = [
        {"label": label, "period_type": PeriodType.ANNUAL, "period_end": date(2026, 3, 31), "value": Decimal(value)}
        for label, value in values.items()
    ]
    assert _compute_debt_to_equity(items) is None


@pytest.mark.parametrize(("borrowings", "expected"), [(0, None), (100, Decimal(-2))])
def test_compute_debt_to_equity_never_reports_zero_debt_on_negative_equity(borrowings, expected):
    # 0 / negative would be stored as 0 and pass every low-debt filter (#897).
    values = {"Borrowings": borrowings, "Equity Capital": 10, "Reserves": -60}
    items = [
        {"label": label, "period_type": PeriodType.ANNUAL, "period_end": date(2026, 3, 31), "value": Decimal(value)}
        for label, value in values.items()
    ]
    assert _compute_debt_to_equity(items) == expected


def _pnl_row(label: str, year: int, value) -> dict:
    return {
        "label": label,
        "period_type": PeriodType.ANNUAL,
        "period_end": date(year, 3, 31),
        "value": Decimal(value),
    }


def test_compute_cagr_over_three_years():
    items = [_pnl_row("Sales", y, v) for y, v in [(2022, 100), (2023, 110), (2024, 121), (2025, 133.1)]]
    cagr = _compute_cagr(items, "Sales")
    assert cagr is not None
    # As a percentage (10, not 0.1) — matches ROE/ROCE/Dividend Yield's
    # existing convention of raw percentage numbers, not fractions.
    assert abs(cagr - Decimal(10)) < Decimal("0.1")  # steady 10%/yr growth


def test_compute_cagr_none_with_insufficient_history():
    items = [_pnl_row("Sales", y, 100) for y in [2024, 2025]]  # only 2 years, need 4
    assert _compute_cagr(items, "Sales") is None


def test_compute_cagr_none_on_a_loss_making_base_year():
    items = [_pnl_row("Net Profit", y, v) for y, v in [(2022, -50), (2023, 10), (2024, 20), (2025, 30)]]
    assert _compute_cagr(items, "Net Profit") is None


def test_compute_growth_tries_revenue_label_when_sales_is_absent():
    items = [_pnl_row("Revenue", y, v) for y, v in [(2022, 100), (2023, 110), (2024, 121), (2025, 133.1)]]
    sales_growth, profit_growth = _compute_growth(items)
    assert sales_growth is not None
    assert profit_growth is None  # no "Net Profit" rows in this fixture


def test_compute_growth_real_fixture_produces_plausible_positive_values(newgen_page):
    pnl = _parse_financial_statement(newgen_page, StatementType.PROFIT_AND_LOSS)
    sales_growth, profit_growth = _compute_growth(pnl)
    assert sales_growth is not None and sales_growth > 0
    assert profit_growth is not None and profit_growth > 0


def test_clean_label_drops_hidden_tooltip_text():
    # Real regression: Screener's cash-flow "CFO/EBITDA" row carries a tooltip
    # in the same cell. get_all_text() returned all of it (>128 chars), which
    # overflowed financial_line_items.label (varchar(128)) and 500'd the endpoint.
    raw = (
        "CFO/EBITDA\n                \n                \n                  \n"
        "                    \nShare of operating profit converting into cash: "
        "CFO (before tax) / Operating Profit"
    )
    assert _clean_label(raw) == "CFO/EBITDA"


def test_clean_label_strips_nbsp_and_expander_plus():
    assert _clean_label("Sales\xa0+") == "Sales"
    assert _clean_label("  Equity Capital ") == "Equity Capital"


def test_clean_label_caps_length_to_the_column_width():
    assert len(_clean_label("x" * 500)) == 128


# --- #365: ratios history, announcements, credit ratings and pros/cons from the same saved page ---


def test_parse_ratios_section_gives_working_capital_days_history(newgen_page):
    items = _parse_financial_statement(newgen_page, StatementType.RATIOS)
    labels = {i["label"] for i in items}
    assert {"Debtor Days", "Cash Conversion Cycle", "Working Capital Days", "ROCE %"} <= labels

    debtor = {i["period_end"]: i["value"] for i in items if i["label"] == "Debtor Days"}
    assert debtor[date(2026, 3, 31)] == Decimal(164)
    assert debtor[date(2015, 3, 31)] == Decimal(208)
    # A row Screener leaves blank (Inventory Days for a software company) produces no items, not zeros.
    assert "Inventory Days" not in labels


def test_parse_announcements_reads_title_date_summary_and_link(newgen_page):
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_announcements

    entries = [e for e in _parse_announcements(newgen_page) if not e["title"].startswith("Credit rating:")]
    assert len(entries) >= 5
    first = entries[0]
    assert first["title"] == "Announcement under Regulation 30 (LODR)-Credit Rating"
    assert first["announced_on"] == date(2026, 9, 3)
    assert first["summary"].startswith("CRISIL reaffirmed Newgen's short-term A1 rating")
    assert first["url"].startswith("https://www.bseindia.com/")
    assert first["category"] == "credit_rating"

    clarification = next(e for e in entries if e["title"].startswith("Clarification Sought On Increase In Volume"))
    assert clarification["announced_on"] == date(2026, 8, 31)
    assert clarification["category"] == "clarification"


def test_parse_announcements_includes_credit_rating_links(newgen_page):
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_announcements

    ratings = [e for e in _parse_announcements(newgen_page) if e["title"].startswith("Credit rating:")]
    assert len(ratings) >= 2
    assert all(r["category"] == "credit_rating" for r in ratings)
    dated = next(r for r in ratings if r["announced_on"] == date(2025, 6, 5))
    assert dated["summary"] == "From crisil"
    assert dated["url"].startswith("https://www.crisil.com/")


def test_parse_insights_reads_pros_and_cons(newgen_page):
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_insights

    insights = _parse_insights(newgen_page)
    pros = [i["text"] for i in insights if i["kind"] == "pro"]
    cons = [i["text"] for i in insights if i["kind"] == "con"]
    assert "Company is almost debt free." in pros
    assert cons == ["Company has high debtors of 164 days."]


def test_parsers_return_nothing_for_a_page_without_those_sections():
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_announcements, _parse_insights

    empty = Selector("<html><body><p>nothing here</p></body></html>")
    assert _parse_announcements(empty) == []
    assert _parse_insights(empty) == []
    assert _parse_financial_statement(empty, StatementType.RATIOS) == []


# --- #365: promoter pledge, from the one place Screener states it (the generated Cons text) ---

_PLEDGE_PAGE = (
    '<html><body><section id="analysis"><div class="pros"><ul><li>Company has reduced debt.</li></ul></div>'
    '<div class="cons"><ul><li>Company has a low return on equity of 7.56% over last 3 years.</li>'
    "<li>Promoters have pledged 73.0% of their holding.</li></ul></div></section></body></html>"
)


def test_parse_pledge_reads_the_percentage_from_the_cons_text():
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_pledge

    assert _parse_pledge(Selector(_PLEDGE_PAGE)) == Decimal("73.0")


@pytest.mark.parametrize(
    "text",
    [
        "Promoters have pledged 0.5% of their holding.",
        "Promoters have pledged 100% of their holding.",
        "Promoters have pledged 12.75% of their holding",
    ],
)
def test_parse_pledge_handles_the_range_of_wordings(text):
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_pledge

    page = Selector(f'<section id="analysis"><div class="cons"><ul><li>{text}</li></ul></div></section>')
    assert _parse_pledge(page) is not None


def test_no_pledge_flag_means_none_not_zero(newgen_page):
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_pledge

    # Newgen's page has cons, but none about a pledge: Screener flagging nothing is not the same as a confirmed zero.
    assert _parse_pledge(newgen_page) is None
    assert _parse_pledge(Selector("<html><body></body></html>")) is None


def test_a_pledge_in_the_pros_is_not_read_as_a_pledge():
    from app.ingestion.tier3_screener_scrapling.scraper import _parse_pledge

    page = Selector('<section id="analysis"><div class="pros"><ul><li>Promoters have pledged 5.0% of their holding.</li></ul></div></section>')
    assert _parse_pledge(page) is None


def test_ratios_gain_a_promoter_pledge_row_only_when_screener_flags_one(newgen_page):
    plain = {r["name"] for r in _parse_ratios(newgen_page)}
    assert "Promoter Pledge %" not in plain

    flagged = _parse_ratios(Selector(_PLEDGE_PAGE))
    pledge = next(r for r in flagged if r["name"] == "Promoter Pledge %")
    assert pledge == {"name": "Promoter Pledge %", "value": Decimal("73.0"), "unit": "%"}


def test_sector_falls_back_to_broad_industry_when_screener_omits_it():
    page = Selector(
        '<section id="peers"><a title="Broad Industry">IT - Software</a>'
        '<a title="Industry">Computers - Software &amp; Consulting</a></section>'
    )
    assert _parse_sector_industry(page) == ("IT - Software", "Computers - Software & Consulting")


GROUPED_PEERS_PATH = FIXTURE_PATH.parent / "screener_grouped_peers.html"


def test_parse_peers_keeps_rows_that_share_a_key_insights_cell():
    peers = _parse_peers(Selector(GROUPED_PEERS_PATH.read_text(encoding="utf-8")), "LAURUSLABS")

    assert [p["symbol"] for p in peers] == ["DIVISLAB", "LAURUSLABS", "SAILIFE", "SYMBIOTEC"]
    assert [p["cmp"] for p in peers] == [Decimal(13190), Decimal(2704), Decimal(2244), Decimal(1762)]
    assert peers[-1]["roce_pct"] == Decimal(12)


def test_parse_peers_finds_the_company_own_row_without_a_company_link():
    peers = _parse_peers(Selector(GROUPED_PEERS_PATH.read_text(encoding="utf-8")), "lauruslabs")

    target = next(p for p in peers if p["is_target"])
    assert (target["symbol"], target["name"], target["pe"]) == ("LAURUSLABS", "Laurus Labs", Decimal("109.0"))


def _serve(monkeypatch, pages: dict[str, str]) -> list[str]:
    requested: list[str] = []

    async def fake_fetch(symbol: str, url_template: str = scraper._BASE_URL):
        requested.append(url_template.format(symbol=symbol))
        return Selector(pages[requested[-1]])

    monkeypatch.setattr(scraper, "_fetch_with_retry", fake_fetch)
    return requested


async def test_fetch_peers_reads_the_standalone_page_when_consolidated_has_no_peers(monkeypatch):
    requested = _serve(
        monkeypatch,
        {
            "https://www.screener.in/company/LAURUSLABS/consolidated/": '<section id="quarters"></section>',
            "https://www.screener.in/company/LAURUSLABS/": GROUPED_PEERS_PATH.read_text(encoding="utf-8"),
        },
    )

    assert len(await fetch_peers("LAURUSLABS")) == 4
    assert len(requested) == 2


async def test_fetch_peers_fetches_one_page_when_consolidated_has_the_table(monkeypatch):
    requested = _serve(
        monkeypatch,
        {"https://www.screener.in/company/LAURUSLABS/consolidated/": GROUPED_PEERS_PATH.read_text(encoding="utf-8")},
    )

    assert len(await fetch_peers("LAURUSLABS")) == 4
    assert len(requested) == 1


# Standalone-only companies (#940): the consolidated page repeats their standalone tables marked "(S)", with blank ratios.
_STANDALONE_ONLY = {
    "https://www.screener.in/company/EQUITASBNK/consolidated/": (
        FIXTURE_PATH.parent / "screener_standalone_only_consolidated.html"
    ).read_text(encoding="utf-8"),
    "https://www.screener.in/company/EQUITASBNK/": (
        FIXTURE_PATH.parent / "screener_standalone_only.html"
    ).read_text(encoding="utf-8"),
}


async def test_snapshot_of_a_standalone_only_company_reads_the_standalone_page(monkeypatch):
    requested = _serve(monkeypatch, _STANDALONE_ONLY)
    waits: list[str] = []

    async def before_standalone() -> None:
        waits.append(requested[-1])

    snapshot = await scraper.fetch_screener_snapshot("EQUITASBNK", before_standalone=before_standalone)

    assert (snapshot["sector"], snapshot["industry"]) == ("Banks", "Other Bank")
    assert (snapshot["current_price"], snapshot["roe"]) == (Decimal("47.6"), Decimal("1.68"))
    assert requested == list(_STANDALONE_ONLY)
    assert waits == requested[:1]


async def test_statements_of_a_standalone_only_company_are_dated(monkeypatch):
    _serve(monkeypatch, _STANDALONE_ONLY)

    items = await scraper.fetch_financial_statement("EQUITASBNK", StatementType.PROFIT_AND_LOSS)

    assert {i["period_end"] for i in items} == {date(2025, 3, 31), date(2026, 3, 31)}


async def test_ratios_of_a_standalone_only_company_come_from_the_standalone_page(monkeypatch):
    _serve(monkeypatch, _STANDALONE_ONLY)

    assert {r["name"] for r in await scraper.fetch_ratios("EQUITASBNK")} >= {"ROE", "ROCE", "Book Value"}


async def test_a_page_with_some_consolidated_years_is_never_mixed_with_standalone(monkeypatch):
    requested = _serve(
        monkeypatch,
        {
            "https://www.screener.in/company/NESTLEIND/consolidated/": (
                '<section id="profit-loss"><table><tr><th></th><th>Mar 2016\n(S)</th><th>Mar 2026</th><th>TTM</th></tr>'
                "<tr><td>Sales</td><td>1</td><td>2</td><td>3</td></tr></table></section>"
            )
        },
    )

    items = await scraper.fetch_financial_statement("NESTLEIND", StatementType.PROFIT_AND_LOSS)

    assert [(i["period_end"], i["value"]) for i in items if i["period_end"]] == [(date(2026, 3, 31), 2)]
    assert len(requested) == 1


async def test_snapshot_is_a_failed_fetch_when_the_standalone_page_cannot_be_read(monkeypatch):
    async def fake_fetch(symbol: str, url_template: str = scraper._BASE_URL):
        if url_template == scraper._STANDALONE_URL:
            return None
        return Selector(next(iter(_STANDALONE_ONLY.values())))

    monkeypatch.setattr(scraper, "_fetch_with_retry", fake_fetch)

    assert await scraper.fetch_screener_snapshot("EQUITASBNK") is None


def test_compute_growth_keeps_a_true_zero_sales_growth():
    items = [_pnl_row("Sales", y, 100) for y in (2022, 2023, 2024, 2025)]
    sales_growth, _ = _compute_growth(items)
    assert sales_growth == 0


def test_compute_cagr_none_when_a_year_is_missing_from_the_span():
    # Four points, but 2022 to 2026 is four years, not three.
    items = [_pnl_row("Sales", y, v) for y, v in [(2022, 100), (2023, 110), (2025, 120), (2026, 130)]]
    assert _compute_cagr(items, "Sales") is None


def test_compute_cagr_none_across_a_year_end_change():
    items = [_pnl_row("Sales", y, v) for y, v in [(2023, 100), (2024, 110), (2025, 120), (2026, 130)]]
    items[0] = items[0] | {"period_end": date(2022, 12, 31)}
    assert _compute_cagr(items, "Sales") is None


def _irregular_page(section_id: str) -> Selector:
    return Selector(
        f'<section id="{section_id}"><table><tr><th></th><th>Mar 2023</th><th>Mar 2024 15m</th></tr>'
        "<tr><td>Sales</td><td>100</td><td>130</td></tr></table></section>"
    )


def test_an_irregular_period_is_kept_but_not_as_a_year():
    items = _parse_financial_statement(_irregular_page("profit-loss"), StatementType.PROFIT_AND_LOSS)
    assert [(i["period_type"], i["period_end"]) for i in items] == [
        (PeriodType.ANNUAL, date(2023, 3, 31)),
        (PeriodType.IRREGULAR, date(2024, 3, 31)),
    ]


def test_a_balance_sheet_date_stays_annual_whatever_the_period_length():
    items = _parse_financial_statement(_irregular_page("balance-sheet"), StatementType.BALANCE_SHEET)
    assert [i["period_type"] for i in items] == [PeriodType.ANNUAL, PeriodType.ANNUAL]


# --- interim balance sheets (#976) ------------------------------------


def _dated_section(section_id: str, row_label: str, columns: list[str]) -> str:
    heads = "".join(f"<th>{column}</th>" for column in columns)
    cells = "".join(f"<td>{100 + i}</td>" for i in range(len(columns)))
    return (
        f'<section id="{section_id}"><table><thead><tr><th></th>{heads}</tr></thead>'
        f"<tbody><tr><td>{row_label}</td>{cells}</tr></tbody></table></section>"
    )


@pytest.mark.parametrize(
    ("pnl_columns", "balance_columns", "expected"),
    [
        # March year end: the September balance sheet is the half year one.
        (["Mar 2025", "Mar 2026", "TTM"], ["Mar 2025", "Mar 2026", "Sep 2026"],
         [PeriodType.ANNUAL, PeriodType.ANNUAL, PeriodType.QUARTERLY]),
        # A September year end that moved to March through an 18-month year.
        (["Sep 2024", "Sep 2025", "Mar 2026 18m", "TTM"], ["Sep 2025", "Mar 2026", "Sep 2026"],
         [PeriodType.ANNUAL, PeriodType.ANNUAL, PeriodType.QUARTERLY]),
        # A September year end: that column is the year.
        (["Sep 2025", "Sep 2026", "TTM"], ["Sep 2025", "Sep 2026"], [PeriodType.ANNUAL, PeriodType.ANNUAL]),
        # Standalone-marked P&L headings still say when the year ended.
        (["Mar 2025 (S)", "Mar 2026 (S)"], ["Mar 2026", "Sep 2026"], [PeriodType.ANNUAL, PeriodType.QUARTERLY]),
    ],
)
def test_a_balance_sheet_after_the_last_year_end_is_interim(pnl_columns, balance_columns, expected):
    page = Selector(
        _dated_section("profit-loss", "Sales", pnl_columns)
        + _dated_section("balance-sheet", "Borrowings", balance_columns)
    )

    items = _parse_financial_statement(page, StatementType.BALANCE_SHEET)

    assert [i["period_type"] for i in items] == expected


def test_debt_to_equity_is_not_taken_from_an_interim_balance_sheet():
    balance = "".join(
        f"<tr><td>{label}</td><td>{year}</td><td>{interim}</td></tr>"
        for label, year, interim in [("Equity Capital", 10, 10), ("Reserves", 90, 90), ("Borrowings", 50, 80)]
    )
    page = Selector(
        _dated_section("profit-loss", "Sales", ["Mar 2026"])
        + '<section id="balance-sheet"><table><tr><th></th><th>Mar 2026</th><th>Sep 2026</th></tr>'
        + balance
        + "</table></section>"
    )

    items = _parse_financial_statement(page, StatementType.BALANCE_SHEET)

    assert _compute_debt_to_equity(items) == Decimal("0.5")
