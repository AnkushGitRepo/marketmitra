import pytest

from app.db.migration_guard import require_local_or_allowed

LOCAL = [
    "postgresql+asyncpg://localhost/marketmitra_fundamentals",
    "postgresql+asyncpg://postgres:pw@127.0.0.1:5432/tests",
    "postgresql+asyncpg://postgres@[::1]:5432/tests",
    "postgresql+asyncpg:///tests?host=/tmp",
]
REMOTE = [
    "postgresql+asyncpg://user:secret@ep-cool-1.us-east-1.aws.neon.tech/db",
    "postgresql+asyncpg:///db?host=db.example.com",
]


@pytest.mark.parametrize("url", LOCAL)
def test_a_local_database_migrates_without_a_flag(url: str) -> None:
    require_local_or_allowed(url, {})


@pytest.mark.parametrize("url", REMOTE)
def test_a_remote_database_needs_the_flag_and_the_error_holds_no_password(url: str) -> None:
    with pytest.raises(SystemExit) as refused:
        require_local_or_allowed(url, {})
    assert "ALLOW_REMOTE_MIGRATION=1" in str(refused.value)
    assert "secret" not in str(refused.value)
    require_local_or_allowed(url, {"ALLOW_REMOTE_MIGRATION": "1"})
