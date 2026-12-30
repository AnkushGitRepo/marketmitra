"""Generic XBRL instance-document parser for NSE/BSE quarterly result filings.

**Honest limitation, stated plainly rather than glossed over:** the fact
*extraction* mechanics below (walking the instance document, pulling every
tagged, `contextRef`-bearing numeric fact by its element local-name) are
real and were tested against a hand-built fixture matching the real
Ind-AS/XBRL structure NSE/BSE filings use (see
`tests/fixtures/sample_xbrl_result.xml` and `tests/test_xbrl_parser.py`).

The `TAXONOMY_TAG_MAP` below — which maps taxonomy element names to our
`FinancialLineItem` labels — is a best-effort starting set of the tag names
most commonly seen in Ind-AS Capital Markets taxonomy filings. It has *not*
been validated against a real downloaded filing, because NSE blocked this
project's dev environment at the network edge before any filing could be
fetched (see `tier1_nse_bse.py`'s module docstring). Any tag this map
doesn't recognize is still returned, under `raw_tags`, so nothing is
silently dropped — but before trusting the mapped fields in production,
run this against a handful of real filings and correct the map.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation

from lxml import etree

from app.schemas import PeriodType, StatementType

# element local-name -> (statement_type, our line-item label)
# Best-effort starting set — see module docstring.
TAXONOMY_TAG_MAP: dict[str, tuple[StatementType, str]] = {
    # Profit & Loss
    "RevenueFromOperations": (StatementType.PROFIT_AND_LOSS, "Revenue from Operations"),
    "OtherIncome": (StatementType.PROFIT_AND_LOSS, "Other Income"),
    "TotalIncome": (StatementType.PROFIT_AND_LOSS, "Total Income"),
    "TotalExpenses": (StatementType.PROFIT_AND_LOSS, "Total Expenses"),
    "ProfitBeforeExceptionalItemsAndTax": (
        StatementType.PROFIT_AND_LOSS, "Profit Before Exceptional Items and Tax",
    ),
    # Sentence-case to match Screener.in's own scraped label exactly — the
    # line-item table groups rows by an exact label string match, and this
    # is unambiguously the same figure Screener already reports, just under
    # a differently-cased row (unlike e.g. Tax Expense/Total Income below,
    # which have no confirmed Screener equivalent and are left distinct).
    "ProfitBeforeTax": (StatementType.PROFIT_AND_LOSS, "Profit before tax"),
    "TaxExpense": (StatementType.PROFIT_AND_LOSS, "Tax Expense"),
    "ProfitLossForPeriod": (StatementType.PROFIT_AND_LOSS, "Net Profit"),
    "EarningsPerShareBasic": (StatementType.PROFIT_AND_LOSS, "EPS (Basic)"),
    "EarningsPerShareDiluted": (StatementType.PROFIT_AND_LOSS, "EPS (Diluted)"),
    # Balance Sheet
    "TotalAssets": (StatementType.BALANCE_SHEET, "Total Assets"),
    "TotalEquity": (StatementType.BALANCE_SHEET, "Total Equity"),
    "TotalLiabilities": (StatementType.BALANCE_SHEET, "Total Liabilities"),
    "TotalNonCurrentAssets": (StatementType.BALANCE_SHEET, "Total Non-Current Assets"),
    "TotalCurrentAssets": (StatementType.BALANCE_SHEET, "Total Current Assets"),
    "TotalNonCurrentLiabilities": (
        StatementType.BALANCE_SHEET, "Total Non-Current Liabilities",
    ),
    "TotalCurrentLiabilities": (StatementType.BALANCE_SHEET, "Total Current Liabilities"),
    "CashAndCashEquivalents": (StatementType.BALANCE_SHEET, "Cash and Cash Equivalents"),
    # Cash Flow
    "CashFlowsFromUsedInOperatingActivities": (
        StatementType.CASH_FLOW, "Net Cash from Operating Activities",
    ),
    "CashFlowsFromUsedInInvestingActivities": (
        StatementType.CASH_FLOW, "Net Cash from Investing Activities",
    ),
    "CashFlowsFromUsedInFinancingActivities": (
        StatementType.CASH_FLOW, "Net Cash from Financing Activities",
    ),
    "NetIncreaseDecreaseInCashAndCashEquivalents": (
        StatementType.CASH_FLOW, "Net Increase/Decrease in Cash",
    ),
}


def _local_name(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


@dataclass(frozen=True)
class _Context:
    start: date | None  # None for an instant (a balance on a date)
    end: date

    @property
    def days(self) -> int:
        return 0 if self.start is None else (self.end - self.start).days + 1


# Inclusive day counts: a calendar quarter is 90 to 92, a year 365 or 366.
_QUARTER_DAYS = range(80, 101)
_YEAR_DAYS = range(350, 381)


def _date_of(element: etree._Element | None) -> date | None:
    if element is None or not element.text:
        return None
    try:
        return date.fromisoformat(element.text.strip()[:10])
    except ValueError:
        return None


def _contexts(root: etree._Element) -> dict[str, _Context]:
    """The entity-wide contexts by id. One carrying a segment or scenario is a breakdown of a figure, not the figure."""
    found: dict[str, _Context] = {}
    for context in root.iter("{*}context"):
        if context.find("{*}entity/{*}segment") is not None or context.find("{*}scenario") is not None:
            continue
        instant = _date_of(context.find("{*}period/{*}instant"))
        start = _date_of(context.find("{*}period/{*}startDate"))
        end = instant or _date_of(context.find("{*}period/{*}endDate"))
        if end is not None and (instant is not None or start is not None):
            found[context.get("id", "")] = _Context(None if instant else start, end)
    return found


def _wanted_context_ids(
    contexts: dict[str, _Context], period_end: date, period_type: PeriodType | None
) -> set[str]:
    """Ids of the contexts that end on ``period_end`` and cover what ``period_type`` says; None means a balance."""
    ending = {key: c for key, c in contexts.items() if c.end == period_end}
    if period_type is None:
        return {key for key, c in ending.items() if c.start is None}
    if period_type is PeriodType.QUARTERLY:
        return {key for key, c in ending.items() if c.days in _QUARTER_DAYS}
    if period_type is PeriodType.ANNUAL:
        return {key for key, c in ending.items() if c.days in _YEAR_DAYS}
    # A half year or nine months: the longest span, and never the quarter inside it.
    longest = max((c.days for c in ending.values()), default=0)
    if longest <= _QUARTER_DAYS[-1]:
        return set()
    return {key for key, c in ending.items() if c.days == longest}


def extract_facts(xml_bytes: bytes, period_end: date, period_type: PeriodType | None) -> dict[str, Decimal]:
    """The numeric facts of one period as {element_local_name: Decimal}.

    A results filing reports the same tag for the quarter, the year to date,
    the year before and each segment, told apart only by ``contextRef`` (#970).
    Only entity-wide contexts ending on ``period_end`` and matching
    ``period_type`` are read (None: a balance on that date). Empty when the
    document has no such context, so the caller can use another source.
    """
    root = etree.fromstring(xml_bytes)
    return _facts_in(root, _wanted_context_ids(_contexts(root), period_end, period_type))


_CASH_FLOW_TAGS = frozenset(tag for tag, (kind, _) in TAXONOMY_TAG_MAP.items() if kind is StatementType.CASH_FLOW)


def _span_type(days: int) -> PeriodType:
    if days in _QUARTER_DAYS:
        return PeriodType.QUARTERLY
    return PeriodType.ANNUAL if days in _YEAR_DAYS else PeriodType.IRREGULAR


def extract_cumulative_facts(xml_bytes: bytes, period_end: date) -> tuple[dict[str, Decimal], PeriodType | None]:
    """The facts of the year to date ending on ``period_end``, and what span that is (#985).

    A cash flow runs from the start of the financial year, so it is the longest entity-wide context of up to a year that
    carries a cash-flow tag. The context itself says what it covers: a quarter, a year, or neither (irregular).
    ``({}, None)`` when there is none.
    """
    root = etree.fromstring(xml_bytes)
    ending = {
        key: c
        for key, c in _contexts(root).items()
        if c.end == period_end and c.start is not None and c.days <= _YEAR_DAYS[-1]
    }
    used = {e.get("contextRef") for e in root.iter(etree.Element) if _local_name(e.tag) in _CASH_FLOW_TAGS}
    longest = max((c.days for key, c in ending.items() if key in used), default=0)
    if not longest:
        return {}, None
    return _facts_in(root, {key for key, c in ending.items() if c.days == longest}), _span_type(longest)


def _facts_in(root: etree._Element, context_ids: set[str]) -> dict[str, Decimal]:
    facts: dict[str, Decimal] = {}
    for element in root.iter():
        if element.get("contextRef") not in context_ids:
            continue
        if element.text is None or not element.text.strip():
            continue
        try:
            value = Decimal(element.text.strip())
        except InvalidOperation:
            continue
        facts[_local_name(element.tag)] = value
    return facts


_CRORE = Decimal(10_000_000)

# Per-share figures, not monetary aggregates — never divided into crore.
_UNSCALED_LABELS = {"EPS (Basic)", "EPS (Diluted)"}


def map_facts_to_line_items(
    facts: dict[str, Decimal],
) -> tuple[list[dict], dict[str, Decimal]]:
    """Split extracted facts into recognized line items (statement_type +
    label + value) and everything else (raw_tags, untouched).

    Ind-AS/XBRL instance documents report monetary facts in absolute rupees
    (the `decimals` attribute is a rounding precision, not a scale factor) —
    but every other source feeding this table (Tier 3's Screener.in scrape)
    already reports in crore, and the UI formats every stored value as if
    it already were. Left unconverted, a Tier 1 XBRL-sourced quarter shows
    values ~1 crore too large next to the surrounding Tier 3 annual columns.
    """
    line_items: list[dict] = []
    raw_tags = dict(facts)

    for tag, value in facts.items():
        mapping = TAXONOMY_TAG_MAP.get(tag)
        if mapping is None:
            continue
        statement_type, label = mapping
        scaled = value if label in _UNSCALED_LABELS else value / _CRORE
        line_items.append({"statement_type": statement_type, "label": label, "value": scaled})
        raw_tags.pop(tag, None)

    return line_items, raw_tags
