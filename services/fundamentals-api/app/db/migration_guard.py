"""Stops `alembic upgrade` from reaching a database on another machine by accident: local env files can point at production."""

from collections.abc import Mapping
from urllib.parse import parse_qs, urlsplit

LOCAL_HOSTS = frozenset({"", "localhost", "127.0.0.1", "::1"})
OVERRIDE = "ALLOW_REMOTE_MIGRATION"


def require_local_or_allowed(database_url: str, environ: Mapping[str, str]) -> None:
    """Exits unless the database is on this machine or `ALLOW_REMOTE_MIGRATION=1` was set on purpose."""
    parts = urlsplit(database_url)
    host = parts.hostname or parse_qs(parts.query).get("host", [""])[0]
    # A path as host is a Unix socket on this machine.
    if host in LOCAL_HOSTS or host.startswith("/") or environ.get(OVERRIDE) == "1":
        return
    raise SystemExit(f"Refusing to migrate {host}: it is not this machine. To do it on purpose, set {OVERRIDE}=1.")
