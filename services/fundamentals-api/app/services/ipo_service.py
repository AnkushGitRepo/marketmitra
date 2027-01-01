"""IPO tracker service (ADR 0017): serve from Postgres, lazy TTL refresh on
read, and an `ingest_ipos` entry
point the scheduled headless-browser job calls via POST /ipos/ingest.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import IpoORM
from app.ingestion.tier3_ipo_scraper import scraper as ipo_scraper
from app.ingestion.tier3_ipo_scraper.scraper import ist_today

logger = logging.getLogger("fundamentals.ipo_service")
_settings = get_settings()

_STATUS_ORDER = {"open": 0, "upcoming": 1, "closed": 2, "listed": 3}

_DATE_FIELDS = {"open_date", "close_date", "allotment_date", "listing_date"}
_DATETIME_FIELDS = {"gmp_updated_at", "sub_as_of"}
_ORM_FIELDS = {
    "slug", "name", "source_url", "category", "status", "price", "ipo_size_cr",
    "lot_size", "rating", "subscription_times", "sub_qib", "sub_nii", "sub_snii", "sub_bnii",
    "sub_retail", "anchor", "gmp", "gmp_pct",
    "gmp_low", "gmp_high", *_DATETIME_FIELDS, *_DATE_FIELDS,
}


def _coerce(col: str, val: object) -> object:
    """The out-of-band ingest job POSTs JSON, so dates arrive as ISO
    strings — turn them back into date/datetime for the ORM. Values that
    are already the right type (the in-process lazy-refresh path) pass
    through."""
    if val is None or not isinstance(val, str):
        return val
    try:
        if col in _DATE_FIELDS:
            return date.fromisoformat(val[:10])
        if col in _DATETIME_FIELDS:
            return datetime.fromisoformat(val)
    except ValueError:
        return None
    return val


def _row_to_values(row: dict) -> dict | None:
    values = {}
    for key, val in row.items():
        if key in _ORM_FIELDS:
            coerced = _coerce(key, val)
            # A missing value (a relabelled column, an unparseable date) must never overwrite a stored one.
            if coerced is not None:
                values[key] = coerced
    if not values.get("slug") or not values.get("name"):
        return None
    values.setdefault("source_tier", "tier3_ipo_aggregator")
    values["fetched_at"] = datetime.now(tz=UTC)
    return values


async def _upsert(session: AsyncSession, rows: list[dict]) -> tuple[int, list[dict]]:
    """Update-first with a savepoint per row so one bad row cannot roll back the batch (#697)."""
    count = 0
    rejected: list[dict] = []
    for idx, row in enumerate(rows):
        values = _row_to_values(row)
        if values is None:
            rejected.append({"index": idx, "slug": row.get("slug"), "error": "missing slug or name"})
            continue
        update_cols = {k: v for k, v in values.items() if k != "slug"}
        try:
            async with session.begin_nested():
                await session.execute(
                    insert(IpoORM)
                    .values(**values)
                    .on_conflict_do_update(index_elements=["slug"], set_=update_cols)
                )
            count += 1
        except Exception as exc:  # noqa: BLE001 - isolate one failing row from the rest of the batch
            logger.warning("ipo upsert rejected slug=%s: %s", values.get("slug"), type(exc).__name__)
            rejected.append({"index": idx, "slug": values.get("slug"), "error": type(exc).__name__})
    await session.commit()
    return count, rejected


UNDATED_CLOSED_RETENTION_DAYS = 90


async def _prune(session: AsyncSession) -> None:
    today = ist_today()
    cutoff = today - timedelta(days=_settings.ipo_listed_retention_days)
    await session.execute(
        delete(IpoORM).where(IpoORM.status == "listed", IpoORM.listing_date < cutoff)
    )
    # Closed issues that never received a listing date are pruned after 90 days (#698).
    closed_cutoff = today - timedelta(days=UNDATED_CLOSED_RETENTION_DAYS)
    await session.execute(
        delete(IpoORM).where(
            IpoORM.status == "closed",
            IpoORM.listing_date.is_(None),
            func.coalesce(IpoORM.close_date, func.date(IpoORM.fetched_at)) < closed_cutoff,
        )
    )
    await session.commit()


async def ingest_ipos(session: AsyncSession, rows: list[dict]) -> dict:
    """Called by POST /ipos/ingest (the headless-browser refresh job) and by
    the lazy read-path refresh. Upserts on slug, then prunes old listings."""
    written, rejected = await _upsert(session, rows)
    await _prune(session)
    total = await session.scalar(select(func.count()).select_from(IpoORM))
    return {"ingested": written, "rejected": rejected, "total": int(total or 0)}


# After a scrape that returns nothing (source down or blocking us) readers must not each retry it: back off.
_SCRAPE_BACKOFF = timedelta(minutes=10)
_last_failed_scrape: datetime | None = None
_scrape_lock = asyncio.Lock()


async def _refresh_if_stale(session: AsyncSession) -> None:
    global _last_failed_scrape
    newest = await session.scalar(select(func.max(IpoORM.fetched_at)))
    if newest is not None:
        if newest.tzinfo is None:
            newest = newest.replace(tzinfo=UTC)
        if datetime.now(UTC) - newest <= timedelta(minutes=_settings.ipo_cache_ttl_minutes):
            return
    async with _scrape_lock:  # one scrape at a time; the others wait, then see its result or the back-off
        if _last_failed_scrape is not None and datetime.now(UTC) - _last_failed_scrape < _SCRAPE_BACKOFF:
            return
        rows = await ipo_scraper.fetch_ipo_list()
        if rows:
            _last_failed_scrape = None
            await ingest_ipos(session, rows)
        else:
            _last_failed_scrape = datetime.now(UTC)
            logger.warning("ipo scrape returned nothing; backing off %s", _SCRAPE_BACKOFF)


async def get_ipos(session: AsyncSession, status: str | None = None) -> list[dict]:
    await _refresh_if_stale(session)

    ipos = (await session.execute(select(IpoORM))).scalars().all()
    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    rows = [{**_to_dict(i), "status": _current_status(i, now)} for i in ipos]
    if status:
        rows = [r for r in rows if r["status"] == status]
    return sorted(
        rows,
        key=lambda r: (_STATUS_ORDER.get(r["status"], 9), r["open_date"] or r["listing_date"] or date.max),
    )


_LIFECYCLE = ("upcoming", "open", "closed", "listed")


def _current_status(ipo: IpoORM, now: datetime) -> str:
    """The stored status is from the last scrape; the dates may have moved on since. Only ever forwards (#696)."""
    by_date = ipo_scraper._derive_status(
        ipo.open_date, ipo.close_date, ipo.listing_date, now.date(), "", ipo_scraper.listed_through(now)
    )
    rank = {s: n for n, s in enumerate(_LIFECYCLE)}
    return by_date if rank[by_date] > rank.get(ipo.status, len(rank)) else ipo.status


def _to_dict(i: IpoORM) -> dict:
    def f(v) -> float | None:
        return float(v) if v is not None else None

    return {
        "slug": i.slug,
        "name": i.name,
        "source_url": i.source_url,
        "category": i.category,
        "status": i.status,
        "price": f(i.price),
        "ipo_size_cr": f(i.ipo_size_cr),
        "lot_size": i.lot_size,
        "rating": i.rating,
        "subscription_times": f(i.subscription_times),
        "sub_qib": f(i.sub_qib),
        "sub_nii": f(i.sub_nii),
        "sub_snii": f(i.sub_snii),
        "sub_bnii": f(i.sub_bnii),
        "sub_retail": f(i.sub_retail),
        "sub_as_of": i.sub_as_of,
        "anchor": i.anchor,
        "gmp": f(i.gmp),
        "gmp_pct": f(i.gmp_pct),
        "gmp_low": f(i.gmp_low),
        "gmp_high": f(i.gmp_high),
        "gmp_updated_at": i.gmp_updated_at,
        "open_date": i.open_date,
        "close_date": i.close_date,
        "allotment_date": i.allotment_date,
        "listing_date": i.listing_date,
        "source_tier": i.source_tier,
        "fetched_at": i.fetched_at,
    }
