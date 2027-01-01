"""Grey-market premium from ipomarket.in (#599, ADR 0109). InvestorGain still supplies the IPO calendar, but dropped its GMP column.

`parse_gmp_page` and `merge_gmp` are pure; only `fetch_gmp_entries` touches the network. Same ToS position as the rest of this
directory (see README.md): unsanctioned, isolated here, and a failure means "no GMP", never an error.
"""

from __future__ import annotations

import logging
import re
from collections import Counter
from datetime import date, datetime
from zoneinfo import ZoneInfo

import httpx
from scrapling.parser import Selector

from app.ingestion.capped_fetch import get_capped
from app.ingestion.client_name import USER_AGENT

MAX_PAGE_BYTES = 5 * 1024 * 1024

logger = logging.getLogger("fundamentals.tier3_ipo_gmp")

GMP_URL = "https://www.ipomarket.in/gmp"
# One set of request headers and month names for every page this directory reads.
REQUEST_HEADERS = {"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"}
_IST = ZoneInfo("Asia/Kolkata")
MONTHS = {
    "Jan": 1, "Feb": 2, "Mar": 3, "Apr": 4, "May": 5, "Jun": 6,
    "Jul": 7, "Aug": 8, "Sep": 9, "Oct": 10, "Nov": 11, "Dec": 12,
}
_NUMBER_RE = re.compile(r"-?\d+(?:\.\d+)?")
_UPDATED_RE = re.compile(r"(\d{1,2}) ([A-Z][a-z]{2}), (\d{1,2}):(\d{2})")
_NOISE_WORDS = frozenset({"ipo", "sme", "ltd", "limited", "invit"})


def _text(node: Selector) -> str:
    return re.sub(r"\s+", " ", node.get_all_text(strip=True, separator=" ")).strip()


def _signed(text: str) -> float | None:
    """'₹303' -> 303.0, '-₹5' -> -5.0, '—' -> None."""
    m = _NUMBER_RE.search(re.sub(r"[₹,+\s]", "", text))
    return float(m.group()) if m else None


def _upper_price(band: str) -> float | None:
    numbers = re.findall(r"\d+(?:\.\d+)?", band.replace(",", ""))
    return float(numbers[-1]) if numbers else None


def _updated_at(text: str, ref: date) -> datetime | None:
    """'17 Dec, 15:32' in IST; the year is the one that puts the date closest to `ref`."""
    m = _UPDATED_RE.search(text)
    if not m or m.group(2) not in MONTHS:
        return None
    day, month, hour, minute = int(m.group(1)), MONTHS[m.group(2)], int(m.group(3)), int(m.group(4))
    try:
        candidates = [datetime(year, month, day, hour, minute, tzinfo=_IST) for year in (ref.year - 1, ref.year, ref.year + 1)]
    except ValueError:
        return None
    return min(candidates, key=lambda c: abs((c.date() - ref).days))


def _entry(cells: dict[str, str], ref: date) -> dict | None:
    name = cells.get("Company", "")
    price = _upper_price(cells.get("Price Band", ""))
    if not name or price is None:
        return None
    value = _signed(cells.get("GMP (₹)", ""))
    return {
        "name": name,
        "price": price,
        "gmp": value,
        "gmp_pct": None if value is None else _signed(cells.get("GMP %", "")),
        "gmp_updated_at": None if value is None else _updated_at(cells.get("Updated", ""), ref),
    }


def parse_gmp_page(html: str, ref: date) -> list[dict]:
    """Rows of the Mainboard and SME "IPO GMP" tables (open and upcoming issues). Other tables on the page are ignored."""
    entries: list[dict] = []
    for table in Selector(html).css("table"):
        captions = table.css("caption")
        if not captions or "IPO GMP" not in _text(captions[0]):
            continue
        # Header cells hold a sort arrow after the label.
        headers = [_text(th).rstrip("↕▲▼ ") for th in table.css("th")]
        for row in table.css("tr"):
            cells = row.css("td")
            if len(cells) != len(headers):
                continue
            entry = _entry(dict(zip(headers, (_text(c) for c in cells), strict=True)), ref)
            if entry:
                entries.append(entry)
    return entries


def _name_key(name: str) -> str:
    return "".join(w for w in re.findall(r"[a-z0-9]+", name.lower()) if w not in _NOISE_WORDS)


def merge_gmp(rows: list[dict], entries: list[dict]) -> list[dict]:
    """Calendar rows with GMP added where the company name and upper price both match. A live row with no price yet matches on the
    name alone, if that name is unique on both sides (#696). An unmatched row gets no GMP keys at all, so the upsert keeps
    whatever is stored (a closed issue keeps its last figure, a failed fetch erases nothing)."""
    by_key: dict[tuple[str, float], dict] = {}
    for entry in entries:
        key = (_name_key(entry["name"]), entry["price"])
        if key not in by_key or by_key[key]["gmp"] is None:
            by_key[key] = entry

    row_names = Counter(_name_key(r["name"]) for r in rows)
    entries_by_name: dict[str, list[dict]] = {}
    for (name, _price), entry in by_key.items():
        entries_by_name.setdefault(name, []).append(entry)

    def by_name_only(row: dict, name: str) -> dict | None:
        candidates = entries_by_name.get(name, [])
        unpriced_and_live = not row.get("price") and row.get("status") in ("upcoming", "open")
        return candidates[0] if unpriced_and_live and row_names[name] == 1 and len(candidates) == 1 else None

    def merged(row: dict) -> dict:
        name = _name_key(row["name"])
        entry = by_key.get((name, row.get("price"))) or by_name_only(row, name)
        if entry is None:
            return row
        # The source publishes no day range; clear any stored one so it cannot sit beside a newer figure.
        return {
            **row,
            "gmp": entry["gmp"],
            "gmp_pct": entry["gmp_pct"],
            "gmp_low": None,
            "gmp_high": None,
            "gmp_updated_at": entry["gmp_updated_at"],
        }

    return [merged(r) for r in rows]


async def fetch_gmp_entries() -> list[dict]:
    """The GMP page's rows, or [] on any failure; never raises."""
    try:
        async with httpx.AsyncClient(headers=REQUEST_HEADERS, timeout=20.0) as client:
            raw, charset = await get_capped(client, GMP_URL, max_bytes=MAX_PAGE_BYTES, timeout=20.0)
        entries = parse_gmp_page(raw.decode(charset, errors="replace"), ref=datetime.now(tz=_IST).date())
        if not entries:
            logger.warning("ipomarket fetch: no GMP rows in the response")
        return entries
    except Exception as exc:  # noqa: BLE001
        logger.warning("ipomarket fetch failed: %s", exc)
        return []
