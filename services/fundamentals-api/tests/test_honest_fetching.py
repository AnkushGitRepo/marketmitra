"""Guards for two maintainer decisions (ADR 0126): no fetch of the NSE website, which refuses the service, and no request
that claims to be a browser."""

from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SOURCES = sorted([*(ROOT / "app").rglob("*.py"), *(ROOT / "scripts").rglob("*.py")])


@pytest.mark.parametrize("marker", ["www.nseindia", "nsepython", "Mozilla"])
def test_no_source_file_mentions(marker):
    assert [str(p.relative_to(ROOT)) for p in SOURCES if marker in p.read_text(encoding="utf-8")] == []


@pytest.mark.parametrize("manifest", ["requirements.txt", "pyproject.toml"])
def test_nsepython_is_not_installed(manifest):
    assert "nsepython" not in (ROOT / manifest).read_text(encoding="utf-8")


def test_the_client_name_says_who_is_asking():
    from app.ingestion.client_name import USER_AGENT

    assert USER_AGENT == "MarketMitra/2 (+https://github.com/AnkushGitRepo/marketmitra)"
