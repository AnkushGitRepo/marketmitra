"""Offline tests for the fair-use rate limiter (ADR 0019). No network: the
Upstash REST call is monkeypatched.
"""

import httpx
import pytest
from starlette.datastructures import Headers

from app import rate_limit
from app.config import Settings


def _settings(**over) -> Settings:
    base = {
        "upstash_redis_rest_url": "https://fake.upstash.io",
        "upstash_redis_rest_token": "tok",
        "rate_limit_per_minute": 5,
    }
    base.update(over)
    return Settings(**base)


class _FakeResp:
    def __init__(self, count: int):
        self._count = count

    def raise_for_status(self) -> None:
        pass

    def json(self):
        return [{"result": self._count}, {"result": 1}]


def _patch_post(monkeypatch, behaviour):
    async def fake_post(self, url, **kwargs):
        return behaviour(url, kwargs)

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)


@pytest.mark.asyncio
async def test_passthrough_when_not_configured():
    s = _settings(upstash_redis_rest_url="", upstash_redis_rest_token="")
    assert rate_limit.is_enabled(s) is False
    r = await rate_limit.check_rate_limit("1.2.3.4", s)
    assert r.allowed is True


@pytest.mark.asyncio
async def test_allows_under_the_limit(monkeypatch):
    _patch_post(monkeypatch, lambda url, kw: _FakeResp(3))
    r = await rate_limit.check_rate_limit("1.2.3.4", _settings())
    assert r.allowed is True
    assert r.limit == 5
    assert r.remaining == 2


@pytest.mark.asyncio
async def test_blocks_over_the_limit(monkeypatch):
    _patch_post(monkeypatch, lambda url, kw: _FakeResp(6))
    r = await rate_limit.check_rate_limit("1.2.3.4", _settings())
    assert r.allowed is False
    assert r.remaining == 0
    assert 0 < r.retry_after <= 60


@pytest.mark.asyncio
async def test_fails_open_on_transport_error(monkeypatch):
    def boom(url, kw):
        raise httpx.ConnectError("upstash unreachable")

    _patch_post(monkeypatch, boom)
    r = await rate_limit.check_rate_limit("1.2.3.4", _settings())
    assert r.allowed is True


@pytest.mark.asyncio
async def test_pipeline_key_is_per_ip_and_window(monkeypatch):
    seen: dict = {}

    def capture(url, kw):
        seen["url"] = url
        seen["body"] = kw.get("json")
        return _FakeResp(1)

    _patch_post(monkeypatch, capture)
    await rate_limit.check_rate_limit("9.9.9.9", _settings())
    assert seen["url"].endswith("/pipeline")
    incr_cmd = seen["body"][0]
    assert incr_cmd[0] == "INCR"
    assert incr_cmd[1].startswith("mmf:rl:9.9.9.9:")


def test_client_ip_prefers_forwarded_first_hop(monkeypatch):
    monkeypatch.delenv("K_SERVICE", raising=False)
    assert rate_limit.client_ip({"x-forwarded-for": "5.5.5.5, 10.0.0.1"}, "127.0.0.1") == "5.5.5.5"
    assert rate_limit.client_ip({}, "127.0.0.1") == "127.0.0.1"
    assert rate_limit.client_ip({}, None) == "unknown-ip"


@pytest.mark.parametrize("header", ["x-vercel-forwarded-for", "x-real-ip"])
def test_cloud_run_ignores_vercel_headers_a_caller_can_forge(monkeypatch, header):
    monkeypatch.setenv("K_SERVICE", "svc")
    headers = {header: "6.6.6.6", "x-forwarded-for": "5.5.5.5, 203.0.113.9"}
    assert rate_limit.client_ip(headers, "127.0.0.1") == "203.0.113.9"
    assert rate_limit.client_ip({header: "6.6.6.6"}, "127.0.0.1") == "127.0.0.1"


def test_cloud_run_reads_the_last_hop_across_repeated_header_lines(monkeypatch):
    monkeypatch.setenv("K_SERVICE", "svc")
    headers = Headers(raw=[(b"x-forwarded-for", b"6.6.6.6"), (b"x-forwarded-for", b"203.0.113.9")])
    assert rate_limit.client_ip(headers, "127.0.0.1") == "203.0.113.9"


@pytest.mark.parametrize("header", ["x-vercel-forwarded-for", "x-real-ip"])
def test_off_cloud_run_platform_headers_still_win(monkeypatch, header):
    monkeypatch.delenv("K_SERVICE", raising=False)
    headers = {header: "7.7.7.7", "x-forwarded-for": "5.5.5.5"}
    assert rate_limit.client_ip(headers, "127.0.0.1") == "7.7.7.7"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("ip", "bucket"),
    [
        ("2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"),
        ("2001:0DB8:0001:0002::1", "2001:db8:1:2::/64"),
        ("2001:db8::1", "2001:db8:0:0::/64"),
        ("fe80::1%eth0", "fe80:0:0:0::/64"),
        ("::ffff:9.9.9.9", "9.9.9.9"),
        ("::ffff:909:909", "9.9.9.9"),
        ("9.9.9.9", "9.9.9.9"),
        ("not:an:address", "not:an:address"),
        ("unknown-ip", "unknown-ip"),
    ],
)
async def test_keys_an_ipv6_caller_by_its_64(monkeypatch, ip, bucket):
    seen: list[str] = []

    def behaviour(url, kwargs):
        seen.append(kwargs["json"][0][1])
        return _FakeResp(1)

    _patch_post(monkeypatch, behaviour)
    await rate_limit.check_rate_limit(ip, _settings())
    assert seen[0].rsplit(":", 1)[0] == f"mmf:rl:{bucket}"


def test_is_trusted_app_request_requires_configured_matching_secret():
    unset = _settings(app_rate_limit_secret="")
    assert rate_limit.is_trusted_app_request({rate_limit.APP_KEY_HEADER: "abc"}, unset) is False

    configured = _settings(app_rate_limit_secret="s3cret")
    assert rate_limit.is_trusted_app_request({}, configured) is False
    assert rate_limit.is_trusted_app_request({rate_limit.APP_KEY_HEADER: "wrong"}, configured) is False
    assert rate_limit.is_trusted_app_request({rate_limit.APP_KEY_HEADER: "s3cret"}, configured) is True


@pytest.mark.asyncio
async def test_trusted_app_uses_separate_bucket_and_higher_limit(monkeypatch):
    seen: list[str] = []

    def behaviour(url, kwargs):
        seen.append(kwargs["json"][0][1])
        return _FakeResp(10)

    _patch_post(monkeypatch, behaviour)
    s = _settings(rate_limit_per_minute=5, app_rate_limit_per_minute=25, app_rate_limit_secret="s3cret")
    r = await rate_limit.check_rate_limit("203.0.113.5", s, trusted_app=True)
    assert seen[0].startswith("mmf:rl:app:")
    assert r.allowed is True
    assert r.limit == 25
    assert r.remaining == 15
