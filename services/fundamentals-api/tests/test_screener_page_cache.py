"""Unit tests for the Screener short-TTL single-flight page cache and capped fetch (#708)."""

from __future__ import annotations

import asyncio

import httpx
import pytest
from scrapling.parser import Selector

from app.ingestion.tier3_screener_scrapling import scraper


@pytest.fixture(autouse=True)
def _clean_cache():
    scraper.clear_page_cache()
    yield
    scraper.clear_page_cache()


@pytest.mark.asyncio
async def test_concurrent_fetches_for_same_symbol_share_one_request(monkeypatch):
    calls = 0

    async def fake_fetch(symbol: str, url_template: str = scraper._BASE_URL):
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.02)
        return Selector(f"<html><body>{symbol}</body></html>")

    monkeypatch.setattr(scraper, "_fetch_with_retry", fake_fetch)

    pages = await asyncio.gather(*(scraper._fetch_company_page("TCS") for _ in range(7)))
    assert calls == 1
    assert all(p is not None for p in pages)

    # Subsequent call within TTL also hits cache.
    again = await scraper._fetch_company_page("tcs")
    assert again is not None
    assert calls == 1


@pytest.mark.asyncio
async def test_failed_fetch_is_not_cached(monkeypatch):
    calls = 0

    async def flaky_fetch(_symbol: str, _url_template: str = scraper._BASE_URL):
        nonlocal calls
        calls += 1
        return None if calls == 1 else Selector("<html><body>ok</body></html>")

    monkeypatch.setattr(scraper, "_fetch_with_retry", flaky_fetch)
    assert await scraper._fetch_company_page("INFY") is None
    assert await scraper._fetch_company_page("INFY") is not None
    assert calls == 2


@pytest.mark.asyncio
async def test_fetch_with_retry_refuses_redirects_and_oversize(monkeypatch):
    real_client = httpx.AsyncClient
    monkeypatch.setattr(scraper, "_RETRY_BACKOFF_SECONDS", 0.0)

    def redirect_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "https://evil.example/"})

    monkeypatch.setattr(scraper.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(redirect_handler), **kw))
    assert await scraper._fetch_with_retry("RELIANCE") is None

    def huge_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * (scraper.MAX_PAGE_BYTES + 1))

    monkeypatch.setattr(scraper.httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(huge_handler), **kw))
    assert await scraper._fetch_with_retry("RELIANCE") is None
