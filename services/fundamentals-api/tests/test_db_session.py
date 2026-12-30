"""The database connection gives up early on a stalled connect and tries once more (#896). No database is needed."""

import asyncpg
import pytest

from app.db import session as db_session


def _fake_connect(monkeypatch, failures: int) -> list[dict]:
    calls: list[dict] = []

    async def connect(*args, **kwargs):
        calls.append(kwargs)
        if len(calls) <= failures:
            raise TimeoutError
        return "connection"

    monkeypatch.setattr(asyncpg, "connect", connect)
    return calls


async def test_a_stalled_connect_is_tried_again_with_a_short_timeout(monkeypatch):
    calls = _fake_connect(monkeypatch, failures=1)

    assert await db_session.connect_with_retry(host="db") == "connection"
    assert len(calls) == 2
    assert all(c["timeout"] == db_session.CONNECT_TIMEOUT_SECONDS for c in calls)


async def test_a_second_stall_is_raised(monkeypatch):
    calls = _fake_connect(monkeypatch, failures=2)

    with pytest.raises(TimeoutError):
        await db_session.connect_with_retry(host="db")
    assert len(calls) == 2


async def test_the_engine_connects_through_the_retry(monkeypatch):
    calls = _fake_connect(monkeypatch, failures=2)

    with pytest.raises(TimeoutError):
        async with db_session.engine.connect():
            pass
    assert len(calls) == 2
    assert calls[0]["statement_cache_size"] == 0
