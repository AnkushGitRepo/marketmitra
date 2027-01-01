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
