"""Tier 3 entry point: Screener.in, fetched via httpx and parsed with
Scrapling's standalone `Selector`. See README.md in this directory for why
this is isolated and what's actually been verified.

Public entry points (the only things the rest of the ingestion pipeline
should import from this module):

- fetch_ratios(symbol)
- fetch_financial_statement(symbol, statement_type)
- fetch_shareholding(symbol)
- fetch_about(symbol)
- fetch_peers(symbol)
- fetch_annual_reports(symbol)
- fetch_announcements(symbol) — recent exchange announcements and credit-rating links (#365)
- fetch_insights(symbol) — Screener's machine-generated pros and cons (#365)
- fetch_screener_snapshot(symbol) — the Screener feature's bulk-ingestion
  entry point (ADR 0025). One page fetch, reusing _parse_ratios and
  _parse_financial_statement on the same page object rather than the
  per-field-separate-fetch pattern the functions above use individually —
  see its own docstring for why that distinction matters at bulk scale.

Parsing is split from fetching (`_parse_*` vs `fetch_*`) specifically so
tests can run the real parsing logic against a saved-to-disk Screener.in
page (`tests/fixtures/screener_newgen_consolidated.html`, a real page the
project maintainer saved from a browser) without any network call — see
`tests/test_tier3_scraper.py`.

**Why httpx + scrapling.parser.Selector, not scrapling.fetchers.Fetcher:**
`scrapling.fetchers` (even its plain curl_cffi-based `Fetcher`) imports
`scrapling.engines.toolbelt.convertor`, which does a hard top-level
`from playwright._impl._errors import Error` — so importing `Fetcher` at
all drags in Playwright's ~130MB bundled Node driver, which doesn't fit a
Vercel serverless function (see ADR 0013) even though nothing here ever
launches a browser. `scrapling.parser.Selector` is the same CSS/text
parsing engine `Fetcher`'s responses use under the hood, but it's a fully
separate module with no fetchers/playwright import chain — so fetching is
done directly with httpx (already a dependency) and handed to `Selector`.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from collections.abc import Awaitable, Callable
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

import httpx
from scrapling.parser import Selector

from app.ingestion.capped_fetch import get_capped
from app.ingestion.client_name import USER_AGENT
from app.schemas import PeriodType, StatementType

MAX_PAGE_BYTES = 5 * 1024 * 1024
_PAGE_CACHE_TTL_S = 60.0
_PAGE_CACHE_MAX = 64
_page_cache: dict[str, tuple[float, Selector]] = {}
_page_inflight: dict[str, asyncio.Task[Selector | None]] = {}


def clear_page_cache() -> None:
    """Clear the short-TTL Screener page cache (used by tests)."""
    _page_cache.clear()
    _page_inflight.clear()

logger = logging.getLogger("fundamentals.tier3_screener")

_BASE_URL = "https://www.screener.in/company/{symbol}/consolidated/"
# For a company with no consolidated results, the consolidated page has blank ratios, no #peers section, and its standalone
# figures in columns marked "(S)" (#934, #940).
_STANDALONE_URL = "https://www.screener.in/company/{symbol}/"
_MAX_RETRIES = 3
_RETRY_BACKOFF_SECONDS = 2.0
_HEADERS = {"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"}

_STATEMENT_SECTION_IDS = {
    StatementType.PROFIT_AND_LOSS: "profit-loss",
    StatementType.BALANCE_SHEET: "balance-sheet",
    StatementType.CASH_FLOW: "cash-flow",
    StatementType.RATIOS: "ratios",
}

_MONTH_ABBR = {
    "Jan": 1, "Feb": 2, "Mar": 3, "Apr": 4, "May": 5, "Jun": 6,
    "Jul": 7, "Aug": 8, "Sep": 9, "Oct": 10, "Nov": 11, "Dec": 12,
}
_PERIOD_LABEL_RE = re.compile(r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})(?:\s+(\d{1,2})m)?$")


async def _fetch_with_retry(symbol: str, url_template: str = _BASE_URL) -> Selector | None:
    url = url_template.format(symbol=symbol)
    last_error: Exception | None = None

    for attempt in range(1, _MAX_RETRIES + 1):
        try:
            async with httpx.AsyncClient(headers=_HEADERS, timeout=15.0) as client:
                raw, charset = await get_capped(client, url, max_bytes=MAX_PAGE_BYTES, timeout=15.0)
            return Selector(raw.decode(charset, errors="replace"))
        except Exception as exc:  # noqa: BLE001
            last_error = exc

        logger.warning(
            "screener.in fetch for %s failed (attempt %d/%d): %s",
            symbol, attempt, _MAX_RETRIES, last_error,
        )
        if attempt < _MAX_RETRIES:
            await asyncio.sleep(_RETRY_BACKOFF_SECONDS * attempt)

    logger.error("screener.in fetch for %s failed after %d attempts: %s", symbol, _MAX_RETRIES, last_error)
    return None


# The sections whose column headings carry "(S)"; shareholding and peers have no such mark.
_DATED_SECTION_IDS = ("quarters", *_STATEMENT_SECTION_IDS.values())
_STANDALONE_MARK = "(S)"


def _is_standalone_only(page) -> bool:
    """True when every dated column on the consolidated page is marked standalone. A page with even one consolidated
    column is a company that does publish consolidated results, and is read as it is."""
    labels = [
        label
        for section_id in _DATED_SECTION_IDS
        # The first table only: "Compounded Sales Growth" and the like follow it, with unmarked headings.
        for table in page.css(f"#{section_id} table")[:1]
        for cell in table.css("th")
        if (label := cell.get_all_text().strip()) and label.upper() != "TTM"
    ]
    return bool(labels) and all(_STANDALONE_MARK in label for label in labels)


async def _fetch_company_page_uncached(
    symbol: str, before_standalone: Callable[[], Awaitable[None]] | None = None
) -> Selector | None:
    page = await _fetch_with_retry(symbol)
    if page is None or not _is_standalone_only(page):
        return page
    if before_standalone is not None:
        await before_standalone()
    return await _fetch_with_retry(symbol, _STANDALONE_URL)


async def _fetch_company_page(
    symbol: str, before_standalone: Callable[[], Awaitable[None]] | None = None
) -> Selector | None:
    """The page a company's figures are read from: consolidated, or the standalone page for a company that publishes
    only standalone results. Uses a short-TTL single-flight cache so a cold stock page downloads Screener once
    instead of ~7 times (#708). Failures (None) are never cached; ``before_standalone`` skips the cache for pacing."""
    if before_standalone is not None:
        return await _fetch_company_page_uncached(symbol, before_standalone=before_standalone)
    key = symbol.upper()
    now = time.monotonic()
    cached = _page_cache.get(key)
    if cached is not None and now - cached[0] < _PAGE_CACHE_TTL_S:
        return cached[1]
    task = _page_inflight.get(key)
    if task is None:
        task = asyncio.create_task(_fetch_company_page_uncached(symbol))
        _page_inflight[key] = task
        try:
            page = await task
        finally:
            if _page_inflight.get(key) is task:
                _page_inflight.pop(key, None)
        if page is not None:
            if len(_page_cache) >= _PAGE_CACHE_MAX:
                oldest_key = min(_page_cache, key=lambda k: _page_cache[k][0])
                _page_cache.pop(oldest_key, None)
            _page_cache[key] = (time.monotonic(), page)
        return page
    return await task


# financial_line_items.label is varchar(128).
_MAX_LABEL_LENGTH = 128


def _clean_label(raw: str) -> str:
    """The visible row label from a statement row's first cell.

    `get_all_text()` also returns hidden tooltip copy that Screener nests in the
    same cell (e.g. "CFO/EBITDA" + a paragraph explaining it), which overflowed
    the label column and made every cash-flow request fail with a 500. The label
    is the first non-empty line; trailing "+" is the row-expander marker.
    """
    lines = [line.strip() for line in raw.replace("\xa0", " ").splitlines()]
    first = next((line for line in lines if line), "")
    return first.rstrip("+").strip()[:_MAX_LABEL_LENGTH]


def _parse_number(raw: str | None) -> Decimal | None:
    if raw is None:
        return None
    cleaned = raw.strip().replace(",", "").rstrip("%").strip()
    if not cleaned or cleaned in ("-", "N/A"):
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _period_end_for_label(label: str) -> tuple[PeriodType, date | None]:
    label = label.strip()
    if label.upper() == "TTM":
        return PeriodType.TTM, None
    match = _PERIOD_LABEL_RE.match(label)
    if not match:
        return PeriodType.ANNUAL, None
    month, year = _MONTH_ABBR[match.group(1)], int(match.group(2))
    # last day of that month, without pulling in a calendar dependency
    if month == 12:
        next_month_first = date(year + 1, 1, 1)
    else:
        next_month_first = date(year, month + 1, 1)
    period_end = date(next_month_first.year, next_month_first.month, 1) - timedelta(days=1)
    irregular = match.group(3) not in (None, "12")
    return PeriodType.IRREGULAR if irregular else PeriodType.ANNUAL, period_end


def _parse_ratios(page) -> list[dict]:
    """Returns [{"name": str, "value": Decimal, "unit": str | None}, ...]
    scraped from the top-ratios box (#top-ratios li .name / .number)."""
    ratios: list[dict] = []
    for li in page.css("#top-ratios li"):
        name_nodes = li.css(".name")
        name = name_nodes[0].get_all_text().strip() if name_nodes else ""
        number_text = li.css(".number::text").get()
        value = _parse_number(number_text)
        if not name or value is None:
            continue
        unit = None
        text_blob = li.get_all_text()
        if "%" in text_blob:
            unit = "%"
        elif "₹" in text_blob:
            unit = "INR"
        ratios.append({"name": name, "value": value, "unit": unit})
    pledge = _parse_pledge(page)
    if pledge is not None:
        ratios.append({"name": "Promoter Pledge %", "value": pledge, "unit": "%"})
    return ratios


_PLEDGE_RE = re.compile(r"pledged\s+(\d+(?:\.\d+)?)\s*%", re.IGNORECASE)


def _parse_pledge(page) -> Decimal | None:
    """The share of the promoters' holding that is pledged, as a percentage, or None.

    Screener has no pledge table: it states a pledge only in its generated Cons ("Promoters have pledged 73.0% of their
    holding."). So None means Screener flags no pledge, not that the pledge is a confirmed zero. Only the Cons are read: a
    pledge is never a pro."""
    for item in page.css("#analysis .cons ul li"):
        match = _PLEDGE_RE.search(" ".join(item.get_all_text().split()))
        if match:
            return Decimal(match.group(1))
    return None


def _last_year_end(page) -> date | None:
    """The date the latest year in the P&L ended, or None if the page has no dated P&L column."""
    headings = page.css(f"#{_STATEMENT_SECTION_IDS[StatementType.PROFIT_AND_LOSS]} table")[:1]
    ends = (
        _period_end_for_label(cell.get_all_text().replace(_STANDALONE_MARK, ""))[1]
        for table in headings
        for cell in table.css("th")
    )
    return max((end for end in ends if end is not None), default=None)


def _balance_sheet_periods(page, periods: list[tuple[PeriodType, date | None]]) -> list[tuple[PeriodType, date | None]]:
    """A balance on a date has no length, so a column is a year end however long that year was. The exception is one
    dated after the last year in the P&L: Screener adds the half-year balance sheet as a plain month column, such as
    "Sep 2026" for a March year end (#976)."""
    year_end = _last_year_end(page)
    return [
        (PeriodType.QUARTERLY if year_end and end and end > year_end else PeriodType.ANNUAL, end)
        for _, end in periods
    ]


def _parse_financial_statement(page, statement_type: StatementType) -> list[dict]:
    """Returns [{"label": str, "period_type": PeriodType, "period_end": date | None,
    "value": Decimal}, ...] for the given statement's table."""
    section_id = _STATEMENT_SECTION_IDS[statement_type]
    sections = page.css(f"#{section_id}")
    if not sections:
        return []
    tables = sections[0].css("table")
    if not tables:
        return []

    rows = tables[0].css("tr")
    if len(rows) < 2:
        return []

    period_labels = [cell.get_all_text().strip() for cell in rows[0].css("th")][1:]
    periods = [_period_end_for_label(label) for label in period_labels]
    if statement_type is StatementType.BALANCE_SHEET:
        periods = _balance_sheet_periods(page, periods)

    line_items: list[dict] = []
    for row in rows[1:]:
        cells = row.css("td")
        if not cells:
            continue
        label = _clean_label(cells[0].get_all_text())
        for (period_type, period_end), cell in zip(periods, cells[1:], strict=False):
            value = _parse_number(cell.get_all_text().strip())
            if value is None:
                continue
            line_items.append(
                {
                    "label": label,
                    "period_type": period_type,
                    "period_end": period_end,
                    "value": value,
                }
            )
    return line_items


def _parse_sector_industry(page) -> tuple[str | None, str | None]:
    """(sector, industry) from the breadcrumb line in the #peers section
    header (`a[title="Sector"]` / `a[title="Industry"]`) — this is the
    narrower of the two breadcrumb levels Screener shows (it also has a
    "Broad Sector"/"Broad Industry" pair; the narrower one is more useful
    for filtering). This breadcrumb is part of the section's static header
    markup, not the peer-comparison table itself."""
    # Public pages now carry only Broad Industry and Industry (#570), so Broad Industry stands in for the missing Sector.
    sector_nodes = page.css('#peers a[title="Sector"]') or page.css('#peers a[title="Broad Industry"]')
    industry_nodes = page.css('#peers a[title="Industry"]')
    sector = sector_nodes[0].get_all_text().strip() if sector_nodes else None
    industry = industry_nodes[0].get_all_text().strip() if industry_nodes else None
    return sector or None, industry or None


def _compute_debt_to_equity(balance_sheet_items: list[dict]) -> Decimal | None:
    """Borrowings ÷ (Equity Capital + Reserves) for the most recent annual
    period. Returns None if any part is missing or equity is zero — never a
    fabricated ratio.

    A bank's page says "Borrowing", which is deliberately not read, so banks
    stay blank: the line leaves out deposits (#946). Labels are verified
    against a saved IT company page only; see ADR 0025's known-risk note."""
    annual = [i for i in balance_sheet_items if i["period_type"] == PeriodType.ANNUAL and i["period_end"]]
    if not annual:
        return None
    latest_period = max(i["period_end"] for i in annual)
    latest = [i for i in annual if i["period_end"] == latest_period]

    def _value(label: str) -> Decimal | None:
        match = next((i["value"] for i in latest if i["label"] == label), None)
        return match

    borrowings = _value("Borrowings")
    share_capital = _value("Equity Capital")
    reserves = _value("Reserves")
    if borrowings is None or share_capital is None or reserves is None:
        return None
    equity = share_capital + reserves
    # 0 / negative would be stored as plain 0, which reads as "no debt" (#897).
    if equity == 0 or (equity < 0 and borrowings == 0):
        return None
    return borrowings / equity


def _compute_cagr(pnl_items: list[dict], label: str, years: int = 3) -> Decimal | None:
    """CAGR of `label` (e.g. "Sales" or "Net Profit") over the last `years`
    annual periods, **as a percentage** (e.g. 17.35 meaning 17.35%/yr) —
    matching the convention every other percentage field in this table
    already uses (ROE/ROCE/Dividend Yield are all raw percentage numbers,
    not fractions, straight from Screener's own ratio box), so callers
    never need to special-case which fields are "already ×100" and which
    aren't. None if fewer than `years`+1 annual data points exist, if the
    first and last of them are not exactly `years` years apart (a missing or
    irregular year, or a changed year end), or if the
    base (oldest) value isn't positive (a loss-making or zero base year
    makes a CAGR meaningless, not just arithmetically awkward — never
    fabricate one)."""
    points = sorted(
        (
            (i["period_end"], i["value"])
            for i in pnl_items
            if i["period_type"] == PeriodType.ANNUAL and i["period_end"] and i["label"] == label
        ),
        key=lambda p: p[0],
    )
    if len(points) < years + 1:
        return None
    oldest_end, oldest_value = points[-(years + 1)]
    latest_end, latest_value = points[-1]
    if (latest_end.year - oldest_end.year, latest_end.month) != (years, oldest_end.month):
        return None
    if oldest_value <= 0:
        return None
    ratio = latest_value / oldest_value
    if ratio < 0:
        return None
    return (ratio ** (Decimal(1) / Decimal(years)) - 1) * 100


def _compute_growth(pnl_items: list[dict]) -> tuple[Decimal | None, Decimal | None]:
    """(sales_growth_3y_cagr, profit_growth_3y_cagr). Screener's P&L label
    for revenue varies (\"Sales\" is the common case; some pages use
    \"Revenue\") — try both."""
    sales = _compute_cagr(pnl_items, "Sales")
    if sales is None:  # not `or`: a true 0% is a result, not a missing one
        sales = _compute_cagr(pnl_items, "Revenue")
    profit = _compute_cagr(pnl_items, "Net Profit")
    return sales, profit


async def fetch_screener_snapshot(
    symbol: str, before_standalone: Callable[[], Awaitable[None]] | None = None
) -> dict | None:
    """One page (two requests for a standalone-only company) → every field the Screener bulk-ingestion job needs
    (ADR 0025), reusing _parse_ratios/_parse_financial_statement on the
    SAME page object — deliberately not the per-field-separate-fetch
    pattern fetch_ratios/fetch_financial_statement use individually today
    (each of those re-fetches the page from scratch; fine for one company
    at a time, wasteful ×2,570 for the bulk job). Returns None only if the
    page fetch itself failed; a dict with some fields None (and
    fetch_status="partial") if the page loaded but a section didn't parse.
    """
    page = await _fetch_company_page(symbol, before_standalone)
    if page is None:
        return None

    ratios = {r["name"]: r["value"] for r in _parse_ratios(page)}
    pnl = _parse_financial_statement(page, StatementType.PROFIT_AND_LOSS)
    balance_sheet = _parse_financial_statement(page, StatementType.BALANCE_SHEET)
    sector, industry = _parse_sector_industry(page)

    current_price = ratios.get("Current Price")
    book_value = ratios.get("Book Value")
    pb = (current_price / book_value) if current_price and book_value else None

    debt_to_equity = _compute_debt_to_equity(balance_sheet)
    sales_growth, profit_growth = _compute_growth(pnl)

    return {
        "sector": sector,
        "industry": industry,
        "market_cap": ratios.get("Market Cap"),
        "current_price": current_price,
        "pe": ratios.get("Stock P/E"),
        "book_value": book_value,
        "pb": pb,
        "dividend_yield": ratios.get("Dividend Yield"),
        "roce": ratios.get("ROCE"),
        "roe": ratios.get("ROE"),
        "face_value": ratios.get("Face Value"),
        "debt_to_equity": debt_to_equity,
        "sales_growth_3y_cagr": sales_growth,
        "profit_growth_3y_cagr": profit_growth,
        # "partial" whenever the balance sheet didn't yield a D/E, since
        # that's the field most likely to be missing/mislabeled per-sector —
        # not a blanket "everything parsed" claim.
        "fetch_status": "ok" if debt_to_equity is not None else "partial",
    }


def _parse_shareholding(page) -> list[dict]:
    """Returns [{"category": str, "quarter_end": date | None, "percentage": Decimal}, ...]
    — one entry per (category, quarter) so callers can chart the full
    history Screener shows (five quarters), not just the latest one."""
    sections = page.css("#shareholding")
    if not sections:
        return []
    tables = sections[0].css("table")
    if not tables:
        return []

    rows = tables[0].css("tr")
    if len(rows) < 2:
        return []

    period_labels = [cell.get_all_text().strip() for cell in rows[0].css("th")][1:]
    periods = [_period_end_for_label(label)[1] for label in period_labels]

    entries: list[dict] = []
    for row in rows[1:]:
        cells = row.css("td")
        if not cells:
            continue
        category = cells[0].get_all_text().replace("\xa0", " ").strip().rstrip("+").strip()
        if category.lower() == "no. of shareholders":
            continue  # a shareholder count, not an ownership category — not a ShareholdingEntry
        for period_end, cell in zip(periods, cells[1:], strict=False):
            if period_end is None:
                continue
            value = _parse_number(cell.get_all_text().strip())
            if value is not None:
                entries.append(
                    {"category": category, "quarter_end": period_end, "percentage": value}
                )
    return entries


def _parse_about(page) -> str | None:
    """Returns the company's business-description paragraph from Screener's
    About section, or None if the markup isn't present."""
    about_div = page.css(".company-profile .about")
    if not about_div:
        return None
    text = about_div[0].get_all_text().strip()
    return text or None


_PEER_LINK_RE = re.compile(r"/company/([^/]+)/")


# Screener's peers table has a different column set per sector (TCS's carries seven IT-services KPI columns before the
# standard ones), so a column is found by its header, never by its position (#521). A header names a standard column
# when it *starts with* the label below once a leading unit ("Rs.", "Rs.Cr.") is dropped: "Rs. CMP Current Price" and
# "CMP Rs." are both CMP, but a KPI that merely contains "P/E" somewhere is not.
_PEER_HEADER_PREFIXES: tuple[tuple[str, str], ...] = (
    ("cmp", "cmp"),
    ("p/e", "pe"),
    ("mar cap", "market_cap"),
    ("div yld", "div_yield"),
    ("np qtr", "net_profit_qtr"),
    ("qtr profit var", "qtr_profit_var_pct"),
    ("sales qtr", "sales_qtr"),
    ("qtr sales var", "qtr_sales_var_pct"),
    ("roce", "roce_pct"),
)
# Without these a table is not usable: store nothing rather than guess.
_PEER_CORE_FIELDS = frozenset({"cmp", "pe", "market_cap"})
_PEER_UNIT_PREFIX_RE = re.compile(r"^(?:rs\.?\s*cr\.?|rs\.?)\s*")
_PEER_SOURCE_LINK_TEXT = "source"
# The sector KPI columns. "Other similar companies" rows replace them with one cell spanning several rows and columns, so
# they are left out of both the header and the rows before cells are matched to headers (#934).
_PEER_KPI_GROUP_ATTR = "data-column-group"


def _standard_cells(row, tag: str) -> list:
    return [cell for cell in row.css(tag) if _PEER_KPI_GROUP_ATTR not in cell.attrib]


def _peer_field_for_header(header_text: str) -> str | None:
    label = _PEER_UNIT_PREFIX_RE.sub("", " ".join(header_text.lower().split()))
    return next((field for prefix, field in _PEER_HEADER_PREFIXES if label.startswith(prefix)), None)


def _peer_column_map(table) -> tuple[int, dict[int, str]]:
    """(number of header cells, {column index: field name}) from the table's header row; the standard columns only."""
    for row in table.css("tr"):
        if row.attrib.get("data-row-company-id") or not row.css("th"):
            continue
        headers = _standard_cells(row, "th")
        fields = {i: _peer_field_for_header(th.get_all_text()) for i, th in enumerate(headers)}
        return len(headers), {i: f for i, f in fields.items() if f is not None}
    return 0, {}


def _peer_identity(row, own_symbol: str | None) -> tuple[str, str] | None:
    """(symbol, name) for a peer row, from its company link. The page's own company (``own_symbol`` set) has no name
    link, and sometimes no company link at all, so its name is the first line of the first cell."""
    links = [a for a in row.css("td a") if _PEER_LINK_RE.search(a.attrib.get("href", ""))]
    named = next((" ".join(a.get_all_text().split()) for a in links if a.get_all_text().strip().lower() != _PEER_SOURCE_LINK_TEXT), "")
    if own_symbol is not None:
        return own_symbol, named or _first_line(row.css("td")[0].get_all_text())
    if not links:
        return None
    symbol = _PEER_LINK_RE.search(links[0].attrib["href"]).group(1).upper()  # type: ignore[union-attr]
    return symbol, named or _first_line(row.css("td")[0].get_all_text())


def _parse_peer_rows(table_container, target_symbol: str, own_company_id: str | None) -> list[dict]:
    """Row-parsing logic for the `#peers table`.

    Columns are read by header name (see _PEER_HEADER_PREFIXES). A table
    without cmp / P/E / market cap, or a row whose cell count differs from
    the header's, is dropped with a warning instead of stored shifted."""
    tables = table_container.css("table")
    if not tables:
        return []

    header_count, columns = _peer_column_map(tables[0])
    if not _PEER_CORE_FIELDS <= set(columns.values()):
        logger.warning("screener.in peers table lacks a required column (found %s) — layout may have changed", sorted(columns.values()))
        return []

    peers: list[dict] = []
    for row in tables[0].css("tbody tr[data-row-company-id], tr[data-row-company-id]"):
        cells = _standard_cells(row, "td")
        is_own = own_company_id is not None and row.attrib.get("data-row-company-id") == own_company_id
        identity = _peer_identity(row, target_symbol.upper() if is_own else None) if len(cells) == header_count else None
        if identity is None:
            logger.warning("screener.in peers row skipped: %d cells for %d headers", len(cells), header_count)
            continue
        symbol, name = identity
        values = {field: _parse_number(cells[i].get_all_text().strip()) for i, field in columns.items()}
        peers.append(
            {"symbol": symbol, "name": name, "is_target": symbol == target_symbol.upper()}
            | {field: values.get(field) for _, field in _PEER_HEADER_PREFIXES}
        )
    return peers


def _parse_peers(page, target_symbol: str) -> list[dict]:
    """Returns [{"symbol", "name", "is_target", "cmp", "pe", "market_cap",
    "div_yield", "net_profit_qtr", "qtr_profit_var_pct", "sales_qtr",
    "qtr_sales_var_pct", "roce_pct"}, ...] from Screener's #peers table —
    one row per peer, including the company itself (flagged `is_target`)."""
    sections = page.css("#peers")
    if not sections:
        return []
    info = page.css("#company-info")
    return _parse_peer_rows(sections[0], target_symbol, info[0].attrib.get("data-company-id") if info else None)


_ANNUAL_REPORT_YEAR_RE = re.compile(r"(\d{4})\s*$")


def _parse_annual_reports(page) -> list[dict]:
    """Returns [{"title", "url", "period_end"}, ...] from Screener's
    Documents → Annual reports list — these link directly to BSE-hosted
    PDFs, so no separate Tier 1 filing-URL discovery step is needed for
    this specific document type."""
    links = page.css(".annual-reports ul.list-links li a")
    reports: list[dict] = []
    for link in links:
        href = link.attrib.get("href")
        if not href:
            continue
        title = link.get_all_text().strip().split("\n")[0].strip()
        year_match = _ANNUAL_REPORT_YEAR_RE.search(title)
        period_end = date(int(year_match.group(1)), 3, 31) if year_match else None
        reports.append({"title": title, "url": href, "period_end": period_end})
    return reports


async def fetch_ratios(symbol: str) -> list[dict]:
    page = await _fetch_company_page(symbol)
    if page is None:
        return []
    ratios = _parse_ratios(page)
    if not ratios:
        logger.warning("screener.in ratios for %s parsed to zero entries — markup may have changed", symbol)
    return ratios


async def fetch_financial_statement(symbol: str, statement_type: StatementType) -> list[dict]:
    page = await _fetch_company_page(symbol)
    if page is None:
        return []
    line_items = _parse_financial_statement(page, statement_type)
    if not line_items:
        logger.warning(
            "screener.in %s table for %s parsed to zero line items — markup may have changed",
            statement_type, symbol,
        )
    return line_items


async def fetch_shareholding(symbol: str) -> list[dict]:
    page = await _fetch_with_retry(symbol)
    if page is None:
        return []
    entries = _parse_shareholding(page)
    if not entries:
        logger.warning(
            "screener.in shareholding for %s parsed to zero entries — markup may have changed", symbol
        )
    return entries


async def fetch_about(symbol: str) -> str | None:
    page = await _fetch_with_retry(symbol)
    if page is None:
        return None
    about = _parse_about(page)
    if about is None:
        logger.warning("screener.in about section for %s not found — markup may have changed", symbol)
    return about


async def fetch_peers(symbol: str) -> list[dict]:
    """Fetches the peer-comparison table, which comes with the company page. If the page chosen has no #peers section, the
    standalone page is read instead (#934)."""
    page = await _fetch_company_page(symbol)
    if page is not None and not page.css("#peers"):
        page = await _fetch_with_retry(symbol, _STANDALONE_URL)
    if page is None:
        return []

    peers = _parse_peers(page, symbol)
    if not peers:
        logger.warning("screener.in peer comparison for %s parsed to zero rows — markup may have changed", symbol)
    return peers


async def fetch_annual_reports(symbol: str) -> list[dict]:
    page = await _fetch_with_retry(symbol)
    if page is None:
        return []
    reports = _parse_annual_reports(page)
    if not reports:
        logger.warning("screener.in annual reports for %s parsed to zero entries — markup may have changed", symbol)
    return reports


_ANNOUNCEMENT_TIME_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})")
_RATING_DATE_RE = re.compile(r"(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})")
_RATING_AGENCY_RE = re.compile(r"\bfrom\s+([A-Za-z][A-Za-z .&-]*)$")
_MAX_TITLE_LENGTH = 512
_MAX_SUMMARY_LENGTH = 1000


def _first_line(raw: str) -> str:
    return next((line.strip() for line in raw.replace("\xa0", " ").splitlines() if line.strip()), "")


def _parse_announcements(page) -> list[dict]:
    """Returns [{"announced_on", "title", "summary", "url", "category"}, ...] from Screener's Documents →
    Announcements (the company's recent stock-exchange filings, newest first) and its Credit ratings list.

    An announcement's date is the `datetime` attribute of its `<time>` tag (the visible text is relative, "1d" or
    "31 Aug"); its summary is the text after the first " - " in the line under the title. A credit-rating link has
    only a relative or short date, so it is dated only when it carries a full day-month-year."""
    from app.ingestion.announcements import categorise_announcement

    entries: list[dict] = []
    for link in page.css("#company-announcements-tab ul.list-links li a"):
        href = link.attrib.get("href")
        title = _first_line(link.get_all_text())[:_MAX_TITLE_LENGTH]
        if not href or not title:
            continue
        announced_on = None
        times = link.css("time")
        if times:
            match = _ANNOUNCEMENT_TIME_RE.match(times[0].attrib.get("datetime", ""))
            if match:
                announced_on = date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
        summary = None
        notes = link.css("div")
        if notes:
            text = " ".join(notes[0].get_all_text().split())
            _, _, after = text.partition(" - ")
            summary = (after or None) and after[:_MAX_SUMMARY_LENGTH]
        entries.append(
            {
                "announced_on": announced_on,
                "title": title,
                "summary": summary,
                "url": href,
                "category": categorise_announcement(title, summary),
            }
        )

    for link in page.css(".credit-ratings ul.list-links li a"):
        href = link.attrib.get("href")
        if not href:
            continue
        note = " ".join(link.css("div")[0].get_all_text().split()) if link.css("div") else ""
        day = _RATING_DATE_RE.search(note)
        announced_on = (
            date(int(day.group(3)), _MONTH_ABBR[day.group(2)], int(day.group(1))) if day else None
        )
        agency = _RATING_AGENCY_RE.search(note)
        title = _first_line(link.get_all_text())[:_MAX_TITLE_LENGTH] or "Rating update"
        entries.append(
            {
                "announced_on": announced_on,
                "title": f"Credit rating: {title}",
                "summary": f"From {agency.group(1).strip()}" if agency else None,
                "url": href,
                "category": "credit_rating",
            }
        )
    return entries


def _parse_insights(page) -> list[dict]:
    """Returns [{"kind": "pro" | "con", "text": str}, ...] from Screener's Pros / Cons box. Screener generates
    these from a checklist (debt, growth, payout, debtor days and so on); they are flags to look into, not analysis."""
    insights: list[dict] = []
    for kind, selector in (("pro", "#analysis .pros ul li"), ("con", "#analysis .cons ul li")):
        for item in page.css(selector):
            text = " ".join(item.get_all_text().split())
            if text:
                insights.append({"kind": kind, "text": text[:_MAX_SUMMARY_LENGTH]})
    return insights


async def fetch_announcements(symbol: str) -> list[dict]:
    page = await _fetch_with_retry(symbol)
    if page is None:
        return []
    entries = _parse_announcements(page)
    if not entries:
        logger.warning("screener.in announcements for %s parsed to zero entries — markup may have changed", symbol)
    return entries


async def fetch_insights(symbol: str) -> list[dict]:
    page = await _fetch_company_page(symbol)
    if page is None:
        return []
    return _parse_insights(page)
