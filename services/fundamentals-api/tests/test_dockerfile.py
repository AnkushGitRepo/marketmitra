"""The Cloud Run image runs as an unprivileged user, which still needs a home directory (#932)."""

from pathlib import Path

DOCKERFILE = Path(__file__).resolve().parents[1] / "Dockerfile"


def test_the_runtime_user_has_a_home_directory():
    """yfinance keeps its timezone and cookie caches under `$HOME/.cache`; `useradd --system` alone makes no home."""
    text = DOCKERFILE.read_text(encoding="utf-8")
    useradd = next(line for line in text.splitlines() if line.startswith("RUN useradd"))
    assert "--create-home" in useradd.split("&&")[0]
    assert "USER appuser" in text
