"""The data workflows send an ingest token, so they must never guess where to send it (#767)."""

from pathlib import Path

import pytest

WORKFLOWS = Path(__file__).resolve().parents[3] / ".github" / "workflows"


@pytest.mark.parametrize("name", ["refresh-funds.yml", "refresh-ipos.yml", "refresh-screener.yml"])
def test_data_service_url_has_no_fallback_and_a_missing_one_fails_the_run(name):
    text = (WORKFLOWS / name).read_text(encoding="utf-8")
    assert "vercel.app" not in text
    assert "FUNDAMENTALS_API_URL: ${{ vars.FUNDAMENTALS_API_URL }}" in text
    assert 'if [ -z "$FUNDAMENTALS_API_URL" ]; then' in text
    assert "::error::FUNDAMENTALS_API_URL" in text
