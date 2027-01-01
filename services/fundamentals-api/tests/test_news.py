"""Offline tests for news ingestion + the /news route. feedparser is fed
fixture strings (it parses a string the same as a URL); no network, no DB.
"""

from datetime import UTC, datetime, timedelta

import feedparser
import pytest
from fastapi.testclient import TestClient

from app.api import deps
from app.ingestion import news
from app.main import app
from app.services import news_service

BROAD_RSS = """<?xml version="1.0"?>
<rss version="2.0"><channel><title>ET Markets</title>
  <item>
    <title>Reliance Industries surges 4% on strong Q2 results</title>
    <link>https://example.com/reliance-q2</link>
    <description>&lt;p&gt;The stock rallied after profit beat estimates.&lt;/p&gt;</description>
    <pubDate>Mon, 01 Sep 2025 08:30:00 GMT</pubDate>
  </item>
  <item>
    <title>Market falls sharply as global cues weaken</title>
    <link>https://example.com/market-fall</link>
    <description>Sensex and Nifty end deep in the red.</description>
    <pubDate>Mon, 01 Sep 2025 10:00:00 GMT</pubDate>
  </item>
  <item>
    <title>No link here</title>
    <description>should be dropped</description>
  </item>
</channel></rss>
"""

GOOGLE_RSS = """<?xml version="1.0"?>
<rss version="2.0"><channel><title>"Tata Consultancy Services" NSE - Google News</title>
  <item>
    <title>TCS wins large deal in Europe</title>
    <link>https://news.google.com/rss/articles/abc123</link>
    <description>TCS expands European footprint.</description>
    <pubDate>Tue, 02 Sep 2025 09:00:00 GMT</pubDate>
    <source url="https://www.livemint.com">Mint</source>
  </item>
</channel></rss>
"""


def parse_fixture(text: str):
    return list(feedparser.parse(text).entries)


# --- pure helpers ---------------------------------------------------------

class TestSentiment:
    def test_labels(self):
        assert news.score_sentiment("surges on strong profit beat, record high")[0] == "positive"
        assert news.score_sentiment("crashes, plunges on fraud probe and losses")[0] == "negative"
        assert news.score_sentiment("company files quarterly report with the exchange")[0] == "neutral"

    def test_score_is_rounded(self):
        _, score = news.score_sentiment("great results, shares jump")
        assert score == round(score, 4)


class TestNameMatching:
    def test_matcher_name_rejects_short_or_single_word(self):
        assert news.matcher_name("ITC Limited") is None          # 3 chars after strip
        assert news.matcher_name("MRF Ltd") is None
        assert news.matcher_name("Infosys Limited") is None       # single word

    def test_matcher_name_keeps_distinctive_multiword(self):
        assert news.matcher_name("Tata Consultancy Services Limited") == "Tata Consultancy Services"
        assert news.matcher_name("Reliance Industries Ltd.") == "Reliance Industries"
        assert news.matcher_name("HDFC Bank Limited") == "HDFC Bank"
        assert news.matcher_name("Axis Bank Limited") == "Axis Bank"

    def test_tag_symbols_word_boundary(self):
        index = [
            ("TCS", news.build_name_pattern("Tata Consultancy Services")),
            ("RELIANCE", news.build_name_pattern("Reliance Industries")),
        ]
        assert news.tag_symbols("Tata Consultancy Services wins a deal", index) == ["TCS"]
        assert news.tag_symbols("Reliance Industries and Tata Consultancy Services rally", index) == [
            "TCS",
            "RELIANCE",
        ]
        assert news.tag_symbols("Some unrelated market headline", index) == []

    def test_tag_symbols_prefers_longest_non_overlapping_match(self):
        index = [
            ("BANKINDIA", news.build_name_pattern("Bank of India")),
            ("SBIN", news.build_name_pattern("State Bank of India")),
        ]
        assert news.tag_symbols("State Bank of India raises deposit rates", index) == ["SBIN"]
        assert news.tag_symbols("Bank of India reports Q2 profit", index) == ["BANKINDIA"]


def test_google_news_url():
    url = news.google_news_rss_url("Reliance Industries Limited")
    assert url.startswith("https://news.google.com/rss/search?q=")
    assert "Reliance+Industries" in url and "NSE" in url and "ceid=IN:en" in url
    assert "Limited" not in url


# --- feed parsing (feedparser monkeypatched to read the fixtures) ---------

@pytest.mark.asyncio
async def test_fetch_broad_items(monkeypatch):
    monkeypatch.setattr(news, "_parse", lambda _url: parse_fixture(BROAD_RSS))
    items = await news.fetch_broad_items()
    # 2 valid items across each configured feed; the link-less one is dropped
    assert len(items) == 2 * len(news.BROAD_FEEDS)
    first = items[0]
    assert first["title"].startswith("Reliance Industries surges")
    assert first["url"] == "https://example.com/reliance-q2"
    assert first["summary"] == "The stock rallied after profit beat estimates."  # HTML stripped
    assert first["published_at"].year == 2025
    assert first["sentiment"] == "positive"
    assert first["source"] == "Economic Times Markets"


@pytest.mark.asyncio
async def test_fetch_symbol_items_uses_publisher_as_source(monkeypatch):
    monkeypatch.setattr(news, "_parse", lambda _url: parse_fixture(GOOGLE_RSS))
    items = await news.fetch_symbol_items("Tata Consultancy Services Limited")
    assert len(items) == 1
    assert items[0]["source"] == "Mint"
    assert items[0]["title"] == "TCS wins large deal in Europe"


@pytest.mark.asyncio
async def test_fetch_broad_items_skips_a_failing_feed(monkeypatch):
    def boom(_url):
        raise RuntimeError("feed 500")

    monkeypatch.setattr(news, "_parse", boom)
    assert await news.fetch_broad_items() == []


# --- service pure helpers ------------------------------------------------

class TestHtmlUnescape:
    def test_entry_to_item_unescapes_title_and_summary(self):
        entry = {
            "title": "M&amp;M profit rises &#39;sharply&#39; &quot;YoY&quot;",
            "link": "https://example.com/mm-q2",
            "summary": "<p>R&amp;D spend &amp; margin &mdash; up 2%.</p>",
        }
        item = news.entry_to_item(entry, "Economic Times Markets")
        assert item is not None
        assert item["title"] == "M&M profit rises 'sharply' \"YoY\""
        assert item["summary"] == "R&D spend & margin — up 2%."

    def test_google_source_unescapes_publisher(self):
        assert news._google_source({"source": {"title": "Moneycontrol &amp; Co"}}) == "Moneycontrol & Co"


class TestCursor:
    def test_roundtrip(self):
        from datetime import UTC, datetime

        pub = datetime(2025, 9, 1, 8, 30, tzinfo=UTC)
        cur = news_service._encode_cursor(pub, 42)
        assert news_service._decode_cursor(cur) == (pub, 42)

    def test_empty_cursor_is_none_and_bad_cursor_raises(self):
        assert news_service._decode_cursor(None) is None
        with pytest.raises(ValueError, match="Invalid cursor"):
            news_service._decode_cursor("not-base64!!")


class TestStaleness:
    def test_stale(self):
        from datetime import UTC, datetime, timedelta

        assert news_service._is_stale(None, 30) is True
        assert news_service._is_stale(datetime.now(UTC) - timedelta(minutes=45), 30) is True
        assert news_service._is_stale(datetime.now(UTC) - timedelta(minutes=5), 30) is False


# --- route (service monkeypatched) --------------------------------------

@pytest.fixture
def client():
    async def fake_get_db():
        yield None

    app.dependency_overrides[deps.get_db] = fake_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_news_route_shape(client, monkeypatch):
    from datetime import UTC, datetime

    async def fake_get_news(session, symbols=None, limit=20, cursor=None, include_regulatory=False, defer_refresh=False):
        return {
            "items": [
                {
                    "url": "https://example.com/a",
                    "title": "Headline",
                    "summary": None,
                    "source": "Mint",
                    "published_at": datetime(2025, 9, 1, tzinfo=UTC),
                    "sentiment": "neutral",
                    "sentiment_score": 0.0,
                    "symbols": ["TCS"],
                }
            ],
            "next_cursor": "abc",
        }

    monkeypatch.setattr("app.api.routes.news.svc.get_news", fake_get_news)
    res = client.get("/news?symbols=TCS&limit=5")
    assert res.status_code == 200
    body = res.json()
    assert body["next_cursor"] == "abc"
    assert body["items"][0]["sentiment"] == "neutral"
    assert body["items"][0]["symbols"] == ["TCS"]


def test_news_route_rejects_bad_limit(client):
    assert client.get("/news?limit=999").status_code == 422


def test_news_route_leaves_regulator_notices_out_unless_asked(client, monkeypatch):
    seen = []

    async def fake_get_news(session, symbols=None, limit=20, cursor=None, include_regulatory=False, defer_refresh=False):
        seen.append(include_regulatory)
        return {"items": [], "next_cursor": None}

    monkeypatch.setattr("app.api.routes.news.svc.get_news", fake_get_news)
    assert client.get("/news").status_code == 200
    assert client.get("/news?include_regulatory=true").status_code == 200
    assert seen == [False, True]


def test_news_route_passes_a_deferred_read_through_and_says_a_refresh_is_due(client, monkeypatch):
    seen = []

    async def fake_get_news(session, symbols=None, limit=20, cursor=None, include_regulatory=False, defer_refresh=False):
        seen.append(defer_refresh)
        return {"items": [], "next_cursor": None, "refresh_due": defer_refresh}

    monkeypatch.setattr("app.api.routes.news.svc.get_news", fake_get_news)
    assert client.get("/news").json()["refresh_due"] is False
    assert client.get("/news?defer_refresh=true").json()["refresh_due"] is True
    assert seen == [False, True]


# --- review fixes (#701) ----------------------------------------------------

def _entry(**over):
    base = {"title": "T", "link": "https://example.com/a", "summary": "s", "published_parsed": (2025, 1, 2, 3, 4, 5, 0, 0, 0)}
    return feedparser.FeedParserDict({**base, **over})


def test_entry_with_a_non_http_link_is_dropped():
    assert news.entry_to_item(_entry(link="javascript:alert(1)"), "Src") is None
    assert news.entry_to_item(_entry(link="data:text/html,x"), "Src") is None
    assert news.entry_to_item(_entry(link="https://example.com/a"), "Src") is not None


def test_a_future_published_date_is_clamped_to_now():
    item = news.entry_to_item(_entry(published_parsed=(2099, 1, 1, 0, 0, 0, 0, 0, 0)), "Src")
    assert item is not None
    assert item["published_at"] <= datetime.now(tz=UTC)


def test_feed_download_refuses_a_body_over_the_cap_and_a_bad_status():
    import httpx

    big = httpx.MockTransport(lambda _r: httpx.Response(200, content=b"x" * (news.MAX_FEED_BYTES + 1)))
    with httpx.Client(transport=big) as client, pytest.raises(ValueError):
        news.fetch_feed_bytes("https://example.com/feed", client=client)
    forbidden = httpx.MockTransport(lambda _r: httpx.Response(403))
    with httpx.Client(transport=forbidden) as client, pytest.raises(httpx.HTTPStatusError):
        news.fetch_feed_bytes("https://example.com/feed", client=client)
    ok = httpx.MockTransport(lambda _r: httpx.Response(200, content=b"<rss/>"))
    with httpx.Client(transport=ok) as client:
        assert news.fetch_feed_bytes("https://example.com/feed", client=client) == b"<rss/>"


def test_a_refresh_is_not_retried_inside_its_cooldown_even_when_nothing_came_back():
    news_service._attempts.clear()
    now = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    stale = datetime(2025, 1, 1, tzinfo=UTC)
    assert news_service._should_refresh("sym:XYZ", stale, 60, now) is True
    assert news_service._should_refresh("sym:XYZ", stale, 60, now + timedelta(minutes=5)) is False
    assert news_service._should_refresh("sym:XYZ", stale, 60, now + timedelta(minutes=61)) is True
    assert news_service._should_refresh("sym:NEW", None, 60, now) is True  # no rows at all: still tried once
    assert news_service._should_refresh("sym:FRESH", now - timedelta(minutes=1), 60, now) is False


def test_items_older_than_the_retention_window_are_not_stored():
    now = datetime(2026, 1, 31, tzinfo=UTC)
    items = [
        {"url": "a", "published_at": now - timedelta(days=2)},
        {"url": "b", "published_at": now - timedelta(days=45)},
    ]
    kept = news_service._within_retention(items, now, 30)
    assert [i["url"] for i in kept] == ["a"]


def test_an_entry_without_a_publish_date_is_dated_when_it_is_read():
    before = datetime.now(UTC)
    feed = parse_fixture(
        "<?xml version='1.0'?><rss version='2.0'><channel><item><title>Undated</title>"
        "<link>https://example.com/undated</link></item></channel></rss>"
    )
    item = news.entry_to_item(feed[0], "Src")
    assert before <= item["published_at"] <= datetime.now(UTC)
