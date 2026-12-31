"""Real-SQL tests of the news read and of storing a refresh (#703).

Runs only against a throwaway Postgres: set NEWS_TEST_DATABASE_URL to an asyncpg URL whose schema is migrated to head. NEVER
point it at a shared database: the test deletes every news item whose URL starts with https://zz.read/.
"""

import os
from datetime import UTC, datetime

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.models import NewsItemORM
from app.services import news_service as svc

URL = os.environ.get("NEWS_TEST_DATABASE_URL")
pytestmark = [
    pytest.mark.skipif(not URL, reason="NEWS_TEST_DATABASE_URL not set"),
    pytest.mark.asyncio(loop_scope="module"),
]
NOW = datetime.now(UTC)
PREFIX = "https://zz.read/"


def _item(path: str, **over) -> dict:
    return {
        "url": f"{PREFIX}{path}",
        "title": f"Title {path}",
        "summary": None,
        "source": "Mint",
        "published_at": NOW,
        "sentiment": "neutral",
        "sentiment_score": 0.0,
        **over,
    }


@pytest_asyncio.fixture(loop_scope="module")
async def session(monkeypatch):
    monkeypatch.setattr(svc, "_is_stale", lambda *_a, **_k: False)  # no network refresh
    engine = create_async_engine(URL)
    clean = text("DELETE FROM news_items WHERE url LIKE 'https://zz.read/%'")
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        await s.execute(clean)
        await s.commit()
        yield s
        await s.rollback()
        await s.execute(clean)
        await s.commit()
    await engine.dispose()


async def _stored(session) -> list[str]:
    rows = await session.execute(
        select(NewsItemORM.url).where(NewsItemORM.url.like(f"{PREFIX}%")).order_by(NewsItemORM.url)
    )
    return [url.removeprefix(PREFIX) for url in rows.scalars()]


async def test_the_same_link_twice_in_one_refresh_is_stored_once_with_both_symbols(session):
    await svc._store(
        session, [_item("dup", _symbols=["ZZONE"]), _item("dup", _symbols=["ZZTWO"])], symbols=[]
    )

    assert await _stored(session) == ["dup"]
    page = await svc.get_news(session, symbols=["ZZONE", "ZZTWO"])
    assert [sorted(i["symbols"]) for i in page["items"]] == [["ZZONE", "ZZTWO"]]


async def test_a_story_tagged_with_two_asked_symbols_is_listed_once(session):
    await svc._store(session, [_item("both")], symbols=["ZZONE", "ZZTWO"])
    await svc._store(session, [_item("one", published_at=NOW.replace(year=NOW.year - 1))], symbols=["ZZTWO"])

    page = await svc.get_news(session, symbols=["ZZONE", "ZZTWO"], limit=2)

    assert [i["url"].removeprefix(PREFIX) for i in page["items"]] == ["both", "one"]
    assert page["next_cursor"] is None


async def test_stories_published_at_the_same_moment_are_each_paged_once(session):
    await svc._store(session, [_item(f"tie-{n}") for n in range(5)], symbols=["ZZTIE"])

    seen: list[str] = []
    cursor = None
    for _ in range(5):
        page = await svc.get_news(session, symbols=["ZZTIE"], limit=2, cursor=cursor)
        seen.extend(i["url"].removeprefix(PREFIX) for i in page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            break

    assert seen == [f"tie-{n}" for n in (4, 3, 2, 1, 0)]


async def test_a_row_the_database_refuses_does_not_lose_the_rest_of_the_refresh(session, caplog):
    # Postgres text cannot hold a NUL character.
    items = [_item("good-1"), _item("bad", title="bad\x00title"), _item("good-2")]

    await svc._store(session, items, symbols=["ZZONE"])

    assert await _stored(session) == ["good-1", "good-2"]
    assert "news item not stored" in caplog.text
