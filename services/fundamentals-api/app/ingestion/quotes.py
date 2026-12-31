"""Batched live quotes — the read path the alerts engine polls (see ADR 0014)
and the fundamentals-api's own fallback behind the main app's yahoo-finance2
primary source (see ADR 0024). Distinct from `app/api/routes/prices.py`
(end-of-day OHLC history, persisted to Postgres) and from the per-company
three-tier fallback chain: this is a lightweight "what's the price *right
now*, for these N symbols" call.

**BSE only (ADR 0024, amended by ADR 0126).** NSE refuses this service, so it is not asked. BSE needs a
`bse_code`, looked up in Postgres, and nothing in this codebase populates one yet: until it does, this returns no
quotes and Yahoo, asked by the main app first, is the only live source. No yfinance fallback here (ADR 0024): a
caller gets an exchange-sourced price or none at all. Results are held in a short in-process TTL cache.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import CompanyORM
from app.ingestion import tier1_nse_bse
from app.ingestion.indices import TRACKED_INDICES
from app.security import log_safe

logger = logging.getLogger("fundamentals.quotes")

_SOURCE_TIER = "tier1_nse_bse"

# resolved-symbol -> (fetched_at_monotonic, quote dict)
_CACHE: dict[str, tuple[float, dict]] = {}

_MAX_SYMBOLS = 100


def _safe_decimal(value: object) -> Decimal | None:
    if value is None:
        return None
    try:
        d = Decimal(str(value))
    except Exception:  # noqa: BLE001
        return None
    return None if d.is_nan() else d


def _build_quote(symbol: str, raw: dict) -> dict | None:
    price = _safe_decimal(raw.get("last_price"))
    if price is None:
        return None
    prev_close = _safe_decimal(raw.get("prev_close"))
    change_pct: Decimal | None = None
    if prev_close is not None and prev_close != 0:
        # Decimal division is otherwise unbounded — 4 dp is plenty for a %.
        change_pct = ((price - prev_close) / prev_close * Decimal(100)).quantize(Decimal("0.0001"))
    traded_at: datetime | None = raw.get("traded_at")
    return {
        "symbol": symbol.strip().upper(),
        "price": price,
        "prev_close": prev_close,
        "change_pct": change_pct,
        "week52_high": _safe_decimal(raw.get("week52_high")),
        "week52_low": _safe_decimal(raw.get("week52_low")),
        # The exchange's time, or None when it gave none: the price is still shown, but not as today's (#1052).
        "as_of": traded_at.astimezone(UTC).isoformat() if traded_at else None,
        "source_tier": _SOURCE_TIER,
    }


async def _get_bse_code(symbol: str, session: AsyncSession | None) -> str | None:
    """Read-only lookup, never creates a company record — this is a hot,
    frequently-polled path, not the place to trigger company resolution.
    Returns None whenever the company isn't known yet or has no bse_code,
    which is every company today (see module docstring)."""
    if session is None:
        return None
    try:
        stmt = select(CompanyORM.bse_code).where(CompanyORM.nse_symbol == symbol.strip().upper())
        return (await session.execute(stmt)).scalar_one_or_none()
    except Exception as exc:  # noqa: BLE001
        logger.warning("bse_code lookup for %s failed: %s", log_safe(symbol), log_safe(exc))
        return None


async def get_quote(symbol: str, session: AsyncSession | None = None) -> dict | None:
    """One symbol. Returns None (never a fabricated price) when BSE has nothing
    — callers must skip it."""
    key = symbol.strip().upper()
    is_index = key in TRACKED_INDICES
    ttl = get_settings().quote_cache_ttl_seconds

    cached = _CACHE.get(key)
    if cached is not None and (time.monotonic() - cached[0]) < ttl:
        return {**cached[1], "symbol": key}

    if is_index:  # no index quote here: see app/ingestion/indices.py for the /indices path
        return None
    bse_code = await _get_bse_code(key, session)
    if not bse_code:
        return None
    try:
        raw = await tier1_nse_bse.get_bse_quote(bse_code)
    except Exception as exc:  # noqa: BLE001 — get_bse_quote already catches internally; belt-and-braces
        logger.warning("get_bse_quote(%s) raised: %s", log_safe(bse_code), log_safe(exc))
        return None
    if raw.get("last_price") is None:
        return None

    quote = _build_quote(key, raw)
    if quote is not None:
        _CACHE[key] = (time.monotonic(), quote)
    return quote


async def get_quotes(symbols: list[str], session: AsyncSession | None = None) -> list[dict]:
    """Deduplicated, order-preserving, capped at _MAX_SYMBOLS. Symbols whose
    fetch failed are omitted from the result, not returned as nulls."""
    seen: set[str] = set()
    ordered: list[str] = []
    for raw in symbols:
        key = raw.strip().upper()
        if key and key not in seen:
            seen.add(key)
            ordered.append(key)
    ordered = ordered[:_MAX_SYMBOLS]

    results = await asyncio.gather(*(get_quote(s, session) for s in ordered))
    return [r for r in results if r is not None]


def _clear_cache() -> None:
    """Test hook."""
    _CACHE.clear()
