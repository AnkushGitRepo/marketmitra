"""One slow load of the source page must not fail the IPO refresh (#1112). No network, no browser."""

import pytest

from scripts import refresh_ipos as script


def flaky(failures: int):
    calls: list[str] = []

    def render(url: str) -> str:
        calls.append(url)
        if len(calls) <= failures:
            raise TimeoutError("Page.goto: Timeout 60000ms exceeded.")
        return "<table></table>"

    return render, calls


def test_a_page_that_loads_is_rendered_once():
    render, calls = flaky(0)
    pauses: list[float] = []

    assert script.render_with_retry("u", render=render, sleep=pauses.append) == "<table></table>"
    assert calls == ["u"]
    assert pauses == []


def test_a_slow_load_is_tried_again_after_a_pause():
    render, calls = flaky(1)
    pauses: list[float] = []

    assert script.render_with_retry("u", render=render, sleep=pauses.append) == "<table></table>"
    assert len(calls) == 2
    assert pauses == [script.RENDER_RETRY_PAUSE_SECONDS]


def test_a_page_that_never_loads_still_fails_the_run():
    render, calls = flaky(script.RENDER_ATTEMPTS)
    pauses: list[float] = []

    with pytest.raises(TimeoutError):
        script.render_with_retry("u", render=render, sleep=pauses.append)
    assert len(calls) == script.RENDER_ATTEMPTS
    assert len(pauses) == script.RENDER_ATTEMPTS - 1


def _ipo_row(idx: int, status: str) -> dict:
    return {
        "slug": f"ipo-{idx}",
        "name": f"IPO {idx}",
        "status": status,
        "source_url": f"https://www.investorgain.com/gmp/ipo-{idx}-ipo/{100 + idx}/",
    }


def test_add_category_subscription_prioritizes_open_and_caps(monkeypatch):
    seen_urls: list[str] = []

    class FakeResponse:
        text = "<html></html>"

        def raise_for_status(self) -> None:
            return None

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def get(self, url: str) -> FakeResponse:
            seen_urls.append(url)
            return FakeResponse()

    monkeypatch.setattr(script.httpx, "Client", FakeClient)
    monkeypatch.setattr(script.time, "sleep", lambda _s: None)
    monkeypatch.setattr(script, "parse_subscription", lambda _html: {"sub_retail": 2.5})

    rows = (
        [_ipo_row(i, "closed") for i in range(16)]
        + [_ipo_row(100, "upcoming"), _ipo_row(101, "listed")]
        + [_ipo_row(200, "open"), _ipo_row(201, "open")]
    )
    out = script.add_category_subscription(rows)

    assert len(seen_urls) == script._MAX_SUBSCRIPTION_PAGES
    assert "ipo-200" in seen_urls[0]
    assert "ipo-201" in seen_urls[1]
    assert out[-2]["sub_retail"] == 2.5
    assert out[-1]["sub_retail"] == 2.5
    assert out[15].get("sub_retail") is None
    assert out[14].get("sub_retail") is None
    assert out[16].get("sub_retail") is None
    assert out[17].get("sub_retail") is None


def test_add_category_subscription_keeps_row_on_fetch_error(monkeypatch):
    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def get(self, _url: str):
            raise RuntimeError("boom")

    monkeypatch.setattr(script.httpx, "Client", FakeClient)
    monkeypatch.setattr(script.time, "sleep", lambda _s: None)

    row = _ipo_row(1, "open")
    out = script.add_category_subscription([row])
    assert out == [row]


def test_parse_health_failures_flags_vanished_fields():
    stored = [
        {"slug": f"s-{i}", "price": 100.0, "open_date": "2026-11-01", "close_date": "2026-11-03"}
        for i in range(6)
    ]
    new_broken = [{"slug": "n-1", "price": None, "open_date": "2026-11-05", "close_date": "2026-11-07"}]
    assert script.parse_health_failures(new_broken, stored) == ["price"]

    new_ok = [{"slug": "n-1", "price": 50.0, "open_date": "2026-11-05", "close_date": "2026-11-07"}]
    assert script.parse_health_failures(new_ok, stored) == []
    assert script.parse_health_failures(new_broken, stored[:3]) == []
