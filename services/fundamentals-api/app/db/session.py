import logging
from collections.abc import AsyncIterator
from typing import Any

import asyncpg
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import get_settings

logger = logging.getLogger("fundamentals.db")
_settings = get_settings()

# A connect to Neon normally takes about a second. One that stalls used to hold its request for asyncpg's
# default 60 s and then fail it (#896), so give up sooner and try once more.
CONNECT_TIMEOUT_SECONDS = 10
_CONNECT_ATTEMPTS = 2


async def connect_with_retry(*args: Any, **kwargs: Any) -> asyncpg.Connection:
    """`asyncpg.connect` with a short timeout, tried again only when it timed out."""
    for _ in range(_CONNECT_ATTEMPTS - 1):
        try:
            return await asyncpg.connect(*args, **kwargs, timeout=CONNECT_TIMEOUT_SECONDS)
        except TimeoutError:
            logger.warning("database connect timed out after %s s, trying again", CONNECT_TIMEOUT_SECONDS)
    return await asyncpg.connect(*args, **kwargs, timeout=CONNECT_TIMEOUT_SECONDS)

# NullPool + statement_cache_size=0: each serverless invocation gets its own
# short-lived connection instead of holding a local pool open, and asyncpg's
# prepared-statement cache is disabled — both required for correctness behind
# Neon's PgBouncer-based pooled connection string (transaction-mode pooling
# doesn't support session-level prepared statements). Harmless against a
# plain local Postgres too.
engine = create_async_engine(
    _settings.database_url,
    echo=False,
    pool_pre_ping=True,
    poolclass=NullPool,
    connect_args={"statement_cache_size": 0, "async_creator_fn": connect_with_retry},
)
async_session_factory = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with async_session_factory() as session:
        yield session
