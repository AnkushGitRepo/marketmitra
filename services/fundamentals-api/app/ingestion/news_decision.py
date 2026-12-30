"""Score news headlines with Gemini Decision 2 at ingestion (#565, ADR 0105; amends ADR 0015).

`gemini-decision-2` answers questions about an input with probabilities and writes no text ($0.10 per 1M input tokens, no output
tokens). Each new headline gets one `choice` question (positive / neutral / negative). It is optional: with no
`NEWS_DECISION_API_KEY`, an HTTP error, a timeout or an unsure answer the item keeps its VADER tone, exactly as before.
The prompts and the 0.6 cut-off mirror `src/lib/ai/decision/tasks.ts` in the Next app. The key goes in a header and is never logged.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Iterable
from typing import Any

import httpx

logger = logging.getLogger("fundamentals.news_decision")

DECISION_MODEL = "gemini-decision-2"
ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/decisions"
LABELS = ("positive", "neutral", "negative")
MIN_CONFIDENCE = 0.6
BATCH_SIZE = 30
TIMEOUT_SECONDS = 5.0  # scoring runs inside a read that the app gives 15 s (#942)
SUMMARY_CHARS = 200

_CRITERIA = {
    "positive": "Good news for the company or market: growth, a win, a beat, an upgrade.",
    "neutral": "Neutral or routine: no clear good or bad news.",
    "negative": "Bad news for the company or market: a loss, a miss, a probe, a downgrade, a sell-off.",
}

Tone = tuple[str, float]


def _one_line(text: str) -> str:
    """Collapse newlines and repeated whitespace so untrusted text cannot forge numbered items (#703)."""
    return " ".join(text.split())


def build_request(items: list[dict]) -> dict[str, Any]:
    """One request body: the numbered headlines as input and one choice question per headline."""
    lines = []
    questions: dict[str, Any] = {}
    for i, item in enumerate(items, start=1):
        title = _one_line(str(item.get("title") or ""))
        summary = _one_line(str(item.get("summary") or ""))[:SUMMARY_CHARS]
        lines.append(f"{i}. {title}" + (f" ({summary})" if summary else ""))
        questions[f"i{i}"] = {
            "type": "choice",
            "instructions": f"For item {i} only: how does this headline read for the company or market it is about?",
            "criteria": _CRITERIA,
        }
    return {"model": DECISION_MODEL, "input": "\n".join(lines), "questions": questions}


def parse_tones(items: list[dict], response: Any) -> dict[str, Tone]:
    """url -> (label, confidence) for the answers that are confident and one of our labels. Never raises."""
    answers = response.get("answers") if isinstance(response, dict) else None
    if not isinstance(answers, dict):
        return {}
    out: dict[str, Tone] = {}
    for i, item in enumerate(items, start=1):
        answer = answers.get(f"i{i}")
        if not isinstance(answer, dict) or answer.get("type") != "choice":
            continue
        label, confidence = answer.get("choice"), answer.get("confidence")
        if label in LABELS and isinstance(confidence, (int, float)) and confidence >= MIN_CONFIDENCE:
            out[item["url"]] = (label, round(float(confidence), 4))
    return out


def apply_tones(items: list[dict], tones: dict[str, Tone]) -> list[dict]:
    """Copies of the items with the Decision tone applied where there is one. The score is the confidence, signed by the label
    (a VADER compound is also in -1..1), and `sentiment_source` records which method read the item. Inputs are not mutated."""
    out: list[dict] = []
    for item in items:
        tone = tones.get(item["url"])
        if tone is None:
            out.append(item)
            continue
        label, confidence = tone
        signed = confidence if label == "positive" else -confidence if label == "negative" else 0.0
        out.append({**item, "sentiment": label, "sentiment_score": signed, "sentiment_source": "gemini"})
    return out


def select_new_items(items: Iterable[dict], existing_urls: set[str]) -> list[dict]:
    """Items not stored yet, once per url: only new headlines are worth paying to score."""
    seen = set(existing_urls)
    fresh: list[dict] = []
    for item in items:
        if item["url"] not in seen:
            seen.add(item["url"])
            fresh.append(item)
    return fresh


async def _score_batch(client: httpx.AsyncClient, api_key: str, batch: list[dict]) -> dict[str, Tone]:
    try:
        res = await client.post(
            ENDPOINT,
            headers={"x-goog-api-key": api_key, "content-type": "application/json"},
            json=build_request(batch),
            timeout=TIMEOUT_SECONDS,
        )
        if res.status_code != 200:
            logger.warning("decision scoring skipped a batch: HTTP %s", res.status_code)
            return {}
        return parse_tones(batch, res.json())
    except Exception as exc:  # noqa: BLE001 - scoring is best-effort; VADER stays
        logger.warning("decision scoring skipped a batch: %s", type(exc).__name__)
        return {}


SWITCH_TTL_SECONDS = 60.0
_switch_cache: dict[str, tuple[float, bool]] = {}


async def operator_ai_allowed(url: str, *, client: httpx.AsyncClient | None = None) -> bool:
    """The app's operator AI kill switch (#577). No URL means no switch; with one, anything but a clear yes is a no."""
    if not url:
        return True
    cached = _switch_cache.get(url)
    if cached and time.monotonic() - cached[0] < SWITCH_TTL_SECONDS:
        return cached[1]
    allowed = await _ask_switch(url, client)
    _switch_cache[url] = (time.monotonic(), allowed)
    return allowed


async def _ask_switch(url: str, client: httpx.AsyncClient | None) -> bool:
    try:
        if client is not None:
            res = await client.get(url, timeout=TIMEOUT_SECONDS)
        else:
            async with httpx.AsyncClient() as owned:
                res = await owned.get(url, timeout=TIMEOUT_SECONDS)
        if res.status_code != 200:
            logger.warning("cost controls answered HTTP %s, skipping decision scoring", res.status_code)
            return False
        return res.json()["data"]["allowed"] is True
    except Exception as exc:  # noqa: BLE001 - unsure means do not spend
        logger.warning("cost controls unreadable, skipping decision scoring: %s", type(exc).__name__)
        return False


async def score_items(
    items: list[dict],
    api_key: str,
    *,
    client: httpx.AsyncClient | None = None,
    max_items: int = 60,
) -> dict[str, Tone]:
    """Scores up to `max_items` headlines in batches of 30, concurrently. A failed batch loses only itself."""
    chosen = items[:max_items]
    if not api_key or not chosen:
        return {}
    batches = [chosen[i : i + BATCH_SIZE] for i in range(0, len(chosen), BATCH_SIZE)]
    if client is not None:
        results = await asyncio.gather(*(_score_batch(client, api_key, b) for b in batches))
    else:
        async with httpx.AsyncClient() as own:
            results = await asyncio.gather(*(_score_batch(own, api_key, b) for b in batches))
    merged: dict[str, Tone] = {}
    for part in results:
        merged.update(part)
    return merged
