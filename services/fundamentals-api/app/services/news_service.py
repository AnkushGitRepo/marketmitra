"""News feed service (ADR 0015): lazy TTL refresh-on-read over Postgres,
same shape as the ratios/prices caches. A read re-fetches only when the
newest relevant row is older than the TTL.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import CompanyMasterORM, NewsItemORM, NewsItemSymbolORM
from app.ingestion import news as ingest
from app.ingestion import news_decision, regulators
from app.services.search_service import ensure_company_master_populated

logger = logging.getLogger("fundamentals.news_service")
_settings = get_settings()

# Google-News-per-symbol always runs for these, so popular stock pages have
# news even when nobody holds them. Mirrors src/lib/dashboard/watchlist.ts.
TRACKED_SYMBOLS: tuple[str, ...] = (
    "RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK",
    "SBIN", "ITC", "LT", "HINDUNILVR", "BHARTIARTL",
)

_MAX_SYMBOLS_PER_READ = 25
# Retention is counted in days, so old rows need not be deleted on every refresh (#704).
PRUNE_INTERVAL = timedelta(hours=1)

# A read that refreshes inline is one the app gives 15 s (#942). Google News answers 429 to bursts, so only a few at once.
SYMBOL_FETCH_CONCURRENCY = 4
SYMBOL_FETCH_BUDGET_SECONDS = 7.0
# No further symbol is stored after this long; it is picked up by the next read.
SYMBOL_REFRESH_BUDGET_SECONDS = 9.0


# --- cursor ------------------------------------------------------------------

def _encode_cursor(published_at: datetime, item_id: int) -> str:
    raw = json.dumps([published_at.isoformat(), item_id]).encode()
    return base64.urlsafe_b64encode(raw).decode()


def parse_cursor(cursor: str | None) -> tuple[datetime, int] | None:
    """Decode a pagination cursor, raising ValueError if a non-empty cursor is malformed (#702)."""
    if not cursor:
        return None
    try:
        decoded = json.loads(base64.urlsafe_b64decode(cursor.encode()))
        if not isinstance(decoded, list) or len(decoded) != 2:
            raise ValueError("Invalid cursor")
        iso, item_id = decoded
        return datetime.fromisoformat(iso), int(item_id)
    except Exception as exc:  # noqa: BLE001
        raise ValueError("Invalid cursor") from exc


def _decode_cursor(cursor: str | None) -> tuple[datetime, int] | None:
    return parse_cursor(cursor)


# --- staleness -------------------------------------------------------------

async def _newest_broad(session: AsyncSession) -> datetime | None:
    """The broad stream's own freshness: not per-company Google items or regulator notices."""
    sources = [label for label, _ in ingest.BROAD_FEEDS]
    return await session.scalar(select(func.max(NewsItemORM.published_at)).where(NewsItemORM.source.in_(sources)))


async def _newest_by_symbol(session: AsyncSession, symbols: list[str]) -> dict[str, datetime]:
    """symbol -> its newest stored headline, in one query. A symbol with nothing stored is absent."""
    rows = await session.execute(
        select(NewsItemSymbolORM.symbol, func.max(NewsItemORM.published_at))
        .join(NewsItemORM)
        .where(NewsItemSymbolORM.symbol.in_(symbols))
        .group_by(NewsItemSymbolORM.symbol)
    )
    return dict(rows.all())


# When a refresh was last tried, per key ("broad" or "sym:<SYMBOL>"), in this process. A refresh that found nothing (a
# quiet stock, a blocked source) leaves no newer row, so without this every read would run it again.
_attempts: dict[str, datetime] = {}


def _refresh_is_due(key: str, newest: datetime | None, ttl_minutes: int, now: datetime | None = None) -> bool:
    """True when `key` is stale and has not been tried within the TTL."""
    now = now or datetime.now(UTC)
    if not _is_stale(newest, ttl_minutes, now):
        return False
    last = _attempts.get(key)
    return last is None or now - last >= timedelta(minutes=ttl_minutes)


def _should_refresh(key: str, newest: datetime | None, ttl_minutes: int, now: datetime | None = None) -> bool:
    """`_refresh_is_due`, recording the attempt."""
    now = now or datetime.now(UTC)
    if not _refresh_is_due(key, newest, ttl_minutes, now):
        return False
    _attempts[key] = now
    return True


def _within_retention(items: list[dict], now: datetime, retention_days: int) -> list[dict]:
    """Items newer than the retention window: an older one would be stored, pruned and stored again as "new"."""
    cutoff = now - timedelta(days=retention_days)
    return [i for i in items if i["published_at"] >= cutoff]


def _is_stale(newest: datetime | None, ttl_minutes: int, now: datetime | None = None) -> bool:
    if newest is None:
        return True
    if newest.tzinfo is None:
        newest = newest.replace(tzinfo=UTC)
    return (now or datetime.now(UTC)) - newest > timedelta(minutes=ttl_minutes)


# --- persistence ---------------------------------------------------------

async def _upsert_item(session: AsyncSession, row: dict) -> int:
    """The id of the stored item for `row["url"]`, inserting it if needed. The row stays locked until the
    commit, so a concurrent prune cannot delete it before the symbols are linked (#896)."""
    while True:
        result = await session.execute(
            insert(NewsItemORM)
            .values(**row)
            .on_conflict_do_nothing(index_elements=["url"])
            .returning(NewsItemORM.id)
        )
        item_id = result.scalar_one_or_none()
        if item_id is None:  # already stored — lock it (FOR KEY SHARE) to (re)link symbols
            item_id = await session.scalar(
                select(NewsItemORM.id)
                .where(NewsItemORM.url == row["url"])
                .with_for_update(read=True, key_share=True)
            )
        if item_id is not None:  # None: pruned between the two statements, so insert it again
            return item_id


async def _already_linked(session: AsyncSession, urls: list[str]) -> dict[str, set[str]]:
    """url -> linked symbols, for the urls that are stored."""
    rows = await session.execute(
        select(NewsItemORM.url, NewsItemSymbolORM.symbol)
        .outerjoin(NewsItemSymbolORM)
        .where(NewsItemORM.url.in_(urls))
    )
    linked: dict[str, set[str]] = {}
    for url, symbol in rows.all():
        linked.setdefault(url, set()).update([symbol] if symbol else [])
    return linked


def _is_bad_row(exc: DBAPIError) -> bool:
    """True when Postgres refused the values themselves (SQLSTATE class 22 data, 23 integrity), not the connection."""
    return str(getattr(exc.orig, "sqlstate", "") or "").startswith(("22", "23"))


async def _store(session: AsyncSession, items: list[dict], symbols: list[str]) -> None:
    """Upsert items (dedup on url) and attach `symbols` to each. Broad items
    pass their own matched symbols; per-symbol fetches pass [that symbol].
    Items already stored with their symbols are not written again (most of a
    refresh, and each cost several round trips, #942). Each other item is its
    own transaction, so only one row is ever locked and a
    concurrent prune cannot deadlock with it. All of them run on one held
    connection: under NullPool a commit would otherwise close it, and every
    item would connect again. An item whose values the database refuses is left
    out, and the others are still stored (#703)."""
    await session.commit()  # give back the caller's connection while we hold our own
    async with session.bind.connect() as connection, AsyncSession(bind=connection) as writer:
        linked = await _already_linked(writer, [item["url"] for item in items])
        await writer.commit()
        for item in items:
            row = {k: v for k, v in item.items() if not k.startswith("_")}
            tags = item.get("_symbols", symbols)
            if item["url"] in linked and set(tags) <= linked[item["url"]]:
                continue
            try:
                item_id = await _upsert_item(writer, row)
                for sym in tags:
                    await writer.execute(
                        insert(NewsItemSymbolORM)
                        .values(news_item_id=item_id, symbol=sym)
                        .on_conflict_do_nothing(index_elements=["news_item_id", "symbol"])
                    )
                await writer.commit()
            except DBAPIError as exc:
                if not _is_bad_row(exc):
                    raise
                await writer.rollback()
                logger.warning("news item not stored (%s): SQLSTATE %s", item.get("source"), exc.orig.sqlstate)


async def _prune(session: AsyncSession) -> None:
    now = datetime.now(UTC)
    news_cutoff = now - timedelta(days=_settings.news_retention_days)
    regulator_cutoff = now - timedelta(days=_settings.regulator_retention_days)
    regulator = NewsItemORM.source.in_(regulators.REGULATOR_SOURCES)
    await session.execute(delete(NewsItemORM).where(~regulator, NewsItemORM.published_at < news_cutoff))
    await session.execute(delete(NewsItemORM).where(regulator, NewsItemORM.published_at < regulator_cutoff))
    await session.commit()


# When old rows were last deleted, in this process.
_last_prune: datetime | None = None


async def _prune_if_due(session: AsyncSession, now: datetime) -> None:
    global _last_prune
    if _last_prune is not None and now - _last_prune < PRUNE_INTERVAL:
        return
    await _prune(session)
    _last_prune = now  # only after it worked: a failed prune is tried again


# --- refresh -----------------------------------------------------------------

async def _build_name_index(session: AsyncSession) -> list[tuple[str, object]]:
    rows = (await session.execute(select(CompanyMasterORM.symbol, CompanyMasterORM.name))).all()
    index: list[tuple[str, object]] = []
    for symbol, name in rows:
        matcher = ingest.matcher_name(name)
        if matcher:
            index.append((symbol, ingest.build_name_pattern(matcher)))
    return index


async def _with_decision_tones(session: AsyncSession, items: list[dict]) -> list[dict]:
    """Gemini Decision 2 tones for the headlines that are new (#565, ADR 0105). With no operator key, or on any failure, the items
    come back unchanged and keep their VADER tone."""
    api_key = _settings.news_decision_api_key
    if not api_key or not items:
        return items
    stored = await session.execute(select(NewsItemORM.url).where(NewsItemORM.url.in_([i["url"] for i in items])))
    fresh = news_decision.select_new_items(items, set(stored.scalars()))
    if not fresh or not await news_decision.operator_ai_allowed(_settings.cost_controls_url):
        return items
    tones = await news_decision.score_items(fresh, api_key, max_items=_settings.news_decision_max_per_refresh)
    return news_decision.apply_tones(items, tones) if tones else items


async def _refresh_broad(session: AsyncSession) -> None:
    await ensure_company_master_populated(session)
    items, notices = await asyncio.gather(ingest.fetch_broad_items(), regulators.fetch_regulator_items())
    fetched = bool(items or notices)
    now = datetime.now(UTC)
    # What is already past retention is dropped here: stored, it would be pruned and stored again as new (#943).
    items = _within_retention(items, now, _settings.news_retention_days)
    notices = _within_retention(notices, now, _settings.regulator_retention_days)
    if items:
        name_index = await _build_name_index(session)
        for item in items:
            text = f"{item['title']} {item.get('summary') or ''}"
            item["_symbols"] = ingest.tag_symbols(text, name_index)
        items = await _with_decision_tones(session, items)
        await _store(session, items, symbols=[])
    # Regulator notices (#365) are sector-wide, so they are not tagged to companies.
    if notices:
        await _store(session, notices, symbols=[])
    if fetched:
        await _prune_if_due(session, now)


async def _fetch_within_budget(names: dict[str, str]) -> dict[str, list[dict]]:
    """symbol -> Google News items, for the fetches that answered inside their deadline and the budget."""
    slots = asyncio.Semaphore(SYMBOL_FETCH_CONCURRENCY)

    async def fetch(name: str) -> list[dict] | None:
        async with slots:
            try:
                return await ingest.fetch_symbol_items(name)
            except TimeoutError:
                return None

    tasks = {symbol: asyncio.create_task(fetch(name)) for symbol, name in names.items()}
    if not tasks:
        return {}
    _, pending = await asyncio.wait(tasks.values(), timeout=SYMBOL_FETCH_BUDGET_SECONDS)
    for task in pending:
        task.cancel()
    done = {symbol: task.result() for symbol, task in tasks.items() if task not in pending}
    return {symbol: items for symbol, items in done.items() if items is not None}


async def _refresh_symbols(session: AsyncSession, symbols: list[str]) -> None:
    """Fetch and store news for `symbols` within the refresh budget. The caller has recorded them all in `_attempts`;
    one that was not processed (timed out, over budget, or an error on the way) is forgotten, so the next read tries it
    instead of waiting out the TTL."""
    deadline = asyncio.get_running_loop().time() + SYMBOL_REFRESH_BUDGET_SECONDS
    unprocessed = set(symbols)
    try:
        rows = await session.execute(
            select(CompanyMasterORM.symbol, CompanyMasterORM.name).where(CompanyMasterORM.symbol.in_(symbols))
        )
        found = dict(rows.all())
        names = {symbol: found[symbol] for symbol in symbols if found.get(symbol)}
        unprocessed = set(names)  # one with no company name has nothing to fetch, now or on the next read
        fetched = await _fetch_within_budget(names)
        for symbol in names:
            if symbol not in fetched or asyncio.get_running_loop().time() > deadline:
                continue
            items = _within_retention(fetched[symbol], datetime.now(UTC), _settings.news_retention_days)
            if items:
                items = await _with_decision_tones(session, items)
                await _store(session, items, symbols=[symbol])
            unprocessed.discard(symbol)
    finally:
        for symbol in unprocessed:
            _attempts.pop(f"sym:{symbol}", None)


# --- public read -----------------------------------------------------------

async def get_news(
    session: AsyncSession,
    symbols: list[str] | None = None,
    limit: int = 20,
    cursor: str | None = None,
    include_regulatory: bool = False,
    defer_refresh: bool = False,
) -> dict:
    """Newest-first news, optionally filtered to `symbols`. A first page refreshes
    stale data first (lazy TTL); a later page holds older news, so it does not.
    With `defer_refresh`, whatever already has stored items is answered from them and `refresh_due` asks the caller
    for a second, ordinary read that nobody waits on (#942). It is a second request, not a background task: Cloud Run
    gives this service CPU only while it is answering one. What has nothing stored is still fetched first.
    Returns {items: [...], next_cursor: str | None, refresh_due: bool}.
    Regulator notices (RBI, TRAI, SEBI; #365) are left out unless `include_regulatory`: they are retrieval
    material for the research report, not headlines for the news page."""
    limit = max(1, min(limit, 50))

    wanted = [s.strip().upper() for s in symbols if s.strip()][:_MAX_SYMBOLS_PER_READ] if symbols else None
    decoded = _decode_cursor(cursor)

    refresh_due = False
    if not decoded and symbols:
        ttl = _settings.news_symbol_cache_ttl_minutes
        stale = []
        newest_by_symbol = await _newest_by_symbol(session, wanted)
        for sym in wanted:
            newest = newest_by_symbol.get(sym)
            if defer_refresh and newest is not None:
                refresh_due = _refresh_is_due(f"sym:{sym}", newest, ttl) or refresh_due
            elif _should_refresh(f"sym:{sym}", newest, ttl):
                stale.append(sym)
        if stale:
            await _refresh_symbols(session, stale)
    elif not decoded:
        ttl = _settings.news_broad_cache_ttl_minutes
        newest = await _newest_broad(session)
        if defer_refresh and newest is not None:
            refresh_due = _refresh_is_due("broad", newest, ttl)
        elif _should_refresh("broad", newest, ttl):
            await _refresh_broad(session)

    stmt = select(NewsItemORM)
    if not include_regulatory:
        stmt = stmt.where(NewsItemORM.source.not_in(regulators.REGULATOR_SOURCES))
    if wanted:
        # A semi-join: a story tagged with two of them is one row, with no DISTINCT over every column.
        tagged = select(NewsItemSymbolORM.news_item_id).where(NewsItemSymbolORM.symbol.in_(wanted))
        stmt = stmt.where(NewsItemORM.id.in_(tagged))

    if decoded:
        cur_pub, cur_id = decoded
        stmt = stmt.where(
            tuple_(NewsItemORM.published_at, NewsItemORM.id) < tuple_(cur_pub, cur_id)
        )

    stmt = stmt.order_by(NewsItemORM.published_at.desc(), NewsItemORM.id.desc()).limit(limit + 1)
    rows = (await session.execute(stmt)).scalars().all()

    has_more = len(rows) > limit
    rows = rows[:limit]

    symbol_map = await _symbols_for(session, [r.id for r in rows])
    items = [
        {
            "url": r.url,
            "title": r.title,
            "summary": r.summary,
            "source": r.source,
            "published_at": r.published_at,
            "sentiment": r.sentiment,
            "sentiment_score": float(r.sentiment_score),
            "sentiment_source": r.sentiment_source,
            "symbols": symbol_map.get(r.id, []),
        }
        for r in rows
    ]
    next_cursor = (
        _encode_cursor(rows[-1].published_at, rows[-1].id) if has_more and rows else None
    )
    return {"items": items, "next_cursor": next_cursor, "refresh_due": refresh_due}


async def _symbols_for(session: AsyncSession, item_ids: list[int]) -> dict[int, list[str]]:
    if not item_ids:
        return {}
    rows = (
        await session.execute(
            select(NewsItemSymbolORM.news_item_id, NewsItemSymbolORM.symbol).where(
                NewsItemSymbolORM.news_item_id.in_(item_ids)
            )
        )
    ).all()
    out: dict[int, list[str]] = {}
    for item_id, symbol in rows:
        out.setdefault(item_id, []).append(symbol)
    return out


async def refresh_all(session: AsyncSession) -> dict:
    """Force a full refresh — broad feeds + every tracked symbol. For an
    optional warm-up cron; reads don't need it."""
    await _refresh_broad(session)
    for sym in TRACKED_SYMBOLS:  # one at a time: a warm-up is not inside a read, so no symbol should miss the budget
        await _refresh_symbols(session, [sym])
    total = await session.scalar(select(func.count()).select_from(NewsItemORM))
    return {"refreshed": True, "news_items": int(total or 0)}
