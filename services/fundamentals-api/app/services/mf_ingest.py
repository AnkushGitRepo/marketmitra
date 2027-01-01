"""Mutual fund write path (ADR 0067): upsert schemes, NAV points, metrics and
factsheet rows. Called by the token-guarded POST /funds/ingest/* routes, which
the out-of-band refresh job (scripts/refresh_funds.py) drives.
"""

from __future__ import annotations

import asyncio
import logging
import math
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import case, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import MfFactsheetORM, MfMetricsORM, MfNavORM, MfSchemeORM
from app.ingestion.mf_amfi import MAX_NAV
from app.ingestion.mf_ter import SOURCE_LABEL, SchemeRef, TerRow, match_ter
from app.security import log_safe
from app.services.mf_metrics import compute_metrics

logger = logging.getLogger("fundamentals.mf_ingest")

CHUNK = 1000
MIN_TER_ROWS = 500  # the real file has ~2,200; a far smaller one is a bad download, not a TER change
MAX_TER_DROP_SHARE = 0.3  # a file matching this much fewer schemes than hold a ratio now is refused
MIN_STORED_FOR_TER_GUARD = 100  # below this the catalogue is still being seeded
MAX_SWEEP_SHARE = 0.2  # a daily run that would deactivate more than this share of active schemes is refused
MIN_ACTIVE_FOR_SWEEP_GUARD = 100  # below this the catalogue is still being seeded, so a big sweep is normal
ACTIVE_WINDOW_DAYS = 10  # a scheme whose last NAV is older than this vs the newest NAV is dormant

_SCHEME_FIELDS = (
    "name", "base_name", "fund_house", "scheme_type", "category", "sub_category",
    "plan", "option", "isin_growth", "isin_reinvest", "latest_nav", "latest_nav_date",
)
_FACTSHEET_FIELDS = (
    "expense_ratio", "aum_cr", "exit_load", "fund_manager", "benchmark", "launch_date", "as_of",
)


def _chunks(items: list, size: int = CHUNK) -> list[list]:
    return [items[i : i + size] for i in range(0, len(items), size)]


def _to_date(value: object) -> date | None:
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def scheme_values(row: dict, *, newest: date | None) -> dict | None:
    """Validated insert values for one scheme row, or None if unusable."""
    try:
        code = int(row["scheme_code"])
    except (KeyError, TypeError, ValueError):
        return None
    if not row.get("name") or not row.get("fund_house"):
        return None
    nav_date = _to_date(row.get("latest_nav_date"))
    values = {"scheme_code": code, **{f: row.get(f) for f in _SCHEME_FIELDS}}
    values["latest_nav_date"] = nav_date
    # "N.A." NAVs (no usable price) never count as active, whatever the date says.
    values["is_active"] = bool(
        nav_date
        and values.get("latest_nav")
        and newest
        and nav_date >= newest - timedelta(days=ACTIVE_WINDOW_DAYS)
    )
    return values


async def sweep_dormant_schemes(session: AsyncSession, newest: date) -> tuple[int, bool]:
    """Deactivate schemes whose stored latest_nav_date is stale relative to `newest`.
    Returns `(deactivated_count, sweep_refused)` and guards against wiping the catalogue."""
    dormant = MfSchemeORM.is_active.is_(True), (MfSchemeORM.latest_nav_date.is_(None)) | (
        MfSchemeORM.latest_nav_date < newest - timedelta(days=ACTIVE_WINDOW_DAYS)
    )
    active = (await session.execute(select(func.count()).select_from(MfSchemeORM).where(MfSchemeORM.is_active.is_(True)))).scalar_one()
    going = (await session.execute(select(func.count()).select_from(MfSchemeORM).where(*dormant))).scalar_one()
    if active >= MIN_ACTIVE_FOR_SWEEP_GUARD and going > active * MAX_SWEEP_SHARE:
        # One bad date in the file must not take the catalogue offline: keep what we have and say so.
        logger.warning("refusing to deactivate %s of %s active schemes in one run", going, active)
        return 0, True
    stale = await session.execute(update(MfSchemeORM).where(*dormant).values(is_active=False))
    return stale.rowcount or 0, False


async def finalize_schemes(session: AsyncSession, as_of: date) -> dict:
    """Run the dormant-scheme sweep once after all scheme batches have succeeded (#690)."""
    deactivated, sweep_refused = await sweep_dormant_schemes(session, as_of)
    await session.commit()
    return {"deactivated": deactivated, "sweep_refused": sweep_refused}


async def ingest_schemes(
    session: AsyncSession, rows: list[dict], *, as_of: date | None = None, sweep: bool = True
) -> dict:
    """Upsert the scheme master and record each scheme's latest NAV point.

    `as_of` is the newest NAV date of the whole AMFI file. Batched callers should pass
    `sweep=False` and call `finalize_schemes` once after all batches succeed (#690).
    """
    dates = [d for d in (_to_date(r.get("latest_nav_date")) for r in rows) if d]
    newest = as_of or (max(dates) if dates else None)
    # One row per code: ON CONFLICT cannot touch the same row twice in a statement.
    by_code = {v["scheme_code"]: v for v in (scheme_values(r, newest=newest) for r in rows) if v}
    values = list(by_code.values())

    for chunk in _chunks(values):
        stmt = insert(MfSchemeORM).values(chunk)
        update_cols = {c: stmt.excluded[c] for c in (*_SCHEME_FIELDS, "is_active")}
        # AMFI prints "N.A." for a day with no price. That must not wipe a known NAV (and with it the fund's place in
        # the screener, the conviction board and its NAV alerts): keep the last NAV, its date and its status. The
        # sweep below still retires a scheme whose stored date has gone stale.
        for field in ("latest_nav", "latest_nav_date"):
            update_cols[field] = func.coalesce(stmt.excluded[field], getattr(MfSchemeORM, field))
        update_cols["is_active"] = case(
            (stmt.excluded.latest_nav.is_not(None), stmt.excluded.is_active), else_=MfSchemeORM.is_active
        )
        # Most of the ~14k schemes are the same as yesterday: rewrite a row only when a stored value would change.
        changed = or_(*(getattr(MfSchemeORM, c).is_distinct_from(value) for c, value in update_cols.items()))
        update_cols["updated_at"] = func.now()
        await session.execute(
            stmt.on_conflict_do_update(index_elements=["scheme_code"], set_=update_cols, where=changed)
        )
    deactivated = 0
    sweep_refused = False
    if sweep and newest is not None:
        deactivated, sweep_refused = await sweep_dormant_schemes(session, newest)

    nav_points = [
        {"scheme_code": v["scheme_code"], "nav_date": v["latest_nav_date"], "nav": v["latest_nav"]}
        for v in values
        if v["latest_nav_date"] and v["latest_nav"]
    ]
    for chunk in _chunks(nav_points):
        stmt = insert(MfNavORM).values(chunk)
        # AMFI is authoritative for the latest day and occasionally restates it.
        await session.execute(
            stmt.on_conflict_do_update(
                index_elements=["scheme_code", "nav_date"], set_={"nav": stmt.excluded.nav}
            )
        )
    await session.commit()
    return {
        "schemes": len(values),
        "skipped": len(rows) - len(values),
        "nav_points": len(nav_points),
        "deactivated": deactivated,
        "sweep_refused": sweep_refused,
    }


_EMPTY_REPLY_MIN_AGE_DAYS = 365


def _should_stamp_history(inserted: int, launch_date: date | None, today: date) -> bool:
    """Refuse to stamp an empty mfapi reply as backfilled for a fund older than a year (#690)."""
    if inserted > 0:
        return True
    return not (launch_date is not None and (today - launch_date).days > _EMPTY_REPLY_MIN_AGE_DAYS)


async def ingest_nav(session: AsyncSession, scheme_code: int, points: list[list]) -> dict:
    """Insert NAV history points `[iso_date, nav]` for one scheme (idempotent)."""
    known = await session.scalar(
        select(MfSchemeORM.scheme_code).where(MfSchemeORM.scheme_code == scheme_code)
    )
    if known is None:
        return {"scheme_code": scheme_code, "inserted": 0, "error": "unknown scheme"}
    values = []
    for point in points:
        nav_date = _to_date(point[0]) if len(point) == 2 else None
        try:
            nav = float(point[1])
        except (TypeError, ValueError, IndexError):
            continue
        if nav_date and 0 < nav < MAX_NAV and math.isfinite(nav):
            values.append({"scheme_code": scheme_code, "nav_date": nav_date, "nav": nav})
    for chunk in _chunks(values, 2000):
        await session.execute(insert(MfNavORM).values(chunk).on_conflict_do_nothing())
    launch_date = None
    if not values:
        launch_date = await session.scalar(
            select(MfFactsheetORM.launch_date).where(MfFactsheetORM.scheme_code == scheme_code)
        )
    stamped = _should_stamp_history(len(values), launch_date, datetime.now(tz=UTC).date())
    if stamped:
        await session.execute(
            update(MfSchemeORM)
            .where(MfSchemeORM.scheme_code == scheme_code)
            .values(history_checked_at=datetime.now(tz=UTC))
        )
    await session.commit()
    return {"scheme_code": scheme_code, "inserted": len(values), "stamped": stamped}


async def recompute_metrics(session: AsyncSession, scheme_codes: list[int]) -> dict:
    """Recompute and store metrics from the NAV rows held for each scheme."""
    done = skipped = failed = 0
    for code in scheme_codes:
        rows = (
            await session.execute(
                select(MfNavORM.nav_date, MfNavORM.nav)
                .where(MfNavORM.scheme_code == code)
                .order_by(MfNavORM.nav_date)
            )
        ).all()
        series = [(d, float(n)) for d, n in rows]
        if len(series) < 2:
            skipped += 1
            continue
        try:
            metrics = await asyncio.to_thread(compute_metrics, series)
            values = {"scheme_code": code, "as_of": series[-1][0], **metrics}
            stmt = insert(MfMetricsORM).values(**values)
            update_cols = {k: v for k, v in values.items() if k != "scheme_code"}
            update_cols["computed_at"] = datetime.now(tz=UTC)
            # A savepoint, so one bad scheme cannot roll back the rest of the batch.
            async with session.begin_nested():
                await session.execute(
                    stmt.on_conflict_do_update(index_elements=["scheme_code"], set_=update_cols)
                )
            done += 1
        except Exception:
            failed += 1
            logger.exception("metrics upsert failed for scheme %s", log_safe(code))
    await session.commit()
    return {"computed": done, "requested": len(scheme_codes), "skipped": skipped, "failed": failed}


async def ingest_factsheet(session: AsyncSession, rows: list[dict]) -> dict:
    """Upsert disclosed facts. Only provided fields overwrite stored ones."""
    codes = {
        c
        for c in (
            await session.scalars(select(MfSchemeORM.scheme_code).where(
                MfSchemeORM.scheme_code.in_([int(r["scheme_code"]) for r in rows if str(r.get("scheme_code", "")).isdigit()])
            ))
        )
    }
    written = 0
    for row in rows:
        if not str(row.get("scheme_code", "")).isdigit() or int(row["scheme_code"]) not in codes:
            continue
        values = {"scheme_code": int(row["scheme_code"]), "source": str(row.get("source") or "unknown")[:64]}
        for field in _FACTSHEET_FIELDS:
            if row.get(field) is not None:
                values[field] = _to_date(row[field]) if field in ("launch_date", "as_of") else row[field]
        stmt = insert(MfFactsheetORM).values(**values)
        update_cols = {k: v for k, v in values.items() if k != "scheme_code"}
        update_cols["updated_at"] = func.now()
        await session.execute(
            stmt.on_conflict_do_update(index_elements=["scheme_code"], set_=update_cols)
        )
        written += 1
    await session.commit()
    return {"written": written, "skipped": len(rows) - written}


async def backfill_queue(
    session: AsyncSession, limit: int, *, category: str | None = None, after: int = 0
) -> list[int]:
    """Active Direct-Growth schemes whose NAV history has not been fetched yet.

    `category` narrows it (a local seed can do Equity first); `after` is a keyset cursor, so a
    caller can move past a scheme it could not fetch instead of meeting it at the head again.
    """
    stmt = select(MfSchemeORM.scheme_code).where(
        MfSchemeORM.is_active.is_(True),
        MfSchemeORM.plan == "direct",
        MfSchemeORM.option == "growth",
        MfSchemeORM.history_checked_at.is_(None),
        MfSchemeORM.scheme_code > after,
    )
    if category:
        stmt = stmt.where(MfSchemeORM.category == category)
    return list(await session.scalars(stmt.order_by(MfSchemeORM.scheme_code).limit(limit)))


async def metrics_queue(session: AsyncSession, after: int, limit: int) -> list[int]:
    """Next page of active Direct-Growth scheme codes (keyset by code) to recompute."""
    stmt = (
        select(MfSchemeORM.scheme_code)
        .where(
            MfSchemeORM.is_active.is_(True),
            MfSchemeORM.plan == "direct",
            MfSchemeORM.option == "growth",
            MfSchemeORM.scheme_code > after,
        )
        .order_by(MfSchemeORM.scheme_code)
        .limit(limit)
    )
    return list(await session.scalars(stmt))


async def _stored_ter_count(session: AsyncSession) -> int:
    """Active schemes whose expense ratio currently comes from the community tracker."""
    stmt = (
        select(func.count())
        .select_from(MfFactsheetORM)
        .join(MfSchemeORM, MfSchemeORM.scheme_code == MfFactsheetORM.scheme_code)
        .where(
            MfSchemeORM.is_active.is_(True),
            MfFactsheetORM.source == SOURCE_LABEL,
            MfFactsheetORM.expense_ratio.is_not(None),
        )
    )
    return (await session.execute(stmt)).scalar_one()


async def ingest_ter(session: AsyncSession, rows: list[TerRow], as_of: date | None) -> dict:
    """Match community-tracker TER rows to active schemes and store the expense ratio.

    Only `expense_ratio`, `as_of` and `source` are written, so AUM, exit load and the
    like are never clobbered. A figure this source wrote earlier for a scheme that no
    longer matches is cleared: "not available" beats a stale number.
    """
    if len(rows) < MIN_TER_ROWS:
        return {"error": f"refusing {len(rows)} TER rows (expected at least {MIN_TER_ROWS})"}
    schemes = [
        SchemeRef(code, base_name, house, plan, option, sub)
        for code, base_name, house, plan, option, sub in (
            await session.execute(
                select(
                    MfSchemeORM.scheme_code, MfSchemeORM.base_name, MfSchemeORM.fund_house,
                    MfSchemeORM.plan, MfSchemeORM.option, MfSchemeORM.sub_category,
                ).where(MfSchemeORM.is_active.is_(True))
            )
        ).all()
    ]
    assigned, stats = match_ter(rows, schemes)
    if not assigned:
        # A name-format change upstream would otherwise clear every stored expense ratio below.
        return {"error": "refusing a TER file that matched no scheme", **stats}
    previous = await _stored_ter_count(session)
    if previous >= MIN_STORED_FOR_TER_GUARD and len(assigned) < previous * (1 - MAX_TER_DROP_SHARE):
        # A truncated or reformatted file would otherwise clear most stored ratios below.
        error = f"refusing a TER file that fills {len(assigned)} schemes where {previous} have a ratio now"
        logger.warning("%s", error)
        return {"error": error, "previous_schemes": previous, **stats}

    items = list(assigned.items())
    for chunk in _chunks(items):
        values = [
            {"scheme_code": code, "expense_ratio": ter, "as_of": as_of, "source": SOURCE_LABEL}
            for code, ter in chunk
        ]
        stmt = insert(MfFactsheetORM).values(values)
        # With no file date, an unchanged ratio keeps the date it had; a new figure has none to claim.
        new_as_of = (
            stmt.excluded.as_of
            if as_of
            else case((MfFactsheetORM.expense_ratio == stmt.excluded.expense_ratio, MfFactsheetORM.as_of), else_=None)
        )
        await session.execute(
            stmt.on_conflict_do_update(
                index_elements=["scheme_code"],
                set_={
                    "expense_ratio": stmt.excluded.expense_ratio,
                    "as_of": new_as_of,
                    "source": stmt.excluded.source,
                    "updated_at": func.now(),
                },
            )
        )
    stale = await session.execute(
        update(MfFactsheetORM)
        .where(
            MfFactsheetORM.source == SOURCE_LABEL,
            MfFactsheetORM.expense_ratio.is_not(None),
            MfFactsheetORM.scheme_code.not_in(list(assigned)) if assigned else True,
        )
        .values(expense_ratio=None, updated_at=func.now())
    )
    await session.commit()
    return {**stats, "cleared": stale.rowcount or 0, "as_of": as_of.isoformat() if as_of else None}
