"""Stops `alembic upgrade` from reaching a database on another machine by accident: local env files can point at production."""

from collections.abc import Mapping
from urllib.parse import urlsplit

LOCAL_HOSTS = frozenset({"", "localhost", "127.0.0.1", "::1"})
OVERRIDE = "ALLOW_REMOTE_MIGRATION"


def require_local_or_allowed(database_url: str, environ: Mapping[str, str]) -> None:
    """Exits unless the database is on this machine or `ALLOW_REMOTE_MIGRATION=1` was set on purpose."""
    # The driver reads PGHOST when the URL names no host.
    host = urlsplit(database_url).hostname or environ.get("PGHOST", "")
    # A path as host is a Unix socket on this machine.
    if host in LOCAL_HOSTS or host.startswith("/") or environ.get(OVERRIDE) == "1":
        return
    raise SystemExit(f"Refusing to migrate {host}: it is not this machine. To do it on purpose, set {OVERRIDE}=1.")
