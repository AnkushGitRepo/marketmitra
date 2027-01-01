"""Fair-use rate limiting for the public fundamentals API (Phase 9, ADR 0019).

Fixed-window counter per client IP, stored in Upstash Redis via its REST API
(`httpx` only — no `redis` dependency, works fine in a Vercel serverless
function). If the Upstash env vars are unset the limiter is a **no-op
pass-through**, so local dev and any self-host deployment are never
throttled.

The main Next.js app already rate-limits `/api/*` and the MCP endpoint; this
closes the one remaining path — hitting this service's public URL directly.
"""

from __future__ import annotations

import hmac
import ipaddress
import logging
import os
import time
from dataclasses import dataclass

import httpx

from app.config import Settings

logger = logging.getLogger(__name__)

APP_KEY_HEADER = "x-marketmitra-app-key"
_WINDOW_SECONDS = 60
# A little longer than the window so a key that's still being read against
# can't be evicted mid-window.
_KEY_TTL_SECONDS = 65


@dataclass(frozen=True)
class RateLimitResult:
    allowed: bool
    limit: int
    remaining: int
    retry_after: int  # seconds until the window rolls over


def is_enabled(settings: Settings) -> bool:
    return bool(settings.upstash_redis_rest_url and settings.upstash_redis_rest_token)


def _bucket(ip: str) -> str:
    """An IPv6 caller is given a whole /64 and can change the rest at will, so the budget is kept per /64.

    Same keys as ``ipKey`` in the app's ``src/lib/rateLimit.ts``. An IPv4-mapped address is its IPv4 address;
    anything that is not an IPv6 address (IPv4, malformed, ``unknown-ip``) is used as it is.
    """
    try:
        address = ipaddress.IPv6Address(ip.split("%")[0])
    except ValueError:
        return ip
    if address.ipv4_mapped:
        return str(address.ipv4_mapped)
    prefix = ":".join(f"{int(group, 16):x}" for group in address.exploded.split(":")[:4])
    return f"{prefix}::/64"


def is_trusted_app_request(headers: httpx.Headers | dict, settings: Settings) -> bool:
    """True when the request carries the matching shared app secret header (#995)."""
    expected = settings.app_rate_limit_secret.strip()
    if not expected:
        return False
    get = headers.get if hasattr(headers, "get") else (lambda _k: None)
    supplied = (get(APP_KEY_HEADER) or "").strip()
    if not supplied:
        return False
    return hmac.compare_digest(supplied, expected)


async def check_rate_limit(
    ip: str, settings: Settings, *, trusted_app: bool = False
) -> RateLimitResult:
    """Consume one unit of the budget for `ip` (or the app's own bucket when `trusted_app`).

    Fails **open**: any transport/store error returns `allowed=True` rather
    than taking the endpoint down.
    """
    limit = settings.app_rate_limit_per_minute if trusted_app else settings.rate_limit_per_minute
    if not is_enabled(settings):
        return RateLimitResult(True, limit, limit, 0)

    now = int(time.time())
    window = now // _WINDOW_SECONDS
    bucket = "app" if trusted_app else _bucket(ip)
    key = f"mmf:rl:{bucket}:{window}"
    reset_in = _WINDOW_SECONDS - (now % _WINDOW_SECONDS)

    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            resp = await client.post(
                f"{settings.upstash_redis_rest_url.rstrip('/')}/pipeline",
                headers={"Authorization": f"Bearer {settings.upstash_redis_rest_token}"},
                json=[["INCR", key], ["EXPIRE", key, str(_KEY_TTL_SECONDS), "NX"]],
            )
        resp.raise_for_status()
        count = int(resp.json()[0]["result"])
    except Exception as exc:  # noqa: BLE001 — deliberate fail-open
        logger.warning("rate-limit check failed, allowing request: %s", exc)
        return RateLimitResult(True, limit, limit, 0)

    remaining = max(0, limit - count)
    return RateLimitResult(count <= limit, limit, remaining, reset_in)


def client_ip(headers: httpx.Headers | dict, fallback: str | None) -> str:
    """The caller's IP for rate limiting.

    On Cloud Run (``K_SERVICE`` is set) only ``x-forwarded-for`` counts: Google's
    front end appends the real client IP to its END, and everything else,
    including ``x-vercel-forwarded-for`` and ``x-real-ip``, is whatever the caller
    sent. Without it the key is the socket peer.

    Elsewhere platform-set headers win: on Vercel ``x-vercel-forwarded-for`` /
    ``x-real-ip`` are written by the edge and can't be forged, whereas the *first*
    hop of ``x-forwarded-for`` is whatever the client sent. It is only a fallback,
    then the socket peer.
    """
    get = headers.get if hasattr(headers, "get") else (lambda _k: None)
    if os.environ.get("K_SERVICE"):
        # A repeated header arrives as separate lines and `get` returns only the first, so read them all.
        lines = headers.getlist("x-forwarded-for") if hasattr(headers, "getlist") else [get("x-forwarded-for") or ""]
        hops = _hops(",".join(lines))
        return hops[-1] if hops else fallback or "unknown-ip"
    for name in ("x-vercel-forwarded-for", "x-real-ip"):
        value = get(name)
        if value and value.strip():
            return value.split(",")[0].strip()
    hops = _hops(get("x-forwarded-for") or "")
    return hops[0] if hops else fallback or "unknown-ip"


def _hops(forwarded_for: str) -> list[str]:
    return [hop.strip() for hop in forwarded_for.split(",") if hop.strip()]
