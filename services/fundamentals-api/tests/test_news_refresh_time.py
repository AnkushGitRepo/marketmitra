"""A refresh runs inside a read, and the app gives that read 15 s (#942). Offline: no network, no database."""

import asyncio
import threading
import time
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.ingestion import news, regulators
from app.services import news_service as svc


@pytest.fixture(autouse=True)
def _forget_attempts():
    svc._attempts.clear()
    svc._last_prune = None
    yield
    svc._attempts.clear()
    svc._last_prune = None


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


async def test_broad_and_regulator_items_past_their_retention_are_not_scored_or_stored(monkeypatch):
    """Storing one would only have the prune delete it, and the next refresh store and score it as new (#943)."""

    def aged(url: str, days: int) -> dict:
        return {"url": url, "title": url, "summary": None, "published_at": datetime.now(UTC) - timedelta(days=days)}

    async def broad():
        return [aged("new", 1), aged("old", 45)]

    async def notices():
        return [aged("notice-100d", 100), aged("notice-200d", 200)]

    stored: list[str] = []
    scored: list[str] = []
    pruned: list[bool] = []

    async def store(_session, items, symbols):
        stored.extend(i["url"] for i in items)

    async def tones(_session, items):
        scored.extend(i["url"] for i in items)
        return items

    async def nothing(_session):
        return []

    async def prune(_session):
        pruned.append(True)

    monkeypatch.setattr(svc, "ensure_company_master_populated", nothing)
    monkeypatch.setattr(svc, "_build_name_index", nothing)
    monkeypatch.setattr(svc, "_with_decision_tones", tones)
    monkeypatch.setattr(svc, "_store", store)
    monkeypatch.setattr(svc, "_prune", prune)
    monkeypatch.setattr(news, "fetch_broad_items", broad)
    monkeypatch.setattr(regulators, "fetch_regulator_items", notices)
    await svc._refresh_broad(None)

    assert scored == ["new"]
    assert stored == ["new", "notice-100d"]
    assert pruned == [True]


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows

    def scalars(self):
        return self


class _ReadSession:
    """Just enough of a session for a read that finds nothing stored."""

    def __init__(self, names: dict[str, str] | None = None):
        self.names = names or {}

    async def scalar(self, _stmt):
        return None

    async def execute(self, stmt):
        return _Rows(list(self.names.items()) if "company_master" in str(stmt) else [])


@pytest.mark.asyncio
async def test_asking_for_an_older_page_does_not_refresh(monkeypatch):
    async def refresh(*_args):
        raise AssertionError("a later page is older news: nothing new belongs on it")

    monkeypatch.setattr(svc, "_refresh_broad", refresh)
    monkeypatch.setattr(svc, "_refresh_symbols", refresh)
    cursor = svc._encode_cursor(svc.datetime.now(svc.UTC), 1)
    await svc.get_news(_ReadSession(), cursor=cursor)
    await svc.get_news(_ReadSession(), symbols=["TCS"], cursor=cursor)
    assert svc._attempts == {}


def _symbol_fakes(monkeypatch, fetch) -> list[str]:
    stored: list[str] = []

    async def store(_session, _items, symbols):
        stored.extend(symbols)

    async def tones(_session, items):
        return items

    monkeypatch.setattr(news, "fetch_symbol_items", fetch)
    monkeypatch.setattr(svc, "_store", store)
    monkeypatch.setattr(svc, "_with_decision_tones", tones)
    return stored


def _item() -> dict:
    return {"url": "https://example.com/a", "published_at": svc.datetime.now(svc.UTC)}


@pytest.mark.asyncio
async def test_symbols_are_fetched_a_few_at_a_time_and_stored_in_the_order_asked(monkeypatch):
    running, peak = 0, 0

    async def fetch(_name):
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        await asyncio.sleep(0.02)
        running -= 1
        return [_item()]

    stored = _symbol_fakes(monkeypatch, fetch)
    symbols = [f"S{n}" for n in range(10)]
    await svc._refresh_symbols(_ReadSession({s: f"{s} Limited" for s in symbols}), symbols)
    assert peak == svc.SYMBOL_FETCH_CONCURRENCY
    assert stored == symbols


@pytest.mark.asyncio
async def test_a_symbol_that_misses_the_budget_is_left_for_the_next_read(monkeypatch):
    async def fetch(name):
        if name == "SLOW Limited":
            await asyncio.sleep(5)
        return [_item()]

    stored = _symbol_fakes(monkeypatch, fetch)
    monkeypatch.setattr(svc, "SYMBOL_FETCH_BUDGET_SECONDS", 0.1)
    svc._attempts.update({"sym:SLOW": svc.datetime.now(svc.UTC), "sym:FAST": svc.datetime.now(svc.UTC)})
    session = _ReadSession({"SLOW": "SLOW Limited", "FAST": "FAST Limited"})
    await asyncio.wait_for(svc._refresh_symbols(session, ["SLOW", "FAST"]), 2)
    assert stored == ["FAST"]
    assert set(svc._attempts) == {"sym:FAST"}


@pytest.mark.asyncio
async def test_storing_stops_when_the_refresh_budget_is_spent(monkeypatch):
    async def fetch(_name):
        return [_item()]

    _symbol_fakes(monkeypatch, fetch)
    stored: list[str] = []

    async def slow_store(_session, _items, symbols):
        stored.extend(symbols)
        await asyncio.sleep(0.1)

    monkeypatch.setattr(svc, "_store", slow_store)
    monkeypatch.setattr(svc, "SYMBOL_REFRESH_BUDGET_SECONDS", 0.05)
    svc._attempts.update({"sym:A": svc.datetime.now(svc.UTC), "sym:B": svc.datetime.now(svc.UTC)})
    await svc._refresh_symbols(_ReadSession({"A": "A Limited", "B": "B Limited"}), ["A", "B"])
    assert stored == ["A"]
    assert set(svc._attempts) == {"sym:A"}


def _attempted(*symbols: str) -> None:
    svc._attempts.update({f"sym:{s}": svc.datetime.now(svc.UTC) for s in symbols})


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["hangs past the deadline", "httpx read timeout"])
async def test_a_company_feed_that_times_out_is_left_for_the_next_read(monkeypatch, failure):
    release = threading.Event()

    def parse(_url):
        if failure == "httpx read timeout":
            raise httpx.ReadTimeout("slow")
        release.wait(2)
        return []

    monkeypatch.setattr(news, "_parse", parse)
    monkeypatch.setattr(news, "FEED_DEADLINE_SECONDS", 0.1)
    _attempted("SLOW")
    try:
        await svc._refresh_symbols(_ReadSession({"SLOW": "Slow Limited"}), ["SLOW"])
    finally:
        release.set()
    assert svc._attempts == {}


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [200, 429])
async def test_a_company_feed_that_answers_with_nothing_is_still_remembered(monkeypatch, status):
    """Asking again on every read would not help, and after a 429 would make it worse."""

    def parse(url):
        httpx.Response(status, request=httpx.Request("GET", url)).raise_for_status()
        return []

    monkeypatch.setattr(news, "_parse", parse)
    _attempted("QUIET")
    await svc._refresh_symbols(_ReadSession({"QUIET": "Quiet Limited"}), ["QUIET"])
    assert set(svc._attempts) == {"sym:QUIET"}


@pytest.mark.asyncio
@pytest.mark.parametrize("step", ["_with_decision_tones", "_store"])
async def test_an_error_leaves_every_unprocessed_symbol_for_the_next_read(monkeypatch, step):
    async def fetch(_name):
        return [_item()]

    _symbol_fakes(monkeypatch, fetch)
    calls = 0

    async def fails_the_second_time(_session, items, symbols=None):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("boom")
        return items

    monkeypatch.setattr(svc, step, fails_the_second_time)
    _attempted("A", "B", "C", "UNKNOWN")
    session = _ReadSession({s: f"{s} Limited" for s in "ABC"})
    with pytest.raises(RuntimeError):
        await svc._refresh_symbols(session, ["A", "B", "C", "UNKNOWN"])
    assert set(svc._attempts) == {"sym:A", "sym:UNKNOWN"}  # done, and not a listed company: no point asking again


@pytest.mark.asyncio
async def test_a_failed_name_lookup_leaves_the_symbols_for_the_next_read():
    class _Broken:
        async def execute(self, _stmt):
            raise RuntimeError("connection lost")

    _attempted("A")
    with pytest.raises(RuntimeError):
        await svc._refresh_symbols(_Broken(), ["A"])
    assert svc._attempts == {}


class _StoredSession(_ReadSession):
    """A session where every symbol in `newest` (None: the market feed) has a stored item that old."""

    def __init__(self, newest: dict[str | None, timedelta]):
        super().__init__()
        self.newest = newest
        self.freshness_queries = 0

    async def scalar(self, stmt):
        asked = list(stmt.compile().params.values())
        key = next((s for s in self.newest if s in asked), None)
        age = self.newest.get(key)
        return None if age is None else datetime.now(UTC) - age

    async def execute(self, stmt):
        if "max(news_items.published_at)" not in str(stmt):
            return await super().execute(stmt)
        self.freshness_queries += 1
        asked = [s for value in stmt.compile().params.values() if isinstance(value, list) for s in value]
        return _Rows([(s, datetime.now(UTC) - self.newest[s]) for s in asked if s in self.newest])


def _refresh_recorder(monkeypatch) -> list[object]:
    refreshed: list[object] = []

    async def broad(_session):
        refreshed.append("broad")

    async def symbols(_session, wanted):
        refreshed.extend(wanted)

    monkeypatch.setattr(svc, "_refresh_broad", broad)
    monkeypatch.setattr(svc, "_refresh_symbols", symbols)
    return refreshed


@pytest.mark.parametrize("symbols", [None, ["TCS"]])
async def test_a_deferred_read_serves_stored_items_and_leaves_the_refresh_to_the_next_call(monkeypatch, symbols):
    refreshed = _refresh_recorder(monkeypatch)
    session = _StoredSession({symbols[0] if symbols else None: timedelta(hours=5)})

    page = await svc.get_news(session, symbols=symbols, defer_refresh=True)
    assert page["refresh_due"] is True
    assert refreshed == [] and svc._attempts == {}

    follow_up = await svc.get_news(session, symbols=symbols)
    assert follow_up["refresh_due"] is False
    assert refreshed == (symbols or ["broad"])

    again = await svc.get_news(session, symbols=symbols, defer_refresh=True)
    assert again["refresh_due"] is False  # tried within the TTL: asking again would do nothing


async def test_a_deferred_read_of_fresh_items_asks_for_no_refresh(monkeypatch):
    refreshed = _refresh_recorder(monkeypatch)
    page = await svc.get_news(_StoredSession({None: timedelta(minutes=1)}), defer_refresh=True)
    assert page["refresh_due"] is False
    assert refreshed == []


async def test_a_deferred_read_still_fetches_what_has_nothing_stored(monkeypatch):
    """An empty answer would read as "no news" when it only means "not fetched yet"."""
    refreshed = _refresh_recorder(monkeypatch)
    page = await svc.get_news(_StoredSession({}), defer_refresh=True)
    assert refreshed == ["broad"]
    assert page["refresh_due"] is False

    refreshed.clear()
    session = _StoredSession({"TCS": timedelta(hours=5)})
    page = await svc.get_news(session, symbols=["TCS", "NEWCO"], defer_refresh=True)
    assert refreshed == ["NEWCO"]
    assert page["refresh_due"] is True


async def test_many_symbols_are_checked_for_freshness_in_one_query(monkeypatch):
    refreshed = _refresh_recorder(monkeypatch)
    session = _StoredSession({"TCS": timedelta(minutes=1), "INFY": timedelta(hours=5)})

    await svc.get_news(session, symbols=["TCS", "INFY", "NEWCO"])

    assert session.freshness_queries == 1
    assert refreshed == ["INFY", "NEWCO"]


async def test_old_rows_are_pruned_at_most_once_an_hour(monkeypatch):
    pruned: list[bool] = []

    async def prune(_session):
        pruned.append(True)

    monkeypatch.setattr(svc, "_prune", prune)
    start = datetime.now(UTC)

    await svc._prune_if_due(None, start)
    await svc._prune_if_due(None, start + timedelta(minutes=59))
    assert len(pruned) == 1

    await svc._prune_if_due(None, start + timedelta(minutes=60))
    assert len(pruned) == 2


async def test_a_prune_that_failed_is_tried_again_on_the_next_refresh(monkeypatch):
    calls: list[bool] = []

    async def prune(_session):
        calls.append(True)
        raise RuntimeError("database gone")

    monkeypatch.setattr(svc, "_prune", prune)
    for _ in range(2):
        with pytest.raises(RuntimeError):
            await svc._prune_if_due(None, datetime.now(UTC))
    assert len(calls) == 2
