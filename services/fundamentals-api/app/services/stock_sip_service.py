"""Database queries and batch upsert service for precomputed Stock SIP metrics (issue #462)."""

from __future__ import annotations

import math
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CompanyMasterORM, StockSipMetricsORM
from app.services.screener_service import _escape_like

ALLOWED_FLOAT_COLS: tuple[str, ...] = (
    "market_cap",
    "current_price",
    "sip_xirr_1y",
    "sip_xirr_3y",
    "sip_xirr_5y",
    "sip_xirr_10y",
    "total_invested_5y",
    "corpus_1y",
    "corpus_3y",
    "corpus_5y",
    "corpus_10y",
    "max_sip_drawdown_5y",
    "nifty50_sip_alpha_5y",
    "rolling_3y_consistency_pct",
    "min_single_share_sip",
)

SORT_COLUMNS = {
    "sip_xirr_1y": StockSipMetricsORM.sip_xirr_1y,
    "sip_xirr_3y": StockSipMetricsORM.sip_xirr_3y,
    "sip_xirr_5y": StockSipMetricsORM.sip_xirr_5y,
    "sip_xirr_10y": StockSipMetricsORM.sip_xirr_10y,
    "corpus_1y": StockSipMetricsORM.corpus_1y,
    "corpus_3y": StockSipMetricsORM.corpus_3y,
    "corpus_5y": StockSipMetricsORM.corpus_5y,
    "corpus_10y": StockSipMetricsORM.corpus_10y,
    "max_sip_drawdown_5y": StockSipMetricsORM.max_sip_drawdown_5y,
    "nifty50_sip_alpha_5y": StockSipMetricsORM.nifty50_sip_alpha_5y,
    "rolling_3y_consistency_pct": StockSipMetricsORM.rolling_3y_consistency_pct,
    "market_cap": StockSipMetricsORM.market_cap,
    "current_price": StockSipMetricsORM.current_price,
    "avg_daily_volume": StockSipMetricsORM.avg_daily_volume,
}


def _clean_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _clean_int(val: Any) -> int | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num) or num < 0:
        return None
    return round(num)


def _clean_str(val: Any, max_len: int) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    return s[:max_len]


def _row_to_values(raw: dict[str, Any]) -> dict[str, Any] | None:
    symbol = _clean_str(raw.get("symbol"), 32)
    if not symbol:
        return None
    values: dict[str, Any] = {
        "symbol": symbol.upper(),
        "company_name": _clean_str(raw.get("company_name"), 200),
        "sector": _clean_str(raw.get("sector"), 100),
        "market_cap_tier": _clean_str(raw.get("market_cap_tier"), 16),
        "avg_daily_volume": _clean_int(raw.get("avg_daily_volume")),
    }
    for col in ALLOWED_FLOAT_COLS:
        values[col] = _clean_float(raw.get(col))
    return values


def _filtered(stmt: Any, filters: dict[str, Any]) -> Any:
    board = filters.get("board", "mainboard")
    if board == "mainboard":
        stmt = stmt.join(CompanyMasterORM, StockSipMetricsORM.symbol == CompanyMasterORM.symbol).where(
            CompanyMasterORM.is_sme.is_(False)
        )
    elif board == "sme":
        stmt = stmt.join(CompanyMasterORM, StockSipMetricsORM.symbol == CompanyMasterORM.symbol).where(
            CompanyMasterORM.is_sme.is_(True)
        )

    sector = filters.get("sector")
    if isinstance(sector, str) and sector.strip():
        stmt = stmt.where(
            StockSipMetricsORM.sector.ilike(_escape_like(sector.strip()), escape="\\")
        )

    tier = filters.get("market_cap_tier")
    if isinstance(tier, str) and tier.strip():
        stmt = stmt.where(StockSipMetricsORM.market_cap_tier == tier.strip().title())

    min_mcap = filters.get("min_market_cap")
    if min_mcap is not None:
        stmt = stmt.where(StockSipMetricsORM.market_cap >= float(min_mcap))

    min_vol = filters.get("min_avg_volume")
    if min_vol is not None:
        stmt = stmt.where(StockSipMetricsORM.avg_daily_volume >= int(min_vol))

    max_price = filters.get("max_price")
    if max_price is not None:
        stmt = stmt.where(StockSipMetricsORM.current_price <= float(max_price))

    search = filters.get("search")
    if isinstance(search, str) and search.strip():
        pat = f"%{_escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                StockSipMetricsORM.symbol.ilike(pat, escape="\\"),
                StockSipMetricsORM.company_name.ilike(pat, escape="\\"),
            )
        )
    return stmt


def _order_by(filters: dict[str, Any]) -> tuple[Any, ...]:
    sort_by = str(filters.get("sort_by") or "sip_xirr_5y")
    order = str(filters.get("order") or "desc").lower()
    col = SORT_COLUMNS.get(sort_by) or StockSipMetricsORM.sip_xirr_5y
    primary = col.asc().nullslast() if order == "asc" else col.desc().nullslast()
    return (
        primary,
        StockSipMetricsORM.market_cap.desc().nullslast(),
        StockSipMetricsORM.symbol.asc(),
    )


def _orm_to_dict(row: StockSipMetricsORM) -> dict[str, Any]:
    out: dict[str, Any] = {
        "symbol": row.symbol,
        "company_name": row.company_name,
        "sector": row.sector,
        "market_cap_tier": row.market_cap_tier,
        "avg_daily_volume": int(row.avg_daily_volume) if row.avg_daily_volume is not None else None,
        "updated_at": row.updated_at,
    }
    for col in ALLOWED_FLOAT_COLS:
        val = getattr(row, col)
        out[col] = float(val) if val is not None else None
    return out


async def query_stock_sip_metrics(session: AsyncSession, filters: dict[str, Any]) -> list[dict[str, Any]]:
    """Return filtered, sorted, paginated Stock SIP metrics rows."""
    limit = int(filters.get("limit") or 50)
    offset = int(filters.get("offset") or 0)
    stmt = _filtered(select(StockSipMetricsORM), filters)
    stmt = stmt.order_by(*_order_by(filters)).limit(limit).offset(offset)
    result = await session.execute(stmt)
    return [_orm_to_dict(row) for row in result.scalars().all()]


async def count_stock_sip_metrics(session: AsyncSession, filters: dict[str, Any]) -> int:
    """Count total rows matching the given Stock SIP screener filters."""
    stmt = _filtered(select(func.count()).select_from(StockSipMetricsORM), filters)
    return int((await session.execute(stmt)).scalar_one() or 0)


async def ingest_stock_sip_metrics(
    session: AsyncSession, rows: list[dict[str, Any]], chunk_size: int = 500
) -> dict[str, int]:
    """Upsert precomputed Stock SIP metrics rows by symbol (last row wins within a batch)."""
    deduped: dict[str, dict[str, Any]] = {}
    skipped = 0
    for raw in rows:
        cleaned = _row_to_values(raw)
        if cleaned is None:
            skipped += 1
            continue
        deduped[cleaned["symbol"]] = cleaned

    if not deduped:
        return {"ingested": 0, "skipped": skipped}

    records = list(deduped.values())
    for start in range(0, len(records), chunk_size):
        chunk = records[start : start + chunk_size]
        stmt = insert(StockSipMetricsORM).values(chunk)
        update_cols = {
            col: getattr(stmt.excluded, col)
            for col in chunk[0]
            if col != "symbol"
        }
        update_cols["updated_at"] = func.now()
        stmt = stmt.on_conflict_do_update(index_elements=["symbol"], set_=update_cols)
        await session.execute(stmt)

    await session.commit()
    return {"ingested": len(records), "skipped": skipped}
