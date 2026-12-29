"""NAV history from mfapi.in (ADR 0067) — a free community mirror of AMFI data.

Used only to backfill history; the daily NAV comes from AMFI itself. The
response lists newest-first, ``{"date": "17-11-2026", "nav": "107.361"}``.
"""

from __future__ import annotations

import json
import logging
import math
from datetime import date, datetime

import httpx

from app.ingestion.capped_fetch import get_capped
from app.ingestion.mf_amfi import MAX_NAV, is_future

logger = logging.getLogger("fundamentals.mf_mfapi")

MFAPI_URL = "https://api.mfapi.in/mf/{code}"
_USER_AGENT = "MarketMitra/2 (+https://github.com/AnkushGitRepo/marketmitra)"
MAX_HISTORY_BYTES = 5 * 1024 * 1024  # a long history is a few hundred KB
MAX_POINTS = 20_000  # what one POST /funds/ingest/nav accepts, about 80 years of trading days


def parse_history(payload: object) -> list[tuple[date, float]]:
    """mfapi JSON -> ascending ``(date, nav)`` points. Bad points are dropped."""
    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, list):
        return []
    points: dict[date, float] = {}
    for item in data:
        try:
            when = datetime.strptime(f"{item['date']} +0000", "%d-%m-%Y %z").date()
            nav = float(item["nav"])
        except (KeyError, TypeError, ValueError):
            continue
        if math.isfinite(nav) and 0 < nav <= MAX_NAV and not is_future(when):
            points[when] = nav
    return sorted(points.items())[-MAX_POINTS:]


async def fetch_history(code: int, client: httpx.AsyncClient) -> list[tuple[date, float]] | None:
    """One scheme's history; [] if the source has none, None if the fetch failed (logged)."""
    try:
        body, _ = await get_capped(client, MFAPI_URL.format(code=code), max_bytes=MAX_HISTORY_BYTES, timeout=30)
        return parse_history(json.loads(body))
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("mfapi history for %s failed: %s", code, exc)
        return None


def make_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(headers={"User-Agent": _USER_AGENT})
