"""Applies the Alembic migrations to the production database (#1095). Maintainer only.

The database URL is read from the secret the data service itself uses, never from an env file or the shell, and is
never printed. With --ask it is typed in instead, hidden, for a database of your own. Without --confirm-host nothing is changed: it names the database and shows its current revision.

  python scripts/migrate_production.py                      # which database, and its revision
  python scripts/migrate_production.py --confirm-host=HOST  # upgrade it to head
  python scripts/migrate_production.py --ask                # type the URL; add --confirm-host=HOST to upgrade
"""

import argparse
import getpass
import os
import subprocess
import sys
from collections.abc import Callable, Mapping
from pathlib import Path
from urllib.parse import SplitResult, unquote, urlsplit, urlunsplit

SERVICE_DIR = Path(__file__).resolve().parents[1]
SECRET_COMMAND = (
    "gcloud", "secrets", "versions", "access", "latest",
    "--secret=fundamentals-database-url", "--project", "marketmitra-data-6292",
)  # fmt: skip
SCHEMES = ("postgres", "postgresql", "postgresql+asyncpg")
# Neon names its pooled endpoint like the direct one plus this. Migrations use the direct one.
POOLER = "-pooler."

Runner = Callable[..., subprocess.CompletedProcess]


def _parse(raw: str) -> SplitResult | None:
    """The parts of a Postgres URL with a host and a database, pointed at the direct endpoint; otherwise None."""
    try:
        parts = urlsplit(raw.strip())
        if parts.scheme not in SCHEMES or not parts.hostname or not parts.path.strip("/") or "@" in parts.path:
            return None
    except ValueError:
        return None
    return parts._replace(netloc=parts.netloc.replace(POOLER, "."))


def _redact(text: str, url: str, password: str | None) -> str:
    secrets = [url, *([password, unquote(password)] if password else [])]
    for secret in secrets:
        text = text.replace(secret, "***")
    return text


def _read_secret(runner: Runner) -> str:
    """The data service's database URL, or an empty string when it cannot be read."""
    secret = runner(list(SECRET_COMMAND), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, check=False)
    return secret.stdout if secret.returncode == 0 else ""


def run(
    confirm_host: str | None,
    environ: Mapping[str, str],
    runner: Runner = subprocess.run,
    ask: Callable[[str], str] | None = None,
) -> int:
    parts = _parse(ask("database URL (not shown): ") if ask else _read_secret(runner))
    if parts is None:
        hint = "Is it a postgresql:// URL with a host and a database?" if ask else "Is gcloud signed in?"
        print(f"STOPPED: could not read a database URL. {hint} Nothing was changed.")
        return 1

    host, url = parts.hostname, urlunsplit(parts)
    print(f"database: {parts.path.strip('/')} on {host}")
    if confirm_host is not None and confirm_host != host:
        print('REFUSED, nothing was changed: --confirm-host is not the host on the "database:" line above.')
        return 1

    env = {**environ, "DATABASE_URL": url, "ALLOW_REMOTE_MIGRATION": "1"}
    steps = [["current"]] if confirm_host is None else [["upgrade", "head"], ["current"]]
    for step in steps:
        done = runner(
            [sys.executable, "-m", "alembic", *step],
            cwd=SERVICE_DIR, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False,
        )  # fmt: skip
        print(_redact(done.stdout, url, parts.password), end="")
        if done.returncode != 0:
            print(f"STOPPED: alembic {step[0]} failed.")
            return 1
    if confirm_host is None:
        print(f"Nothing was changed. To upgrade this database: --confirm-host={host}")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--confirm-host", help="the database host, as a run without this option prints it")
    parser.add_argument("--ask", action="store_true", help="type the database URL instead of reading the secret")
    args = parser.parse_args()
    sys.exit(run(args.confirm_host, os.environ, ask=getpass.getpass if args.ask else None))


if __name__ == "__main__":
    main()
