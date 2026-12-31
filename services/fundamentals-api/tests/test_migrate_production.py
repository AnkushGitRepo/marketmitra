"""The production migration script (#1095): the URL comes from the secret only, the host is confirmed, nothing secret is printed."""

import os
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import migrate_production as migrate

SECRET = "postgresql://owner:s3cr3t-pw@ep-one-two-pooler.region.aws.neon.tech/neondb?sslmode=require"
HOST = "ep-one-two.region.aws.neon.tech"


class Runner:
    """Stands in for subprocess.run: answers the secret read and records every command."""

    def __init__(self, secret=SECRET, gcloud_code=0, alembic_code=0, alembic_output="f2a6c8d41b95 (head)\n"):
        self.secret, self.gcloud_code = secret, gcloud_code
        self.alembic_code, self.alembic_output = alembic_code, alembic_output
        self.calls = []

    def __call__(self, command, **options):
        self.calls.append((command, options))
        if command[0] == "gcloud":
            return subprocess.CompletedProcess(command, self.gcloud_code, stdout=self.secret)
        return subprocess.CompletedProcess(command, self.alembic_code, stdout=self.alembic_output)

    @property
    def alembic(self):
        return [(command[3:], options) for command, options in self.calls if command[0] != "gcloud"]


def test_without_confirmation_it_names_the_database_and_only_reads(capsys):
    runner = Runner()

    assert migrate.run(None, {"PATH": "/bin"}, runner) == 0

    assert f"database: neondb on {HOST}" in capsys.readouterr().out
    assert [command[-1] for command, _ in runner.alembic] == ["current"]


def test_the_confirmed_host_upgrades_that_database(capsys):
    runner = Runner()

    assert migrate.run(HOST, {"DATABASE_URL": "postgresql://localhost/local"}, runner) == 0

    assert [command for command, _ in runner.alembic] == [["upgrade", "head"], ["current"]]
    for _, options in runner.alembic:
        # The secret's database, never one left in the shell.
        assert options["env"]["DATABASE_URL"] == f"postgresql://owner:s3cr3t-pw@{HOST}/neondb?sslmode=require"
        assert options["env"]["ALLOW_REMOTE_MIGRATION"] == "1"


def test_another_host_is_refused_before_anything_runs(capsys):
    runner = Runner()

    assert migrate.run("localhost", {}, runner) == 1

    assert runner.alembic == []
    assert "REFUSED" in capsys.readouterr().out


def test_the_secret_is_read_with_stderr_discarded():
    runner = Runner()

    migrate.run(None, {}, runner)

    command, options = runner.calls[0]
    assert command[:4] == ["gcloud", "secrets", "versions", "access"]
    assert options["stderr"] is subprocess.DEVNULL


@pytest.mark.parametrize("secret", ["", "not a url s3cr3t-pw", "mysql://u:s3cr3t-pw@host/db", "postgresql:///neondb"])
def test_an_unusable_secret_stops_without_printing_it(secret, capsys):
    runner = Runner(secret=secret)

    assert migrate.run(HOST, {}, runner) == 1

    assert runner.alembic == []
    assert "s3cr3t-pw" not in capsys.readouterr().out


def test_a_failed_secret_read_runs_nothing(capsys):
    runner = Runner(gcloud_code=1)

    assert migrate.run(HOST, {}, runner) == 1

    assert runner.alembic == []


def test_alembic_output_is_printed_without_the_url_or_password(capsys):
    failure = f"error: postgresql://owner:s3cr3t-pw@{HOST}/neondb refused; password 's3cr3t-pw'\n"
    runner = Runner(alembic_code=1, alembic_output=failure)

    assert migrate.run(HOST, {}, runner) == 1

    out = capsys.readouterr().out
    assert "s3cr3t-pw" not in out
    assert "refused" in out
    assert len(runner.alembic) == 1


def test_a_typed_url_replaces_the_secret_read(capsys):
    runner = Runner()

    assert migrate.run(HOST, {}, runner, ask=lambda _prompt: SECRET) == 0

    assert [command[0] for command, _ in runner.calls if command[0] == "gcloud"] == []
    assert "s3cr3t-pw" not in capsys.readouterr().out


def test_a_password_with_a_bare_slash_is_not_read_as_part_of_the_address():
    """urlsplit would take part of the password for the path and print it on the database line."""
    assert migrate._parse("postgresql://u:ab/cd@ep-x.neon.tech/db") is None
