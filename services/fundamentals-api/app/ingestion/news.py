"""News ingestion (ADR 0015) — free RSS only.

- Broad Indian-markets RSS feeds -> the global markets stream.
- Google News RSS, one query per company name -> stock / portfolio views
  (the symbol tag is exact by construction).

`feedparser` and `vaderSentiment` are synchronous, so parsing runs through
`asyncio.to_thread`. We keep only title + summary + link + published-at +
a VADER *headline-tone* label — no article bodies are fetched or scraped.
"""

from __future__ import annotations

import asyncio
import html
import logging
import re
import time
from datetime import UTC, datetime
from urllib.parse import quote_plus

import feedparser
import httpx
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer

logger = logging.getLogger("fundamentals.news")

# (source label, RSS URL). Markets/business-desk feeds from mainstream
# Indian outlets — each verified live (entries > 0, HTTP 200) when picked.
# Business Standard's markets RSS 403s to non-browser clients, and NDTV
# Profit's feedburner "latest" carries too much non-markets content, so
# neither is here.
BROAD_FEEDS: list[tuple[str, str]] = [
    ("Economic Times Markets", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
    ("LiveMint Markets", "https://www.livemint.com/rss/markets"),
    ("BusinessLine Markets", "https://www.thehindubusinessline.com/markets/feeder/default.rss"),
    ("Moneycontrol Business", "https://www.moneycontrol.com/rss/business.xml"),
]

# Corporate suffixes stripped before building a broad-feed name matcher.
_SUFFIX_RE = re.compile(
    r"\b(limited|ltd|corporation|corp|company|co|inc|plc|pvt|private|the)\b\.?",
    re.IGNORECASE,
)
_NONWORD_RE = re.compile(r"[^a-z0-9\s&]+", re.IGNORECASE)

_analyzer = SentimentIntensityAnalyzer()

SENTIMENT_LABELS = ("positive", "neutral", "negative")


def score_sentiment(text: str) -> tuple[str, float]:
    """VADER compound score -> (label, score). Headline tone only — not an
    analyst rating or a trading signal."""
    compound = _analyzer.polarity_scores(text or "")["compound"]
    if compound >= 0.05:
        label = "positive"
    elif compound <= -0.05:
        label = "negative"
    else:
        label = "neutral"
    return label, round(compound, 4)


def _strip_corporate_suffixes(raw_name: str) -> str:
    stripped = _SUFFIX_RE.sub(" ", raw_name)
    stripped = _NONWORD_RE.sub(" ", stripped)
    return re.sub(r"\s+", " ", stripped).strip()


def google_news_rss_url(company_name: str) -> str:
    query_name = _strip_corporate_suffixes(company_name) or company_name.strip()
    return (
        "https://news.google.com/rss/search?q="
        + quote_plus(f'"{query_name}" NSE')
        + "&hl=en-IN&gl=IN&ceid=IN:en"
    )


def matcher_name(raw_name: str) -> str | None:
    """A normalised company name for broad-feed tagging, or None if what's
    left after stripping corporate suffixes is too short / ambiguous to
    match on safely (guards against 'ITC', 'MRF', 'LT' as ordinary words)."""
    stripped = _strip_corporate_suffixes(raw_name)
    if len(stripped) < 8 or len(stripped.split()) < 2:
        return None
    return stripped


class NamePattern:
    """A whole-phrase, case-insensitive company-name match. A plain substring check comes first and the regex is compiled
    only on a hit: running thousands of regexes over every headline held the event loop for seconds (#942)."""

    def __init__(self, name: str) -> None:
        self._needle = name.lower()

    def search(self, text: str) -> re.Match[str] | None:
        if self._needle not in text.lower():
            return None
        return re.search(r"\b" + re.escape(self._needle) + r"\b", text, re.IGNORECASE)


def build_name_pattern(name: str) -> NamePattern:
    return NamePattern(name)


def tag_symbols(text: str, name_index: list[tuple[str, NamePattern]]) -> list[str]:
    """Symbols whose matcher-name appears (whole phrase, word-bounded) in `text`.
    Longest-match wins over overlapping shorter spans (e.g. 'State Bank of India'
    does not also match 'Bank of India', #702). Order-preserving, deduped."""
    matches: list[tuple[int, int, str]] = []
    for symbol, pattern in name_index:
        m = pattern.search(text)
        if m is not None:
            matches.append((m.start(), m.end(), symbol))
    # Sort longest span first so overlapping shorter names are suppressed.
    matches.sort(key=lambda item: (-(item[1] - item[0]), item[0]))
    accepted_spans: list[tuple[int, int]] = []
    accepted_symbols: set[str] = set()
    for start, end, symbol in matches:
        if any(start >= a_start and end <= a_end for a_start, a_end in accepted_spans):
            continue
        accepted_spans.append((start, end))
        accepted_symbols.add(symbol)
    # Preserve the caller's original name_index ordering.
    hits: list[str] = []
    for symbol, _ in name_index:
        if symbol in accepted_symbols and symbol not in hits:
            hits.append(symbol)
    return hits


def _published_at(entry: feedparser.FeedParserDict) -> datetime:
    now = datetime.now(tz=UTC)
    for key in ("published_parsed", "updated_parsed"):
        parsed = entry.get(key)
        if parsed:
            # A feed with a bad clock must not pin its story to the top or make the feed look fresh for good.
            return min(datetime(*parsed[:6], tzinfo=UTC), now)
    return now


def _clean_summary(raw: str | None) -> str | None:
    if not raw:
        return None
    text = re.sub(r"<[^>]+>", "", raw)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return None
    return (text[:1996] + "…") if len(text) > 1997 else text


def _google_source(entry: feedparser.FeedParserDict) -> str:
    src = entry.get("source")
    if isinstance(src, dict):
        return html.unescape(src.get("title") or "Google News").strip()[:128]
    return "Google News"


def entry_to_item(entry: feedparser.FeedParserDict, source: str) -> dict | None:
    title = html.unescape(entry.get("title") or "").strip()
    link = (entry.get("link") or "").strip()
    if not title or not link:
        return None
    if not link.lower().startswith(("http://", "https://")):
        return None  # the link is rendered as an href by API consumers: only web links
    summary = _clean_summary(entry.get("summary"))
    label, score = score_sentiment(f"{title}. {summary or ''}")
    return {
        "url": link[:1024],
        "title": title[:512],
        "summary": summary,
        "source": source[:128],
        "published_at": _published_at(entry),
        "sentiment": label,
        "sentiment_score": score,
    }


_USER_AGENT = "MarketMitra research agent (+https://github.com/AnkushGitRepo/marketmitra)"
# Every feed is downloaded inside a read that the app gives 15 s (#942). One slower than this is left out until next time.
FEED_DEADLINE_SECONDS = 6.0
MAX_FEED_BYTES = 2 * 1024 * 1024


def fetch_feed_bytes(url: str, client: httpx.Client | None = None) -> bytes:
    """One feed's body, downloaded with a timeout, an honest User-Agent, a status check and a size cap. feedparser's own
    downloader has none of these, so a hung or blocking publisher stalled the request and a 403 looked like an empty
    feed. The deadline covers the whole body: httpx's timeout is per read, so a slow drip would never trip it."""
    deadline = time.monotonic() + FEED_DEADLINE_SECONDS
    owns = client is None
    http = client or httpx.Client(
        headers={"User-Agent": _USER_AGENT}, timeout=FEED_DEADLINE_SECONDS, follow_redirects=True
    )
    try:
        with http.stream("GET", url) as response:
            response.raise_for_status()
            body = bytearray()
            for chunk in response.iter_bytes():
                body.extend(chunk)
                if len(body) > MAX_FEED_BYTES:
                    raise ValueError(f"feed larger than {MAX_FEED_BYTES} bytes")
                if time.monotonic() > deadline:
                    raise TimeoutError(f"feed took longer than {FEED_DEADLINE_SECONDS} s")
            return bytes(body)
    finally:
        if owns:
            http.close()


def _parse(url: str) -> list[feedparser.FeedParserDict]:
    return list(feedparser.parse(fetch_feed_bytes(url)).entries)


async def _entries(url: str) -> list[feedparser.FeedParserDict]:
    """One feed's entries within the deadline. A thread cannot be cancelled: it ends at the download's own deadline."""
    return await asyncio.wait_for(asyncio.to_thread(_parse, url), FEED_DEADLINE_SECONDS)


async def _broad_feed_items(source: str, url: str) -> list[dict]:
    try:
        entries = await _entries(url)
    except Exception as exc:  # noqa: BLE001
        logger.warning("broad feed %s failed: %s %s", source, type(exc).__name__, exc)
        return []
    return [item for e in entries if (item := entry_to_item(e, source))]


async def fetch_broad_items() -> list[dict]:
    """All items across BROAD_FEEDS, downloaded together. A failing feed is skipped, not fatal."""
    feeds = await asyncio.gather(*(_broad_feed_items(source, url) for source, url in BROAD_FEEDS))
    return [item for items in feeds for item in items]


async def fetch_symbol_items(company_name: str) -> list[dict]:
    """Google-News-RSS items for one company name. Any failure gives an empty list, except a timeout: it raises
    TimeoutError, so the caller can tell "try again" from "nothing there"."""
    try:
        entries = await _entries(google_news_rss_url(company_name))
    except (TimeoutError, httpx.TimeoutException) as exc:
        logger.warning("google news feed for %r timed out: %s", company_name, type(exc).__name__)
        raise TimeoutError(f"google news feed for {company_name!r} timed out") from exc
    except Exception as exc:  # noqa: BLE001
        logger.warning("google news feed for %r failed: %s %s", company_name, type(exc).__name__, exc)
        return []
    return [item for e in entries if (item := entry_to_item(e, _google_source(e)))]
