"""One rejected ingest batch must not end the nightly Screener.in run (#685). No network."""

import httpx
import pytest

from scripts import refresh_screener_universe as script


@pytest.fixture
def run_with(monkeypatch):
    async def run(companies: int, fails) -> tuple[int, list[list[str]]]:
        posted: list[list[str]] = []

        async def universe(base_url):
            return [{"symbol": f"S{i}", "name": f"Company {i}"} for i in range(companies)]

        async def snapshot(symbol, before_standalone=None):
            return {"roe": 1}

        async def ingest(base_url, token, rows):
            posted.append([r["symbol"] for r in rows])
            if fails(len(posted)):
                request = httpx.Request("POST", f"{base_url}/screener/ingest")
                raise httpx.HTTPStatusError("500", request=request, response=httpx.Response(500, request=request))

        class Limiter:
            def __init__(self, rate):
                pass

            async def wait(self):
                pass

        monkeypatch.setenv("FUNDAMENTALS_API_URL", "http://service.test")
        monkeypatch.setenv("SCREENER_INGEST_TOKEN", "t")
        monkeypatch.setattr(script, "_INGEST_BATCH_SIZE", 2)
        monkeypatch.setattr(script, "_fetch_universe", universe)
        monkeypatch.setattr(script, "fetch_screener_snapshot", snapshot)
        monkeypatch.setattr(script, "_ingest_batch", ingest)
        monkeypatch.setattr(script, "RateLimiter", Limiter)
        return await script.run(limit=None, dry_run=False), posted

    return run


@pytest.mark.asyncio
async def test_a_failed_batch_is_reported_and_the_rest_still_goes_in(run_with):
    code, posted = await run_with(6, fails=lambda n: n == 1)
    assert posted == [["S0", "S1"], ["S2", "S3"], ["S4", "S5"]]
    assert code == 1


@pytest.mark.asyncio
async def test_a_clean_run_still_succeeds(run_with):
    code, _ = await run_with(3, fails=lambda n: False)
    assert code == 0


@pytest.mark.asyncio
async def test_the_run_stops_when_the_service_keeps_refusing(run_with):
    """A wrong token or a dead service must not cost an hour of scraping."""
    code, posted = await run_with(20, fails=lambda n: True)
    assert len(posted) == 3
    assert code == 1
