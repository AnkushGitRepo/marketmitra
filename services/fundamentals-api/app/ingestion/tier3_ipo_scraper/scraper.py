"""Tier 3: IPO calendar + subscription from an IPO aggregator (InvestorGain's
"Live IPO GMP" report). GMP comes from `gmp.py` (#599). See README.md in
this directory for the ToS position (accepted known risk, same terms as the
Screener.in scraper — ADR 0011 / ADR 0017).

Parsing (`_parse_ipo_rows`) is split from fetching (`fetch_ipo_list`) so it
runs against a maintainer-saved page
(`tests/fixtures/investorgain_ipo_gmp.html`) with no network — see
`tests/test_ipos.py`.

The report is server-rendered as of #599, so `fetch_ipo_list` (the service's
read-path refresh) gets the rows with a plain GET. The scheduled job
(`scripts/refresh_ipos.py`) still renders the page in a headless browser and
POSTs to `/ipos/ingest`; it also reads category-wise subscription.
"""

from __future__ import annotations

import logging
import re
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import httpx
from scrapling.parser import Selector

from app.ingestion.capped_fetch import get_capped
from app.ingestion.tier3_ipo_scraper.gmp import (
    MONTHS,
    REQUEST_HEADERS,
    fetch_gmp_entries,
    merge_gmp,
)

MAX_PAGE_BYTES = 5 * 1024 * 1024

logger = logging.getLogger("fundamentals.tier3_ipo")

_IST = ZoneInfo("Asia/Kolkata")


def ist_today() -> date:
    """IPO calendar dates are IST — use the IST civil date, not UTC's."""
    return datetime.now(tz=_IST).date()


REPORT_URL = "https://www.investorgain.com/report/ipo-gmp-live/331/"
_DATE_RE = re.compile(r"(\d{1,2})[-\s]([A-Z][a-z]{2})")


def _num(text: str | None) -> float | None:
    if not text:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", text.replace(",", ""))
    return float(m.group()) if m else None


def _parse_dmon(text: str | None, ref: date) -> date | None:
    """'10-Sep' -> a date. Year inferred from `ref` (today): if the naive
    date lands >6 months ahead, it belongs to the previous year (Dec->Jan
    rollover); if >6 months behind, the next year."""
    if not text:
        return None
    m = _DATE_RE.search(text)
    if not m or m.group(2) not in MONTHS:
        return None
    day, month = int(m.group(1)), MONTHS[m.group(2)]
    for year in (ref.year, ref.year - 1, ref.year + 1):
        try:
            candidate = date(year, month, day)
        except ValueError:
            continue
        if abs((candidate - ref).days) <= 183:
            return candidate
    try:
        return date(ref.year, month, day)
    except ValueError:
        return None


def _cell(row: Selector, label: str) -> Selector | None:
    cells = row.css(f"td[data-label='{label}']")
    return cells[0] if cells else None


def _cell_text(row: Selector, label: str) -> str:
    c = _cell(row, label)
    return re.sub(r"\s+", " ", c.get_all_text(strip=True)).strip() if c else ""


def _slug_from_href(href: str | None) -> str | None:
    if not href:
        return None
    # `/ipo/` since #1111; `/gmp/` before it, which saved pages and stored rows still use.
    m = re.search(r"/(?:ipo|gmp)/([a-z0-9\-]+)/\d+/?", href)
    return m.group(1) if m else None


# A new issue starts trading at 10:00 IST on listing day; until then it has not listed (#696).
_LISTING_TRADE_START = time(10, 0)


def listed_through(now: datetime) -> date:
    """The latest listing date whose issue is trading at `now` (an IST time)."""
    return now.date() if now.time() >= _LISTING_TRADE_START else now.date() - timedelta(days=1)


def _derive_status(open_d: date | None, close_d: date | None, listing_d: date | None,
                   ref: date, name_text: str, listed_by: date | None = None) -> str:
    """`listed_by` is `listed_through(now)`; without it the whole of `ref` counts as listed."""
    if "L@" in name_text or (listing_d and listing_d <= (listed_by or ref)):
        return "listed"
    if close_d and close_d < ref:
        return "closed"
    if open_d and close_d and open_d <= ref <= close_d:
        return "open"
    if open_d and open_d > ref:
        return "upcoming"
    return "upcoming"


_SME_BADGE_RE = re.compile(r"\bSME\b", re.IGNORECASE)


def _category_from_badges(badges: list[str]) -> str:
    """`sme` or `mainboard` from the badges beside an IPO's name.

    The aggregator badges a mainboard issue "IPO" and an SME issue by its
    exchange segment — "BSE SME" or "NSE SME" (never a bare "SME"), so match
    SME as a word rather than the whole badge. An exact-match check here once
    sent every SME issue to `mainboard`."""
    return "sme" if any(_SME_BADGE_RE.search(b) for b in badges) else "mainboard"


def _parse_row(row: Selector, ref: date, listed_by: date) -> dict | None:
    name_cell = _cell(row, "Name")
    if name_cell is None:
        return None
    anchors = name_cell.css("a")
    if not anchors:
        return None
    href = anchors[0].attrib.get("href")
    slug = _slug_from_href(href)
    if not slug:
        return None
    name = (anchors[0].attrib.get("title") or anchors[0].get_all_text(strip=True) or "").strip()
    badges = [b.get_all_text(strip=True) for b in name_cell.css("span.badge")]
    category = _category_from_badges(badges)

    open_d = _parse_dmon(_cell_text(row, "Open"), ref)
    close_d = _parse_dmon(_cell_text(row, "Close"), ref)
    allot_d = _parse_dmon(_cell_text(row, "BoA Dt"), ref)
    listing_d = _parse_dmon(_cell_text(row, "Listing"), ref)

    sub_raw = _cell_text(row, "Sub")
    # The label now carries the column's fire emoji ("&#128293;Rating"), so match its ending.
    rating_cells = row.css("td[data-label$='Rating']")
    rating_raw = rating_cells[0].get_all_text(strip=True) if rating_cells else ""
    return {
        "slug": slug,
        "name": name,
        "source_url": href,
        "category": category,
        "status": _derive_status(open_d, close_d, listing_d, ref, name_cell.get_all_text(), listed_by),
        "rating": rating_raw.count("🔥") or None,
        "subscription_times": _num(sub_raw) if sub_raw not in ("", "-") else None,
        "price": _num(_cell_text(row, "Price (₹)")),
        "ipo_size_cr": _num(_cell_text(row, "IPO Size")),
        "lot_size": int(v) if (v := _num(_cell_text(row, "Lot"))) else None,
        "open_date": open_d,
        "close_date": close_d,
        "allotment_date": allot_d,
        "listing_date": listing_d,
        "anchor": "✅" in _cell_text(row, "Anchor"),
    }


def _parse_ipo_rows(html: str, ref: date | None = None) -> list[dict]:
    # A caller that pins `ref` (a saved page) gets the whole day; a live parse uses the clock.
    listed_by = ref or listed_through(datetime.now(tz=_IST))
    ref = ref or ist_today()
    sel = Selector(html)
    out: list[dict] = []
    seen: set[str] = set()
    for row in sel.css("table tr"):
        if not row.css("td[data-label='Name']"):
            continue
        parsed = _parse_row(row, ref, listed_by)
        if parsed and parsed["slug"] not in seen:
            seen.add(parsed["slug"])
            out.append(parsed)
    return out


async def fetch_ipo_list() -> list[dict]:
    """Direct fetch of the calendar with GMP merged in. Returns [] on any
    failure; never raises."""
    try:
        async with httpx.AsyncClient(headers=REQUEST_HEADERS, timeout=20.0) as client:
            raw, charset = await get_capped(client, REPORT_URL, max_bytes=MAX_PAGE_BYTES, timeout=20.0)
        rows = _parse_ipo_rows(raw.decode(charset, errors="replace"))
        if not rows:
            logger.info("investorgain fetch: 0 rows in response")
        return merge_gmp(rows, await fetch_gmp_entries()) if rows else rows
    except Exception as exc:  # noqa: BLE001
        logger.warning("investorgain fetch failed: %s", exc)
        return []
