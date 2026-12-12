"""The Screener peers table is parsed by column *header*, not by position.

Screener serves sector-specific peer tables: TCS's has seven IT-services KPI
columns (BFSI mix, Americas share, client counts, attrition, order TCV) before
the standard CMP / P/E / market-cap columns. A positional parse shifted every
value into the wrong field (#521). These tests pin the header-based behaviour
against a real saved table and against small synthetic ones.
"""

from decimal import Decimal
from pathlib import Path

import pytest
from scrapling import Selector

from app.ingestion.tier3_screener_scrapling.scraper import _parse_peers

FIXTURES = Path(__file__).parent / "fixtures"
STANDARD_HEADERS = [
    "Rs. CMP Current Price",
    "P/E Price to Earning",
    "Rs.Cr. Mar Cap Market Capitalization",
    "Div Yld Dividend yield",
    "Rs.Cr. NP Qtr Net Profit latest quarter",
    "Qtr Profit Var YOY Quarterly profit growth",
    "Rs.Cr. Sales Qtr Sales latest quarter",
    "Qtr Sales Var YOY Quarterly sales growth",
    "ROCE Return on capital employed",
]
STANDARD_CELLS = ["2,647", "17.5", "9,57,563", "2.42%", "13,934", "7%", "73,188", "11%", "63%"]


@pytest.fixture(scope="module")
def tcs_peers():
    page = Selector((FIXTURES / "screener_tcs_sector_peers.html").read_text(encoding="utf-8"))
    return _parse_peers(page, "TCS")


def _table(headers: list[str], rows: list[list[str]], symbol: str = "TCS") -> Selector:
    head = "".join(f"<th>{h}</th>" for h in headers)
    body = "".join(
        f'<tr data-row-company-id="{i}"><td><a href="/company/{symbol}/consolidated/">{symbol} Ltd</a></td>'
        + "".join(f"<td>{c}</td>" for c in row)
        + "</tr>"
        for i, row in enumerate(rows, start=1)
    )
    return Selector(
        f'<section id="peers"><table><tr><th>Name</th>{head}</tr>{body}</table></section>'
    )


def test_real_sector_table_maps_every_standard_column_by_header(tcs_peers):
    target = next(p for p in tcs_peers if p["is_target"])
    assert target["symbol"] == "TCS"
    assert target["cmp"] == Decimal(2647)
    assert target["pe"] == Decimal("17.5")
    assert target["market_cap"] == Decimal(957563)
    assert target["div_yield"] == Decimal("2.42")
    assert target["net_profit_qtr"] == Decimal(13934)
    assert target["qtr_profit_var_pct"] == Decimal(7)
    assert target["sales_qtr"] == Decimal(73188)
    assert target["qtr_sales_var_pct"] == Decimal(11)
    assert target["roce_pct"] == Decimal(63)


def test_real_sector_table_reads_peer_names_and_symbols(tcs_peers):
    by_symbol = {p["symbol"]: p for p in tcs_peers}
    assert {"TCS", "INFY", "HCLTECH", "WIPRO", "TECHM", "LTM", "COFORGE"} <= set(by_symbol)
    assert by_symbol["INFY"]["name"] == "Infosys"
    assert by_symbol["HCLTECH"]["name"] == "HCL Technologies"
    assert (
        by_symbol["TCS"]["name"] == "TCS"
    )  # the page's own row has no name link, only a "Source" link
    assert not any(p["name"] == "Source" for p in tcs_peers)


def test_real_sector_table_never_stores_a_growth_figure_that_is_really_a_market_cap(tcs_peers):
    assert len(tcs_peers) == 7
    assert all(p["pe"] is not None and p["market_cap"] is not None for p in tcs_peers)
    assert all(
        abs(p["qtr_sales_var_pct"]) < 1000 for p in tcs_peers if p["qtr_sales_var_pct"] is not None
    )


def test_extra_leading_columns_do_not_shift_values():
    page = _table(["BFSI Mix", "Attrition", *STANDARD_HEADERS], [["33%", "13%", *STANDARD_CELLS]])
    (row,) = _parse_peers(page, "TCS")
    assert (row["cmp"], row["pe"], row["market_cap"], row["roce_pct"]) == (
        Decimal(2647),
        Decimal("17.5"),
        Decimal(957563),
        Decimal(63),
    )


def test_a_kpi_header_that_merely_contains_a_standard_word_is_not_mistaken_for_it():
    page = _table(["Order P/E style KPI", *STANDARD_HEADERS], [["999", *STANDARD_CELLS]])
    (row,) = _parse_peers(page, "TCS")
    assert row["pe"] == Decimal("17.5")


def test_an_optional_column_that_is_absent_is_none_not_a_shifted_neighbour():
    headers = [h for h in STANDARD_HEADERS if not h.startswith("Div Yld")]
    cells = [c for c, h in zip(STANDARD_CELLS, STANDARD_HEADERS) if not h.startswith("Div Yld")]
    (row,) = _parse_peers(_table(headers, [cells]), "TCS")
    assert row["div_yield"] is None
    assert row["net_profit_qtr"] == Decimal(13934)


@pytest.mark.parametrize("missing", ["Rs. CMP", "P/E Price", "Rs.Cr. Mar Cap"])
def test_a_table_missing_a_core_header_stores_nothing(missing):
    keep = [(h, c) for h, c in zip(STANDARD_HEADERS, STANDARD_CELLS) if not h.startswith(missing)]
    page = _table([h for h, _ in keep], [[c for _, c in keep]])
    assert _parse_peers(page, "TCS") == []


def test_a_row_whose_cells_do_not_line_up_with_the_headers_is_skipped():
    page = _table(STANDARD_HEADERS, [STANDARD_CELLS, STANDARD_CELLS[:-2]])
    assert len(_parse_peers(page, "TCS")) == 1


def test_a_row_with_no_company_link_is_skipped():
    head = "".join(f"<th>{h}</th>" for h in STANDARD_HEADERS)
    cells = "".join(f"<td>{c}</td>" for c in STANDARD_CELLS)
    page = Selector(
        f'<section id="peers"><table><tr>{head}</tr><tr data-row-company-id="1">{cells}</tr></table></section>'
    )
    assert _parse_peers(page, "TCS") == []


def test_a_table_with_no_header_row_stores_nothing():
    cells = "".join(f"<td>{c}</td>" for c in STANDARD_CELLS)
    page = Selector(
        f'<section id="peers"><table><tr data-row-company-id="1"><td><a href="/company/TCS/">TCS</a></td>{cells}</tr></table></section>'
    )
    assert _parse_peers(page, "TCS") == []
