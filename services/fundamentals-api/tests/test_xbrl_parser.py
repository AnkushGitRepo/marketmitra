from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from app.ingestion.xbrl_parser import (
    extract_cumulative_facts,
    extract_facts,
    map_facts_to_line_items,
)
from app.schemas import PeriodType, StatementType

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "sample_xbrl_result.xml"


def test_extract_facts_reads_tagged_numeric_facts():
    xml_bytes = FIXTURE_PATH.read_bytes()
    facts = extract_facts(xml_bytes, date(2026, 6, 30), PeriodType.QUARTERLY)

    assert facts["RevenueFromOperations"] == Decimal(2385000000)
    assert facts["EarningsPerShareBasic"] == Decimal("17.35")
    assert "SomeFutureTaxonomyTagWeDontMapYet" in facts


def test_map_facts_splits_recognized_from_raw():
    xml_bytes = FIXTURE_PATH.read_bytes()
    facts = extract_facts(xml_bytes, date(2026, 6, 30), PeriodType.QUARTERLY)
    line_items, raw_tags = map_facts_to_line_items(facts)

    revenue_items = [i for i in line_items if i["label"] == "Revenue from Operations"]
    assert len(revenue_items) == 1
    assert revenue_items[0]["statement_type"] == StatementType.PROFIT_AND_LOSS
    # Raw fact is in absolute rupees (2,385,000,000); scaled to crore (238.5)
    # to match every other source feeding this table (Tier 3/Screener.in).
    assert revenue_items[0]["value"] == Decimal("238.5")

    assert "SomeFutureTaxonomyTagWeDontMapYet" in raw_tags
    assert all(item["label"] != "SomeFutureTaxonomyTagWeDontMapYet" for item in line_items)


def test_eps_is_never_scaled_into_crore():
    """EPS is a per-share rupee figure, not a monetary aggregate — dividing
    it by 1 crore would be wrong, unlike every other mapped P&L value."""
    xml_bytes = FIXTURE_PATH.read_bytes()
    facts = extract_facts(xml_bytes, date(2026, 6, 30), PeriodType.QUARTERLY)
    line_items, _raw = map_facts_to_line_items(facts)

    eps_items = [i for i in line_items if i["label"] == "EPS (Basic)"]
    assert len(eps_items) == 1
    assert eps_items[0]["value"] == Decimal("17.35")


def test_unrecognized_tags_are_never_silently_dropped():
    xml_bytes = FIXTURE_PATH.read_bytes()
    facts = extract_facts(xml_bytes, date(2026, 6, 30), PeriodType.QUARTERLY)
    line_items, raw_tags = map_facts_to_line_items(facts)

    mapped_tag_count = len(facts) - len(raw_tags)
    assert mapped_tag_count == len(line_items)


# --- the context decides which figure is read (#970) --------------------


def _context(context_id: str, period: str, segment: str = "") -> str:
    return (
        f'<xbrli:context id="{context_id}"><xbrli:entity>'
        f'<xbrli:identifier scheme="x">1</xbrli:identifier>{segment}</xbrli:entity>'
        f"<xbrli:period>{period}</xbrli:period></xbrli:context>"
    )


def _duration(start: str, end: str) -> str:
    return f"<xbrli:startDate>{start}</xbrli:startDate><xbrli:endDate>{end}</xbrli:endDate>"


def _document(*facts: tuple[str, str, int]) -> bytes:
    """A half-year filing to 30 Sep 2026: the quarter, the year to date, last year's quarter, both balance sheet dates
    and a segment breakdown. Facts are (tag, context id, value), written in the order given."""
    segment = "<xbrli:segment><x:member>Retail</x:member></xbrli:segment>"
    contexts = "".join(
        [
            _context("Quarter", _duration("2026-07-01", "2026-09-30")),
            _context("YearToDate", _duration("2026-04-01", "2026-09-30")),
            _context("PriorQuarter", _duration("2025-07-01", "2025-09-30")),
            _context("Now", "<xbrli:instant>2026-09-30</xbrli:instant>"),
            _context("YearEnd", "<xbrli:instant>2026-03-31</xbrli:instant>"),
            _context("SegmentQuarter", _duration("2026-07-01", "2026-09-30"), segment),
        ]
    )
    body = "".join(f'<x:{tag} contextRef="{ref}">{value}</x:{tag}>' for tag, ref, value in facts)
    return (
        f'<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:x="urn:x">{contexts}{body}</xbrli:xbrl>'
    ).encode()


_HALF_YEAR = _document(
    ("RevenueFromOperations", "Quarter", 100),
    ("RevenueFromOperations", "YearToDate", 190),
    ("RevenueFromOperations", "PriorQuarter", 80),
    ("RevenueFromOperations", "SegmentQuarter", 40),
    ("TotalAssets", "Now", 500),
    ("TotalAssets", "YearEnd", 450),
)


@pytest.mark.parametrize(
    ("period_type", "tag", "expected"),
    [
        (PeriodType.QUARTERLY, "RevenueFromOperations", 100),
        (PeriodType.IRREGULAR, "RevenueFromOperations", 190),  # the half year
        (None, "TotalAssets", 500),  # a balance on the period end
    ],
)
def test_extract_facts_reads_the_context_that_matches_the_period(period_type, tag, expected):
    facts = extract_facts(_HALF_YEAR, date(2026, 9, 30), period_type)

    assert facts == {tag: Decimal(expected)}


def test_year_to_date_figure_is_not_read_as_a_quarter_when_the_quarter_is_missing():
    xml = _document(("RevenueFromOperations", "YearToDate", 190))

    assert extract_facts(xml, date(2026, 9, 30), PeriodType.QUARTERLY) == {}


def test_a_full_year_is_twelve_months_not_the_last_quarter():
    contexts = _context("Q4", _duration("2026-01-01", "2026-03-31")) + _context("FY", _duration("2025-04-01", "2026-03-31"))
    xml = (
        '<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance">'
        f'{contexts}<OtherIncome contextRef="FY">400</OtherIncome><OtherIncome contextRef="Q4">90</OtherIncome></xbrli:xbrl>'
    ).encode()

    assert extract_facts(xml, date(2026, 3, 31), PeriodType.ANNUAL) == {"OtherIncome": Decimal(400)}


# --- an interim cash flow runs from the start of the financial year (#985) ---

_CFO = "CashFlowsFromUsedInOperatingActivities"


@pytest.mark.parametrize(
    ("start", "period_type"),
    [
        ("2026-07-01", PeriodType.QUARTERLY),  # a first quarter's year to date is the quarter
        ("2026-04-01", PeriodType.IRREGULAR),  # six months
        ("2026-01-01", PeriodType.IRREGULAR),  # nine months
        ("2025-10-01", PeriodType.ANNUAL),
    ],
)
def test_cumulative_facts_are_labelled_by_the_span_of_their_context(start, period_type):
    xml = (
        '<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance">'
        f'{_context("C", _duration(start, "2026-09-30"))}<{_CFO} contextRef="C">70</{_CFO}></xbrli:xbrl>'
    ).encode()

    assert extract_cumulative_facts(xml, date(2026, 9, 30)) == ({_CFO: Decimal(70)}, period_type)


def test_cumulative_facts_take_the_year_to_date_over_the_quarter_and_ignore_breakdowns():
    xml = _document(
        (_CFO, "Quarter", 30), (_CFO, "YearToDate", 70), (_CFO, "SegmentQuarter", 5), (_CFO, "PriorQuarter", 9)
    )

    assert extract_cumulative_facts(xml, date(2026, 9, 30)) == ({_CFO: Decimal(70)}, PeriodType.IRREGULAR)


def test_a_longer_context_without_cash_flow_figures_does_not_decide_the_span():
    xml = _document((_CFO, "Quarter", 30), ("RevenueFromOperations", "YearToDate", 190))

    assert extract_cumulative_facts(xml, date(2026, 9, 30)) == ({_CFO: Decimal(30)}, PeriodType.QUARTERLY)


def test_no_cumulative_facts_without_a_cash_flow_context_ending_on_the_date():
    xml = _document(("RevenueFromOperations", "YearToDate", 190))

    assert extract_cumulative_facts(xml, date(2026, 9, 30)) == ({}, None)
