"""A download that cannot exhaust memory or be sent somewhere else (#691)."""

from __future__ import annotations

import httpx


async def get_capped(client: httpx.AsyncClient, url: str, *, max_bytes: int, timeout: float) -> tuple[bytes, str]:
    """GET `url` and return (body, charset).

    Redirects are not followed, so a 3xx raises `httpx.HTTPStatusError` like any other bad status.
    Raises ValueError as soon as the decoded body passes `max_bytes`.
    """
    async with client.stream("GET", url, timeout=timeout, follow_redirects=False) as response:
        response.raise_for_status()
        body = bytearray()
        async for chunk in response.aiter_bytes():
            body.extend(chunk)
            if len(body) > max_bytes:
                raise ValueError(f"{url} is larger than expected; refusing to read it")
        return bytes(body), response.encoding or "utf-8"
