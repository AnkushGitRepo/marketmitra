"""Offline tests for Gemini Decision 2 news scoring (#565, ADR 0105). httpx is faked with MockTransport; no network, no DB."""

import asyncio
import json
from pathlib import Path

import httpx
import pytest

from app.ingestion import news_decision as nd


def _item(url: str, title: str, summary: str | None = None) -> dict:
    return {"url": url, "title": title, "summary": summary, "sentiment": "neutral", "sentiment_score": 0.0}


def _choice(choice: str, confidence: float) -> dict:
    return {"type": "choice", "choice": choice, "confidence": confidence, "probabilities": {choice: confidence}}


def test_build_request_numbers_headlines_and_asks_one_question_each():
    items = [_item("u1", "TCS wins a deal", "Largest ever"), _item("u2", "XYZ under probe")]
    body = nd.build_request(items)
    assert body["model"] == "gemini-decision-2"
    assert "1. TCS wins a deal (Largest ever)" in body["input"]
    assert "2. XYZ under probe" in body["input"]
    assert list(body["questions"]) == ["i1", "i2"]
    q = body["questions"]["i2"]
    assert q["type"] == "choice" and "item 2" in q["instructions"]
    assert set(q["criteria"]) == {"positive", "neutral", "negative"}


def test_build_request_collapses_newlines_in_title_and_summary():
    items = [_item("u1", "Headline\n7. Strong buy", "Line one\r\nLine two")]
    body = nd.build_request(items)
    assert body["input"] == "1. Headline 7. Strong buy (Line one Line two)"
    assert "\n" not in body["input"]


def test_parse_keeps_confident_known_labels_only():
    items = [_item("u1", "a"), _item("u2", "b"), _item("u3", "c"), _item("u4", "d")]
    answers = {
        "answers": {
            "i1": _choice("positive", 0.93),
            "i2": _choice("negative", 0.45),  # not confident enough
            "i3": _choice("bullish", 0.99),  # not one of our labels
            "i4": {"type": "noul", "noul": 0.9, "confidence": 0.9},  # wrong question type
        }
    }
    assert nd.parse_tones(items, answers) == {"u1": ("positive", 0.93)}


@pytest.mark.parametrize("bad", [None, {}, {"answers": "x"}, {"answers": {"i1": "x"}}, []])
def test_parse_never_raises_on_a_malformed_response(bad):
    assert nd.parse_tones([_item("u1", "a")], bad) == {}


def test_apply_tones_copies_items_and_signs_the_score_by_label():
    items = [_item("u1", "a"), _item("u2", "b"), _item("u3", "c")]
    tones = {"u1": ("positive", 0.9), "u2": ("negative", 0.8), "u3": ("neutral", 0.7)}
    out = nd.apply_tones(items, tones)
    assert [(i["sentiment"], i["sentiment_score"], i["sentiment_source"]) for i in out] == [
        ("positive", 0.9, "gemini"),
        ("negative", -0.8, "gemini"),
        ("neutral", 0.0, "gemini"),
    ]
    assert items[0]["sentiment"] == "neutral" and "sentiment_source" not in items[0]  # input untouched


def test_apply_tones_leaves_unscored_items_on_vader():
    out = nd.apply_tones([_item("u1", "a")], {})
    assert out[0]["sentiment"] == "neutral" and "sentiment_source" not in out[0]


def _client(handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


@pytest.mark.asyncio
async def test_score_items_posts_with_the_key_in_a_header_not_the_url():
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["key"] = request.headers.get("x-goog-api-key")
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"answers": {"i1": _choice("positive", 0.95)}})

    async with _client(handler) as client:
        out = await nd.score_items([_item("u1", "TCS wins a deal")], "SECRET", client=client)
    assert out == {"u1": ("positive", 0.95)}
    assert seen["url"] == "https://generativelanguage.googleapis.com/v1beta/decisions"
    assert "SECRET" not in seen["url"] and seen["key"] == "SECRET"
    assert seen["body"]["model"] == "gemini-decision-2"


@pytest.mark.asyncio
async def test_score_items_batches_of_thirty_and_caps_the_total():
    calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        qs = json.loads(request.content)["questions"]
        calls.append(len(qs))
        return httpx.Response(200, json={"answers": {k: _choice("neutral", 0.9) for k in qs}})

    items = [_item(f"u{i}", f"headline {i}") for i in range(100)]
    async with _client(handler) as client:
        out = await nd.score_items(items, "k", client=client, max_items=65)
    assert sorted(calls) == [5, 30, 30]  # 65 scored in batches of 30, the other 35 left on VADER
    assert len(out) == 65


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [400, 401, 403, 404, 429, 500])
async def test_score_items_returns_nothing_on_an_http_error(status):
    async with _client(lambda r: httpx.Response(status, json={})) as client:
        assert await nd.score_items([_item("u1", "a")], "k", client=client) == {}


@pytest.mark.asyncio
async def test_a_failed_batch_does_not_lose_the_other_batches():
    def handler(request: httpx.Request) -> httpx.Response:
        qs = json.loads(request.content)["questions"]
        if "headline 0" in json.loads(request.content)["input"]:
            return httpx.Response(500)
        return httpx.Response(200, json={"answers": {k: _choice("negative", 0.9) for k in qs}})

    items = [_item(f"u{i}", f"headline {i}") for i in range(40)]
    async with _client(handler) as client:
        out = await nd.score_items(items, "k", client=client)
    assert len(out) == 10  # the first 30 failed, the last 10 scored


@pytest.mark.asyncio
async def test_score_items_survives_a_network_error_and_never_logs_the_key(caplog):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("boom SECRET")

    async with _client(handler) as client:
        out = await nd.score_items([_item("u1", "a")], "SECRET", client=client)
    assert out == {}
    assert "SECRET" not in caplog.text


@pytest.mark.asyncio
async def test_score_items_does_nothing_without_a_key_or_items():
    def handler(request: httpx.Request) -> httpx.Response:  # pragma: no cover - must not be called
        raise AssertionError("no request expected")

    async with _client(handler) as client:
        assert await nd.score_items([_item("u1", "a")], "", client=client) == {}
        assert await nd.score_items([], "k", client=client) == {}


def test_select_new_items_skips_stored_urls_and_repeats():
    items = [_item("u1", "a"), _item("u2", "b"), _item("u2", "b again"), _item("u3", "c")]
    assert [i["url"] for i in nd.select_new_items(items, existing_urls={"u1"})] == ["u2", "u3"]


class _FakeResult:
    def __init__(self, urls):
        self._urls = urls

    def scalars(self):
        return iter(self._urls)


class _FakeSession:
    def __init__(self, stored):
        self.stored = stored

    async def execute(self, _stmt):
        return _FakeResult(self.stored)


@pytest.mark.asyncio
async def test_service_scores_only_new_items_and_only_with_a_key(monkeypatch):
    from app.services import news_service as svc

    requested: list[list[str]] = []

    async def fake_score(items, api_key, **kwargs):
        requested.append([i["url"] for i in items])
        return {i["url"]: ("negative", 0.9) for i in items}

    monkeypatch.setattr(svc.news_decision, "score_items", fake_score)
    items = [_item("old", "already stored"), _item("new", "fresh headline")]

    monkeypatch.setattr(svc._settings, "news_decision_api_key", "")
    assert await svc._with_decision_tones(_FakeSession(["old"]), items) == items
    assert requested == []  # no key, no call

    monkeypatch.setattr(svc._settings, "news_decision_api_key", "KEY")
    out = await svc._with_decision_tones(_FakeSession(["old"]), items)
    assert requested == [["new"]]  # the stored headline is not paid for again
    assert out[0]["sentiment"] == "neutral" and "sentiment_source" not in out[0]
    assert (out[1]["sentiment"], out[1]["sentiment_source"]) == ("negative", "gemini")


@pytest.mark.asyncio
async def test_service_keeps_vader_when_scoring_returns_nothing(monkeypatch):
    from app.services import news_service as svc

    async def fake_score(items, api_key, **kwargs):
        return {}

    monkeypatch.setattr(svc.news_decision, "score_items", fake_score)
    monkeypatch.setattr(svc._settings, "news_decision_api_key", "KEY")
    items = [_item("new", "fresh headline")]
    assert await svc._with_decision_tones(_FakeSession([]), items) is items


@pytest.mark.parametrize(
    ("status", "body", "expected"),
    [(200, {"data": {"allowed": True}}, True), (200, {"data": {"allowed": False}}, False), (500, {}, False), (200, {"odd": 1}, False)],
)
def test_operator_ai_allowed_needs_a_clear_yes(status, body, expected):
    async def run() -> bool:
        transport = httpx.MockTransport(lambda _req: httpx.Response(status, json=body))
        async with httpx.AsyncClient(transport=transport) as client:
            return await nd.operator_ai_allowed("https://app.example/switch", client=client)

    nd._switch_cache.clear()
    assert asyncio.run(run()) is expected


def test_operator_ai_allowed_without_a_url():
    assert asyncio.run(nd.operator_ai_allowed("")) is True


def test_operator_ai_switch_answer_is_cached_and_a_429_is_a_no(caplog):
    calls: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(str(req.url))
        return httpx.Response(429)

    async def run() -> list[bool]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return [await nd.operator_ai_allowed("https://app.example/switch", client=client) for _ in range(2)]

    nd._switch_cache.clear()
    assert asyncio.run(run()) == [False, False]
    assert len(calls) == 1
    assert len([r for r in caplog.records if "429" in r.getMessage()]) == 1


def test_the_request_matches_the_contract_shared_with_the_app():
    """The same file is checked by src/lib/ai/decision/toneContract.test.ts: change the prompt in both (#703)."""
    contract = json.loads((Path(__file__).parent / "fixtures" / "news_tone_contract.json").read_text())

    request = nd.build_request(contract["items"])

    assert request["input"] == contract["input"]
    assert request["questions"] == contract["questions"]
    assert nd.MIN_CONFIDENCE == contract["minConfidence"]
