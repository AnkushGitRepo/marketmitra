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


def test_dispatch_inputs_reach_the_shell_only_through_env():
    """An input pasted into a `run:` script is executed as shell, next to the ingest token (#685)."""
    text = (WORKFLOWS / "refresh-screener.yml").read_text(encoding="utf-8")
    uses = [line.strip() for line in text.splitlines() if "github.event.inputs" in line]
    assert uses, "expected the workflow to read its inputs"
    assert all(line.startswith(("LIMIT: ${{", "FULL: ${{")) for line in uses), uses
