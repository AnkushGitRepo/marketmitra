"""Tier 1: the exchange's own public data, which today means BSE quotes through `bsedata`.

NSE's website refuses this service (HTTP 403, or a redirect then 403), so its quote, shareholding and filing
fetches were removed rather than worked around (ADR 0126). The module keeps its name, and the `tier1_nse_bse`
source tier its value, because stored rows and API responses carry them.

`get_bse_quote` needs a BSE scrip code, and nothing populates `bse_code` yet (ADR 0024).
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

from bsedata.bse import BSE

from app.security import log_safe

logger = logging.getLogger("fundamentals.tier1")

_bse_client: BSE | None = None


def _get_bse_client() -> BSE:
    global _bse_client
    if _bse_client is None:
        _bse_client = BSE(update_codes=False)
    return _bse_client


def _to_decimal(value: object) -> Decimal | None:
    if value in (None, "", "-"):
        return None
    try:
        return Decimal(str(value).replace(",", ""))
    except InvalidOperation:
        return None


# --- Quotes ------------------------------------------------------------

_IST = timezone(timedelta(hours=5, minutes=30))
# BSE's "As on" stamp as `bsedata` cuts it.
_BSE_TIME_FORMAT = "%d %b %y | %I:%M %p"


def _exchange_time(value: object, fmt: str, symbol: str) -> datetime | None:
    """The exchange's own "last updated" stamp (IST), or None when it cannot be read. Never the fetch time:
    on a holiday that would pass the last session's price off as today's (#1052)."""
    try:
        return datetime.strptime(str(value).strip(), fmt).replace(tzinfo=_IST)
    except ValueError:
        logger.warning("no readable quote time for %s", log_safe(symbol))
        return None


async def get_bse_quote(bse_code: str) -> dict:
    """Live quote from BSE via bsedata. Returns {} on failure, which callers read as "Tier 1 didn't have this"."""
    try:
        client = _get_bse_client()
        data = await asyncio.to_thread(client.getQuote, bse_code)
    except Exception as exc:  # noqa: BLE001
        logger.warning("bsedata.getQuote(%s) failed: %s", bse_code, exc)
        return {}

    return {
        "name": data.get("companyName"),
        "last_price": _to_decimal(data.get("currentValue")),
        "prev_close": _to_decimal(data.get("previousClose")),
        "day_high": _to_decimal(data.get("dayHigh")),
        "day_low": _to_decimal(data.get("dayLow")),
        "week52_high": _to_decimal(data.get("52weekHigh")),
        "week52_low": _to_decimal(data.get("52weekLow")),
        "industry": data.get("industry"),
        "traded_at": _exchange_time(data.get("updatedOn"), _BSE_TIME_FORMAT, bse_code),
    }
