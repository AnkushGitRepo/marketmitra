"""Row models for the two screener write endpoints (#685).

The bounds come from the `screener_metrics` columns, so they cannot drift from
the database. A figure the column cannot hold (or that is not a finite number)
is stored as NULL, never clamped to a made-up value: one odd scraped ratio must
not fail the whole batch. An unknown key is a programming error and is refused.
"""

from __future__ import annotations

import logging
import math

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator

from app.db.models import ScreenerMetricsORM

logger = logging.getLogger("fundamentals.screener_rows")

# The refresh script posts 100 rows at a time and the quote job 500.
MAX_INGEST_ROWS = 500
_MAX_LOGGED_VALUE = 80

_COLUMNS = ScreenerMetricsORM.__table__.columns


def _number_or_none(value: object, info: ValidationInfo) -> float | None:
    if value is None:
        return None
    column = _COLUMNS[info.field_name].type
    limit = 10 ** (column.precision - column.scale)
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError, OverflowError):
        number = math.nan
    # Rounded first: Postgres rounds to the column's scale before it checks the precision.
    if math.isfinite(number) and abs(round(number, column.scale)) < limit:
        return number
    shown = repr(value)[:_MAX_LOGGED_VALUE]
    logger.warning("screener ingest: dropped %s=%s for %s", info.field_name, shown, info.data.get("symbol"))
    return None


def _cut_to_column(value: object, info: ValidationInfo) -> object:
    return value[: _COLUMNS[info.field_name].type.length] if isinstance(value, str) else value


class QuoteIngestRow(BaseModel):
    """One row of the daily bulk-quote feed."""

    model_config = ConfigDict(extra="forbid")

    symbol: str = Field(min_length=1, max_length=32)
    name: str | None = None
    market_cap: float | None = None
    current_price: float | None = None
    pe: float | None = None
    pb: float | None = None
    dividend_yield: float | None = None

    _text = field_validator("name", mode="before")(_cut_to_column)
    _numbers = field_validator(
        "market_cap", "current_price", "pe", "pb", "dividend_yield", mode="before"
    )(_number_or_none)


class ScreenerIngestRow(QuoteIngestRow):
    """One company from the Screener.in scrape."""

    sector: str | None = None
    industry: str | None = None
    book_value: float | None = None
    roce: float | None = None
    roe: float | None = None
    face_value: float | None = None
    debt_to_equity: float | None = None
    sales_growth_3y_cagr: float | None = None
    profit_growth_3y_cagr: float | None = None
    fetch_status: str = Field(default="ok", max_length=16)
    source_tier: str = Field(default="tier3_screener_bulk", max_length=32)

    _more_text = field_validator("sector", "industry", mode="before")(_cut_to_column)
    _more_numbers = field_validator(
        "book_value", "roce", "roe", "face_value", "debt_to_equity",
        "sales_growth_3y_cagr", "profit_growth_3y_cagr", mode="before",
    )(_number_or_none)
