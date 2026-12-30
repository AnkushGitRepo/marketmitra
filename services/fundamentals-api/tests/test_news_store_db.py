"""Real-SQL test of storing news while another request prunes the same table (#896).

Runs only against a throwaway Postgres: set NEWS_TEST_DATABASE_URL to an asyncpg URL whose schema is migrated to head. NEVER
point it at a shared database: the test deletes every news item whose URL starts with https://zz.race/.
"""

import os
from datetime import UTC, datetime

import pytest
from sqlalchemy import event, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.db.models import NewsItemORM, NewsItemSymbolORM
from app.services import news_service as svc

URL = os.environ.get("NEWS_TEST_DATABASE_URL")
pytestmark = [
    pytest.mark.skipif(not URL, reason="NEWS_TEST_DATABASE_URL not set"),
    pytest.mark.asyncio(loop_scope="module"),
]
ITEM_URL = "https://zz.race/item"
ITEM = {
    "url": ITEM_URL,
    "title": "Title",
    "summary": None,
    "source": "Mint",
    "published_at": datetime.now(UTC),
    "sentiment": "neutral",
    "sentiment_score": 0.0,
}


@pytest.fixture(scope="module")
async def sessions():
    engine = create_async_engine(URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    async with factory() as s:
        await s.execute(text("DELETE FROM news_items WHERE url LIKE 'https://zz.race/%'"))
        await s.commit()
    await engine.dispose()


async def _delete_item(factory) -> None:
    """What a concurrent prune does, giving up quickly if the row is locked."""
    async with factory() as other:
        try:
            await other.execute(text("SET LOCAL lock_timeout = '500ms'"))
            await other.execute(text("DELETE FROM news_items WHERE url = :url"), {"url": ITEM_URL})
            await other.commit()
        except DBAPIError:
            await other.rollback()


async def _store_with_delete_before(factory, monkeypatch, table: str, verb: str) -> list[str]:
    """Store an already-saved item, deleting it just before the first `verb` on `table`. Returns the linked symbols."""
    async with factory() as s:
        await svc._store(s, [dict(ITEM)], symbols=[])
        done: list[bool] = []

        def wrap(real):
            async def run(self, stmt, *args, **kwargs):
                sql = str(stmt)
                if not done and sql.startswith(verb) and table in sql:
                    done.append(True)
                    await _delete_item(factory)
                return await real(self, stmt, *args, **kwargs)

            return run

        # On the class: _store writes through a session of its own.
        monkeypatch.setattr(AsyncSession, "execute", wrap(AsyncSession.execute))
        monkeypatch.setattr(AsyncSession, "scalar", wrap(AsyncSession.scalar))
        await svc._store(s, [dict(ITEM)], symbols=["PNB"])
        assert done

    async with factory() as s:
        rows = await s.execute(
            select(NewsItemSymbolORM.symbol).join(NewsItemORM).where(NewsItemORM.url == ITEM_URL)
        )
        return list(rows.scalars())


async def test_a_prune_cannot_remove_an_item_between_finding_it_and_linking_it(sessions, monkeypatch):
    linked = await _store_with_delete_before(sessions, monkeypatch, "news_item_symbols", "INSERT")
    assert linked == ["PNB"]


async def test_an_item_pruned_before_it_is_looked_up_is_stored_again(sessions, monkeypatch):
    linked = await _store_with_delete_before(sessions, monkeypatch, "news_items", "SELECT")
    assert linked == ["PNB"]


async def test_storing_many_items_opens_one_connection():
    """Production uses NullPool, where every commit hands the connection back and the next item would reconnect."""
    engine = create_async_engine(URL, poolclass=NullPool)
    connects: list[bool] = []
    event.listen(engine.sync_engine, "connect", lambda *_: connects.append(True))
    items = [{**ITEM, "url": f"https://zz.race/many-{n}"} for n in range(5)]
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as s:
            await s.execute(text("SELECT 1"))  # the caller has already read, as get_news has
            connects.clear()
            await svc._store(s, items, symbols=["PNB"])
            assert len(connects) == 1
    finally:
        async with async_sessionmaker(engine)() as s:
            await s.execute(text("DELETE FROM news_items WHERE url LIKE 'https://zz.race/%'"))
            await s.commit()
        await engine.dispose()
