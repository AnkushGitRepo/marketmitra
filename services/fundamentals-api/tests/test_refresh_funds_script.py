"""One refused batch must not stop the fund refresh, but must still turn the run red (#691).

No network: the service is a mock transport and the upstream downloads are replaced.
"""

import argparse
import importlib.util
import json
from pathlib import Path

import httpx
import pytest

_SPEC = importlib.util.spec_from_file_location(
    "refresh_funds", Path(__file__).resolve().parents[1] / "scripts" / "refresh_funds.py"
)
script = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(script)

_NAVALL = "House Mutual Fund\n" + "".join(
    f"{100000 + i};-;-;Fund {i};Direct;Growth;10.5;01-Jan-2026\n" for i in range(5)
)
_TER_CSV = "Scheme Name,Regular Plan - Total TER (%),Direct Plan - Total TER (%)\nFund 1,1.0,0.5\n"


class _Service:
    """Answers like the ingest routes; `refuse(path, n)` decides which calls get a 500."""

    def __init__(self, refuse=lambda _path, _n: False):
        self.calls: list[str] = []
        self._refuse = refuse

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.calls.append(path)
        if self._refuse(path, self.calls.count(path)):
            return httpx.Response(500, text="boom")
        if path.endswith("metrics-queue"):
            after = int(request.url.params["after"])
            return httpx.Response(200, json={"scheme_codes": [] if after >= 2 else [after + 1]})
        if path.endswith("/metrics"):
            return httpx.Response(200, json={"computed": len(json.loads(request.content)["scheme_codes"])})
        return httpx.Response(200, json={})


@pytest.fixture
def run(monkeypatch):
    async def navall():
        return _NAVALL

    async def csv(_client):
        return _TER_CSV

    async def as_of(_client):
        return None

    monkeypatch.setattr(script.mf_amfi, "fetch_navall", navall)
    monkeypatch.setattr(script.mf_ter, "fetch_ter_csv", csv)
    monkeypatch.setattr(script.mf_ter, "fetch_ter_as_of", as_of)
    monkeypatch.setattr(script, "BATCH_SCHEMES", 1)

    async def go(service: _Service, stages: list[str] | None = None) -> int:
        client = httpx.AsyncClient(transport=httpx.MockTransport(service.handler), base_url="http://svc")
        monkeypatch.setattr(script, "_client", lambda: (client, "http://svc"))
        args = argparse.Namespace(
            stages=stages or [], dry_run=False, limit=10, category=None, max_minutes=None, factsheet_file=None
        )
        return await script.run(args)

    return go


@pytest.mark.asyncio
async def test_a_clean_run_exits_zero(run):
    service = _Service()
    assert await run(service) == 0
    assert service.calls.count("/funds/ingest/schemes") == 5 and "/funds/ingest/ter" in service.calls


@pytest.mark.asyncio
async def test_a_refused_batch_does_not_stop_later_batches_or_stages(run, capsys):
    service = _Service(lambda path, n: path.endswith("schemes") and n == 2)
    assert await run(service) == 1
    assert service.calls.count("/funds/ingest/schemes") == 5
    assert "/funds/ingest/metrics" in service.calls and "/funds/ingest/ter" in service.calls
    assert "schemes 2/5" in capsys.readouterr().err


@pytest.mark.asyncio
async def test_three_refusals_in_a_row_end_the_stage_and_the_next_one_still_runs(run):
    service = _Service(lambda path, _n: path.endswith("schemes"))
    assert await run(service) == 1
    assert service.calls.count("/funds/ingest/schemes") == 3
    assert "/funds/ingest/ter" in service.calls


@pytest.mark.asyncio
async def test_a_refused_metrics_batch_moves_on_to_the_next(run):
    service = _Service(lambda path, n: path.endswith("/metrics") and n == 1)
    assert await run(service, ["metrics"]) == 1
    assert service.calls.count("/funds/ingest/metrics") == 2


@pytest.mark.asyncio
async def test_a_failed_download_does_not_stop_the_other_stages(run, monkeypatch):
    async def down():
        raise httpx.ConnectError("no route")

    monkeypatch.setattr(script.mf_amfi, "fetch_navall", down)
    service = _Service()
    assert await run(service) == 1
    assert "/funds/ingest/ter" in service.calls


@pytest.mark.asyncio
async def test_a_refused_nav_post_leaves_the_rest_of_the_slice(run, monkeypatch):
    async def history(_code, _client):
        return []

    monkeypatch.setattr(script.mf_mfapi, "fetch_history", history)
    monkeypatch.setattr(script, "MFAPI_PAUSE_S", 0)
    service = _Service(lambda path, n: path.endswith("/nav") and n == 1)
    async with httpx.AsyncClient(transport=httpx.MockTransport(service.handler), base_url="http://svc") as api:
        failures: list[str] = []
        assert await script.backfill_slice(api, api, [1, 2], failures) == 1
    assert len(failures) == 1


@pytest.mark.parametrize(
    "url", ["https://data.example.com", "http://localhost:8420", "http://127.0.0.1:8420", "http://[::1]:8420"]
)
def test_the_token_may_go_to_https_or_this_machine(monkeypatch, url):
    monkeypatch.setenv("FUNDAMENTALS_API_URL", url)
    monkeypatch.setenv("MF_INGEST_TOKEN", "test-token")
    assert script._client()[1] == url


@pytest.mark.parametrize("url", ["http://data.example.com", "data.example.com", "ftp://localhost"])
def test_the_token_is_never_sent_in_the_clear(monkeypatch, url):
    monkeypatch.setenv("FUNDAMENTALS_API_URL", url)
    monkeypatch.setenv("MF_INGEST_TOKEN", "test-token")
    with pytest.raises(SystemExit, match="https"):
        script._client()
