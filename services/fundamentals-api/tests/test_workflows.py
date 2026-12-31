"""The data workflows send an ingest token, so they must never guess where to send it (#767)."""

import re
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


def test_ci_runs_every_real_sql_suite():
    """A suite that is skipped everywhere rots: each one's database variable must be set in CI (#691)."""
    ci = (WORKFLOWS / "ci.yml").read_text(encoding="utf-8")
    names = set()
    for path in Path(__file__).parent.glob("test_*_db.py"):
        names.update(re.findall(r'environ\.get\("(\w+_TEST_DATABASE_URL)"\)', path.read_text(encoding="utf-8")))
    assert names, "expected real-SQL test files"
    assert all(f"{name}: " in ci for name in names), names
    assert "alembic upgrade head" in ci


def test_the_fund_refresh_workflow_pins_its_actions_to_commits():
    text = (WORKFLOWS / "refresh-funds.yml").read_text(encoding="utf-8")
    uses = re.findall(r"uses:\s*(\S+)", text)
    assert uses and all(re.fullmatch(r"[\w./-]+@[0-9a-f]{40}", u) for u in uses), uses


@pytest.mark.parametrize(
    ("workflow", "requirements", "packages"),
    [
        ("refresh-funds.yml", "requirements-refresh.txt", ["httpx"]),
        ("refresh-screener.yml", "requirements-screener.txt", ["httpx", "scrapling", "lxml", "pydantic"]),
        ("refresh-ipos.yml", "requirements-ipos.txt", ["playwright", "httpx", "scrapling", "lxml"]),
        ("refresh-stock-sips.yml", "requirements-stock-sips.txt", ["httpx", "yfinance", "pandas"]),
    ],
)
def test_a_job_with_an_ingest_token_installs_only_hashed_dependencies(workflow, requirements, packages):
    """What such a job installs is fixed file by file (#691, #1090)."""
    text = (WORKFLOWS / workflow).read_text(encoding="utf-8")
    installs = [line.strip().removeprefix("run: ") for line in text.splitlines() if "pip install" in line]
    assert installs == [f"pip install --quiet --require-hashes -r {requirements}"]

    pins = (WORKFLOWS.parents[1] / "services" / "fundamentals-api" / requirements).read_text(encoding="utf-8")
    for name in packages:
        assert re.search(rf"^{name}==[^\n]*\\\n\s+--hash=sha256:[0-9a-f]{{64}}", pins, re.MULTILINE), name
