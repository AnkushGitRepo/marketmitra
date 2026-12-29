"""Upstream downloads are size-capped and never follow a redirect (#691). No network: a mock transport."""

import httpx
import pytest

from app.ingestion import mf_amfi, mf_mfapi, mf_ter


def _client(handler) -> httpx.AsyncClient:
    # follow_redirects=True on the client: the fetchers must refuse to follow regardless.
    return httpx.AsyncClient(transport=httpx.MockTransport(handler), follow_redirects=True)


def _redirect(request: httpx.Request) -> httpx.Response:
    if request.url.host == "elsewhere.example":
        return httpx.Response(200, text='{"data": [{"date": "01-01-2026", "nav": "1"}]}')
    return httpx.Response(302, headers={"Location": "https://elsewhere.example/x"})


@pytest.mark.asyncio
async def test_navall_is_read_and_capped(monkeypatch):
    async with _client(lambda _r: httpx.Response(200, text="abc")) as client:
        assert await mf_amfi.fetch_navall(client) == "abc"
        monkeypatch.setattr(mf_amfi, "MAX_NAVALL_BYTES", 2)
        with pytest.raises(ValueError, match="larger"):
            await mf_amfi.fetch_navall(client)


@pytest.mark.asyncio
async def test_navall_redirects_are_not_followed():
    async with _client(_redirect) as client:
        with pytest.raises(httpx.HTTPStatusError):
            await mf_amfi.fetch_navall(client)


@pytest.mark.asyncio
async def test_an_oversized_or_redirected_history_counts_as_a_failed_fetch(monkeypatch):
    async with _client(_redirect) as client:
        assert await mf_mfapi.fetch_history(1, client) is None
    monkeypatch.setattr(mf_mfapi, "MAX_HISTORY_BYTES", 8)
    async with _client(lambda _r: httpx.Response(200, text='{"data": []}')) as client:
        assert await mf_mfapi.fetch_history(1, client) is None


@pytest.mark.asyncio
async def test_ter_redirects_are_not_followed():
    async with _client(_redirect) as client:
        with pytest.raises(httpx.HTTPStatusError):
            await mf_ter.fetch_ter_csv(client)
