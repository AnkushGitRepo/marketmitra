"""A refresh runs inside a read, and the app gives that read 15 s (#942). Offline: no network, no database."""

import asyncio
import threading
import time

import httpx
import pytest

from app.ingestion import news, regulators
from app.services import news_service as svc


@pytest.fixture(autouse=True)
def _forget_attempts():
    svc._attempts.clear()
    yield
    svc._attempts.clear()


def _entry(url: str) -> dict:
    return {"title": "Title", "link": url, "summary": "s"}


@pytest.mark.asyncio
async def test_the_market_feeds_are_downloaded_at_the_same_time(monkeypatch):
    everyone_started = threading.Barrier(len(news.BROAD_FEEDS), timeout=1)

    def parse(url):
        everyone_started.wait()  # raises, and the feed is dropped, unless all of them are in flight together
        return [_entry(url)]

    monkeypatch.setattr(news, "_parse", parse)
    items = await news.fetch_broad_items()
    assert [i["source"] for i in items] == [label for label, _ in news.BROAD_FEEDS]


@pytest.mark.asyncio
async def test_a_feed_that_hangs_is_left_out_at_the_deadline(monkeypatch):
    release = threading.Event()
    slow = news.BROAD_FEEDS[0][1]

    def parse(url):
        if url == slow:
            release.wait(2)
        return [_entry(url)]

    monkeypatch.setattr(news, "_parse", parse)
    monkeypatch.setattr(news, "FEED_DEADLINE_SECONDS", 0.2)
    started = time.monotonic()
    try:
        items = await news.fetch_broad_items()
    finally:
        release.set()
    assert time.monotonic() - started < 1
    assert len(items) == len(news.BROAD_FEEDS) - 1


def test_a_body_that_trickles_in_is_abandoned_at_the_deadline(monkeypatch):
    """The httpx timeout is per read, so a slow drip would never trip it and would keep a worker thread busy."""

    def drip():
        for _ in range(20):
            time.sleep(0.02)
            yield b"x"

    monkeypatch.setattr(news, "FEED_DEADLINE_SECONDS", 0.05)
    transport = httpx.MockTransport(lambda _r: httpx.Response(200, content=drip()))
    with httpx.Client(transport=transport) as client, pytest.raises(TimeoutError):
        news.fetch_feed_bytes("https://example.com/feed", client=client)


@pytest.mark.asyncio
async def test_the_regulator_feeds_are_downloaded_at_the_same_time_and_a_hung_one_is_left_out(monkeypatch):
    started: list[str] = []
    everyone_started = asyncio.Event()
    hung = regulators.REGULATOR_FEEDS[0][1]

    async def get_entries(url):
        started.append(url)
        if len(started) == len(regulators.REGULATOR_FEEDS):
            everyone_started.set()
        await everyone_started.wait()
        if url == hung:
            await asyncio.sleep(5)
        return [_entry(url)]

    monkeypatch.setattr(regulators, "_get_entries", get_entries)
    monkeypatch.setattr(news, "FEED_DEADLINE_SECONDS", 0.2)
    items = await asyncio.wait_for(regulators.fetch_regulator_items(), 2)
    assert [i["source"] for i in items] == [label for label, _ in regulators.REGULATOR_FEEDS[1:]]


@pytest.mark.asyncio
async def test_market_and_regulator_feeds_do_not_wait_for_each_other(monkeypatch):
    broad_started, regulators_started = asyncio.Event(), asyncio.Event()

    async def broad():
        broad_started.set()
        await asyncio.wait_for(regulators_started.wait(), 1)
        return []

    async def notices():
        regulators_started.set()
        await asyncio.wait_for(broad_started.wait(), 1)
        return []

    async def ready(_session):
        return None

    monkeypatch.setattr(svc, "ensure_company_master_populated", ready)
    monkeypatch.setattr(news, "fetch_broad_items", broad)
    monkeypatch.setattr(regulators, "fetch_regulator_items", notices)
    await svc._refresh_broad(None)
