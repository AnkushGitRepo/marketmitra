"""Screener feature (ADR 0025): serve/ingest the bulk-refreshed
screener_metrics table. Distinct from fundamentals_service.py's per-company
lazy fetch-on-read path — this table is written wholesale by
scripts/refresh_screener_universe.py via POST /screener/ingest, and read
here purely from Postgres (no live scraping happens on the read path at
all, unlike every other table in this service).
"""

from __future__ import annotations

import logging
from collections import defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, case, func, null, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CompanyMasterORM, ScreenerMetricsORM
from app.ingestion.company_master import better_name, is_placeholder_name
from app.services.board import blend_stale
from app.services.search_service import invalidate_snapshot

logger = logging.getLogger("fundamentals.screener_service")

_NUMERIC_FIELDS = (
    "market_cap", "pe", "pb", "dividend_yield", "roce", "roe",
    "debt_to_equity", "sales_growth_3y_cagr", "profit_growth_3y_cagr",
)

_ORM_FIELDS = {
    "symbol", "name", "sector", "industry", "market_cap", "current_price",
    "pe", "book_value", "pb", "dividend_yield", "roce", "roe", "face_value",
    "debt_to_equity", "sales_growth_3y_cagr", "profit_growth_3y_cagr",
    "fetch_status", "source_tier",
}


# Owned by the daily bulk-quote job (POST /screener/quotes). Once a symbol has
# a live quote, the slower Screener.in scrape must not overwrite these with
# its own (older, consolidated-vs-standalone-ambiguous) numbers.
_QUOTE_OWNED_FIELDS = ("market_cap", "current_price", "pe", "pb", "dividend_yield")

# At most this share of a stalest-first run goes to SME, so a newly added SME
# universe cannot starve the main-board refresh (ADR 0066).
_SME_STALE_SHARE = 0.25

# A quote this close to the newest one belongs to the same daily run: its batches are stamped minutes apart (the job is
# capped at 10 minutes) and scheduled runs are a day apart. A few hours also keeps a same-day re-run together.
_QUOTE_RUN_WINDOW = timedelta(hours=6)


def _row_to_values(row: dict) -> dict | None:
    values = {k: v for k, v in row.items() if k in _ORM_FIELDS}
    symbol = values.get("symbol")
    if not symbol or not values.get("name"):
        return None
    values["symbol"] = str(symbol).upper()
    values.setdefault("fetch_status", "ok")
    values.setdefault("source_tier", "tier3_screener_bulk")
    now = datetime.now(tz=UTC)
    values["fetched_at"] = now
    values["fundamentals_updated_at"] = now
    return values


def _scrape_update_cols(stmt, values: dict, *, quoted: bool, is_sme: bool = False) -> dict:
    """What a Screener.in scrape writes on conflict. Everything it scraped, except: a
    placeholder name (the symbol itself) never replaces a real one, and on a symbol that
    already has a live quote the quote-owned figures are only filled in where the quote
    left them empty. For an SME share only the price is quote-owned: Yahoo gives it no market cap, P/E or P/B, so
    the scrape has to keep those current."""
    cols = {k: stmt.excluded[k] for k in values if k != "symbol"}
    if is_placeholder_name(values["symbol"], str(values["name"])):
        cols.pop("name", None)
    if quoted:
        for field in ("current_price",) if is_sme else _QUOTE_OWNED_FIELDS:
            if field in cols:
                cols[field] = func.coalesce(getattr(ScreenerMetricsORM, field), stmt.excluded[field])
    return cols


def _by_symbol(rows: list[dict]) -> list[dict]:
    """One row per symbol, later values winning: Postgres refuses to upsert the same row twice in one statement."""
    merged: dict[str, dict] = {}
    for row in rows:
        symbol = str(row.get("symbol") or "").upper()
        if symbol:
            merged[symbol] = {**merged.get(symbol, {}), **row, "symbol": symbol}
    return list(merged.values())


async def ingest_screener_metrics(session: AsyncSession, rows: list[dict]) -> dict:
    """Upsert on symbol — a `failed` row (page fetch itself failed, per
    scraper.fetch_screener_snapshot's contract) is never passed in here at
    all by the refresh script, so a symbol's last successful values simply
    stand untouched until the next run succeeds for it.

    Rows that write the same columns under the same ownership rules share one
    multi-row statement, so a batch costs a few statements, not one per row."""
    batch = [values for row in _by_symbol(rows) if (values := _row_to_values(row)) is not None]
    if not batch:
        return {"ingested": 0}
    wanted = [values["symbol"] for values in batch]
    quoted = set(
        (
            await session.execute(
                select(ScreenerMetricsORM.symbol).where(
                    ScreenerMetricsORM.quote_updated_at.is_not(None), ScreenerMetricsORM.symbol.in_(wanted)
                )
            )
        ).scalars()
    )
    sme = set(
        (
            await session.execute(
                select(CompanyMasterORM.symbol).where(
                    CompanyMasterORM.is_sme.is_(True), CompanyMasterORM.symbol.in_(wanted)
                )
            )
        ).scalars()
    )
    groups: defaultdict[tuple, list[dict]] = defaultdict(list)
    for values in batch:
        symbol = values["symbol"]
        key = (
            tuple(sorted(values)),
            is_placeholder_name(symbol, str(values["name"])),
            symbol in quoted,
            symbol in sme,
        )
        groups[key].append(values)
    for (_, _, is_quoted, is_sme), group in groups.items():
        stmt = insert(ScreenerMetricsORM).values(group)
        update_cols = _scrape_update_cols(stmt, group[0], quoted=is_quoted, is_sme=is_sme)
        await session.execute(stmt.on_conflict_do_update(index_elements=["symbol"], set_=update_cols))
    await session.commit()
    return {"ingested": len(batch)}


_QUOTE_FIELDS = ("market_cap", "current_price", "pe", "pb", "dividend_yield")
_CLEARABLE_QUOTE_FIELDS = ("pe", "pb", "dividend_yield")


async def ingest_quotes(session: AsyncSession, rows: list[dict]) -> dict:
    """Upsert the price-derived columns only. A symbol with no row yet gets a
    `quote_only` row (name from company_master), so market-cap / P/E / P/B /
    yield filters work for the whole universe before any Screener.in scrape
    has reached that company. An existing row keeps its fetch_status and its
    fundamentals untouched."""
    batch = _by_symbol(rows)
    wanted = {row["symbol"] for row in batch}
    if not wanted:
        return {"ingested": 0, "skipped": 0}
    companies = (
        await session.execute(
            select(CompanyMasterORM.symbol, CompanyMasterORM.name, CompanyMasterORM.is_sme).where(
                CompanyMasterORM.symbol.in_(wanted)
            )
        )
    ).all()
    names = {symbol: name for symbol, name, _ in companies}
    sme = {symbol for symbol, _, is_sme in companies if is_sme}
    now = datetime.now(tz=UTC)
    count = skipped = 0
    renamed = False
    # Rows that update the same columns share one multi-row statement.
    groups: defaultdict[tuple[str, ...], list[dict]] = defaultdict(list)
    for row in batch:
        symbol = row["symbol"]
        if symbol not in names:
            skipped += 1  # not in the NSE universe — never invent a company
            continue
        quote = {f: row.get(f) for f in _QUOTE_FIELDS if row.get(f) is not None}
        if not quote:
            skipped += 1
            continue
        # An SME row starts with its symbol as the name; the quote feed carries the real one.
        real = better_name(symbol, names[symbol], row.get("name"))
        if real:
            await session.execute(update(CompanyMasterORM).where(CompanyMasterORM.symbol == symbol).values(name=real))
            names[symbol] = real
            renamed = True
        values = {"symbol": symbol, "name": names[symbol], "fetch_status": "quote_only",
                  "source_tier": "yahoo_bulk_quote", "quote_updated_at": now,
                  **{f: quote.get(f) for f in _QUOTE_FIELDS}}
        # A quote with a price but no positive P/E, P/B or yield means the company no longer has one (it turned
        # loss-making, or stopped paying), so the stored figure is cleared, not kept: otherwise "P/E under 20" keeps
        # matching a company on a P/E it had months ago. Market cap is left alone: a missing one is a feed gap.
        # That reading needs a quote that carries valuations. A price-only one says nothing about them, and an SME
        # share's come from the Screener.in scrape, not from Yahoo, so neither clears anything.
        has_valuation = any(f in quote for f in ("market_cap", *_CLEARABLE_QUOTE_FIELDS))
        can_clear = has_valuation and symbol not in sme
        set_cols = [*quote, *(f for f in _CLEARABLE_QUOTE_FIELDS if can_clear and f not in quote), "quote_updated_at"]
        if not is_placeholder_name(symbol, names[symbol]):
            set_cols.append("name")
        groups[tuple(set_cols)].append(values)
        count += 1
    for columns, group in groups.items():
        stmt = insert(ScreenerMetricsORM).values(group)
        # A column in `columns` that the quote did not carry is NULL in `excluded`, which is what clears it.
        await session.execute(
            stmt.on_conflict_do_update(index_elements=["symbol"], set_={c: stmt.excluded[c] for c in columns})
        )
    await session.commit()
    if renamed:
        invalidate_snapshot()
    return {"ingested": count, "skipped": skipped}


async def _stale_on(session: AsyncSession, is_sme: bool, limit: int) -> list[dict]:
    stmt = (
        select(CompanyMasterORM.symbol, CompanyMasterORM.name)
        .outerjoin(ScreenerMetricsORM, ScreenerMetricsORM.symbol == CompanyMasterORM.symbol)
        .where(CompanyMasterORM.is_sme.is_(is_sme))
        .order_by(
            ScreenerMetricsORM.fundamentals_updated_at.asc().nullsfirst(),
            ScreenerMetricsORM.market_cap.desc().nullslast(),
            CompanyMasterORM.symbol,
        )
        .limit(limit)
    )
    return [{"symbol": sym, "name": name, "is_sme": is_sme} for sym, name in (await session.execute(stmt)).all()]


async def stale_symbols(session: AsyncSession, limit: int) -> list[dict]:
    """Companies whose Screener.in fundamentals are missing or oldest,
    never-scraped first, bigger companies first within a tier — what the
    incremental job refreshes each run instead of the whole universe. SME is
    capped to a share of the run (ADR 0066); `is_sme` lets the job judge the two
    boards' failures separately."""
    mainboard, sme = await _stale_on(session, False, limit), await _stale_on(session, True, limit)
    return blend_stale(mainboard, sme, limit, _SME_STALE_SHARE)


# A negative figure in these means negative net worth, not "little debt" or
# "cheap", so it must not rank or pass as a low value (#883).
_NEGATIVE_MEANS_NEGATIVE_EQUITY = ("debt_to_equity", "pb")


def shown_pb(book_value: float | None, pb: float | None) -> float | None:
    """P/B comes from the daily quote and book value from the slower scrape. A positive P/B beside a book
    value of zero or less contradicts it, so it is left blank (#911)."""
    contradicts = pb is not None and pb > 0 and book_value is not None and book_value <= 0
    return None if contradicts else pb


# `shown_pb` in SQL, so filters and sorting judge the same figure the reply carries.
_SHOWN_PB = case(
    (and_(ScreenerMetricsORM.book_value <= 0, ScreenerMetricsORM.pb > 0), null()),
    else_=ScreenerMetricsORM.pb,
)


def _column(field: str):
    return _SHOWN_PB if field == "pb" else getattr(ScreenerMetricsORM, field)


def _apply_range_filters(stmt, filters: dict):
    for field in _NUMERIC_FIELDS:
        column = _column(field)
        min_val = filters.get(f"{field}_min")
        if min_val is not None:
            stmt = stmt.where(column >= min_val)
        max_val = filters.get(f"{field}_max")
        if max_val is not None:
            stmt = stmt.where(column <= max_val)
            # A negative bound is a deliberate search for those companies.
            if field in _NEGATIVE_MEANS_NEGATIVE_EQUITY and max_val >= 0 and (min_val is None or min_val >= 0):
                stmt = stmt.where(column >= 0)
    return stmt


def _order_by(filters: dict) -> list:
    """Server-side sort so "sort by ROE" ranks the whole matching set, not
    just the page that happened to be loaded. `sort_by` is validated against
    the numeric-field allow-list (never interpolated); NULLs always last, and
    market cap breaks ties so the order is deterministic."""
    sort_by = filters.get("sort_by")
    tiebreak = [ScreenerMetricsORM.market_cap.desc().nullslast(), ScreenerMetricsORM.symbol]
    if sort_by not in _NUMERIC_FIELDS:
        return tiebreak
    column = _column(sort_by)
    ascending = filters.get("order") == "asc"
    primary = column.asc() if ascending else column.desc()
    # Ascending means "lowest first": negative net worth goes after every real value.
    negative_last = [(column < 0).asc().nullslast()] if ascending and sort_by in _NEGATIVE_MEANS_NEGATIVE_EQUITY else []
    return [*negative_last, primary.nullslast(), *tiebreak]


async def get_screener_stats(session: AsyncSession, board: str = "mainboard") -> dict:
    """Coverage + freshness for one board (or `all`), so the UI can say how much
    of the universe a fundamentals-based filter can actually see. `by_board`
    always carries both universe sizes."""
    def universe_count(is_sme: bool | None):
        stmt = select(func.count()).select_from(CompanyMasterORM)
        return stmt if is_sme is None else stmt.where(CompanyMasterORM.is_sme.is_(is_sme))

    mainboard = await session.scalar(universe_count(False))
    sme = await session.scalar(universe_count(True))
    universe = {"mainboard": mainboard, "sme": sme, "all": (mainboard or 0) + (sme or 0)}[board]
    latest_quote = select(func.max(ScreenerMetricsORM.quote_updated_at)).scalar_subquery()
    in_latest_run = ScreenerMetricsORM.quote_updated_at >= latest_quote - _QUOTE_RUN_WINDOW
    quoted, quote_at, with_fundamentals, fundamentals_at, current, oldest_fundamentals_at = (
        await session.execute(
            _on_board(
                select(
                    func.count(ScreenerMetricsORM.quote_updated_at),
                    func.max(ScreenerMetricsORM.quote_updated_at),
                    func.count(ScreenerMetricsORM.fundamentals_updated_at),
                    func.max(ScreenerMetricsORM.fundamentals_updated_at),
                    func.count().filter(in_latest_run),
                    func.min(ScreenerMetricsORM.fundamentals_updated_at),
                ),
                board,
            )
        )
    ).one()
    return {
        "universe": universe or 0,
        "by_board": {"mainboard": mainboard or 0, "sme": sme or 0},
        "with_quotes": quoted,
        "with_fundamentals": with_fundamentals,
        "quotes_updated_at": quote_at,
        "fundamentals_updated_at": fundamentals_at,
        "quotes_current": current,
        "fundamentals_oldest_at": oldest_fundamentals_at,
    }


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _on_board(stmt, board: str):
    """Restricts to one listing board through the company master, which owns
    `is_sme` (no column on screener_metrics, so no migration). `all` adds nothing."""
    if board == "all":
        return stmt
    boards = select(CompanyMasterORM.symbol).where(CompanyMasterORM.is_sme.is_(board == "sme"))
    return stmt.where(ScreenerMetricsORM.symbol.in_(boards))


def _filtered(stmt, filters: dict):
    """Shared by the page query and the total count so they can never
    disagree about what "matching" means."""
    stmt = stmt.where(ScreenerMetricsORM.fetch_status != "failed")
    stmt = _on_board(stmt, filters.get("board") or "mainboard")
    sector = filters.get("sector")
    if sector:
        stmt = stmt.where(ScreenerMetricsORM.sector == sector)
    industry = filters.get("industry")
    if industry:
        stmt = stmt.where(ScreenerMetricsORM.industry == industry)
    text = (filters.get("q") or "").strip()
    if text:
        pattern = f"%{_escape_like(text)}%"
        stmt = stmt.where(
            or_(
                ScreenerMetricsORM.symbol.ilike(pattern, escape="\\"),
                ScreenerMetricsORM.name.ilike(pattern, escape="\\"),
            )
        )
    return _apply_range_filters(stmt, filters)


async def query_screener_page(session: AsyncSession, filters: dict) -> tuple[list[tuple[ScreenerMetricsORM, bool]], int]:
    """One page, each row paired with whether it is an SME company (from the master), and the total
    number of matches. The total rides on the rows (COUNT(*) OVER()), so a page costs one query."""
    stmt = (
        select(ScreenerMetricsORM, CompanyMasterORM.is_sme, func.count().over())
        .outerjoin(CompanyMasterORM, CompanyMasterORM.symbol == ScreenerMetricsORM.symbol)
    )
    stmt = _filtered(stmt, filters).order_by(*_order_by(filters))
    offset = filters.get("offset") or 0
    stmt = stmt.offset(offset).limit(filters.get("limit") or 100)
    found = (await session.execute(stmt)).all()
    rows = [(row, bool(is_sme)) for row, is_sme, _ in found]
    if found:
        return rows, int(found[0][2])
    # A page past the end has no row to carry the total.
    return rows, await _count_matches(session, filters) if offset else 0


async def _count_matches(session: AsyncSession, filters: dict) -> int:
    stmt = _filtered(select(func.count()).select_from(ScreenerMetricsORM), filters)
    return int(await session.scalar(stmt) or 0)


async def get_screener_facets(session: AsyncSession, sector: str | None = None, board: str = "mainboard") -> dict:
    """Sector/industry options with company counts, from what's actually in
    the data. `industries` is narrowed to `sector` when given, so the UI's
    industry dropdown only offers industries that exist inside that sector."""
    base = ScreenerMetricsORM.fetch_status != "failed"
    sector_rows = (
        await session.execute(
            _on_board(
                select(ScreenerMetricsORM.sector, func.count())
                .where(base, ScreenerMetricsORM.sector.is_not(None))
                .group_by(ScreenerMetricsORM.sector),
                board,
            )
        )
    ).all()
    industry_stmt = _on_board(
        select(ScreenerMetricsORM.industry, func.count())
        .where(base, ScreenerMetricsORM.industry.is_not(None))
        .group_by(ScreenerMetricsORM.industry),
        board,
    )
    if sector:
        industry_stmt = industry_stmt.where(ScreenerMetricsORM.sector == sector)
    industry_rows = (await session.execute(industry_stmt)).all()
    return {
        "sectors": sorted(name for name, _ in sector_rows),
        "industries": sorted(name for name, _ in industry_rows),
        "sector_counts": {name: n for name, n in sector_rows},
        "industry_counts": {name: n for name, n in industry_rows},
    }
