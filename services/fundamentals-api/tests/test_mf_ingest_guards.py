"""Offline guards for the mutual fund ingest path (#689): a corrupt upstream file must not wipe stored data.

No network and no real database: a recording session stands in for AsyncSession.
"""

from contextlib import asynccontextmanager
from datetime import date, timedelta

import pytest
from pydantic import ValidationError

from app.api.routes.funds import SchemeIn, SchemesIngestIn
from app.ingestion.mf_ter import TerRow
from app.services import mf_ingest


def _scheme(code: int, nav_date: date | None) -> dict:
    return {
        "scheme_code": code,
        "name": f"Fund {code}",
        "base_name": f"Fund {code}",
        "fund_house": "House",
        "scheme_type": "Open Ended",
        "category": "Equity",
        "plan": "direct",
        "option": "growth",
        "latest_nav": 10.0,
        "latest_nav_date": nav_date,
    }


def test_a_future_nav_date_is_refused_at_the_boundary():
    far = date.today() + timedelta(days=400)
    with pytest.raises(ValidationError):
        SchemeIn(**_scheme(100001, far))
    with pytest.raises(ValidationError):
        SchemesIngestIn(rows=[], as_of=far)


def test_today_and_the_recent_past_are_accepted():
    assert SchemeIn(**_scheme(100001, date.today())).latest_nav_date == date.today()
    assert SchemesIngestIn(rows=[], as_of=date.today() - timedelta(days=3)).as_of is not None


class _Result:
    def __init__(self, scalar=0, rows=None, rowcount=0):
        self._scalar, self._rows, self.rowcount = scalar, rows or [], rowcount

    def scalar_one(self):
        return self._scalar

    def all(self):
        return self._rows


class _Session:
    """Answers the active-scheme count; records whether the deactivating UPDATE ran."""

    def __init__(self, active: int, would_deactivate: int):
        self.updates: list[str] = []
        self._dormant = would_deactivate
        self._counts = [
            active,
            would_deactivate,
        ]  # the service asks for all active, then for the dormant ones

    async def execute(self, statement):
        text = str(statement)
        if text.upper().startswith("UPDATE"):
            self.updates.append(text)
            return _Result(rowcount=self._dormant)
        if "count(" in text.lower():
            return _Result(scalar=self._counts.pop(0))
        return _Result()

    async def commit(self):
        return None


@pytest.mark.asyncio
async def test_a_sweep_that_would_deactivate_most_schemes_is_refused():
    session = _Session(active=14000, would_deactivate=13000)
    out = await mf_ingest.ingest_schemes(
        session, [_scheme(100001, date.today())], as_of=date.today()
    )
    assert out["sweep_refused"] is True
    assert out["deactivated"] == 0
    assert session.updates == []


@pytest.mark.asyncio
async def test_a_normal_sweep_still_runs():
    session = _Session(active=14000, would_deactivate=40)
    out = await mf_ingest.ingest_schemes(
        session, [_scheme(100001, date.today())], as_of=date.today()
    )
    assert out.get("sweep_refused") is not True
    assert out["deactivated"] == 40


class _TerSession:
    def __init__(self):
        self.statements: list[str] = []

    async def execute(self, statement):
        self.statements.append(str(statement))
        return _Result()

    async def commit(self):
        return None


@pytest.mark.asyncio
async def test_ter_that_matches_no_scheme_does_not_clear_the_stored_ratios():
    rows = [
        TerRow(name=f"Nonexistent Fund {i}", regular=1.5, direct=0.5)
        for i in range(mf_ingest.MIN_TER_ROWS)
    ]
    session = _TerSession()
    out = await mf_ingest.ingest_ter(session, rows, date.today())
    assert "error" in out
    assert not any(s.upper().startswith("UPDATE") for s in session.statements)


class _MetricsSession:
    def __init__(self, series_by_code):
        self._series, self._current, self.fail_upsert = series_by_code, None, False

    async def execute(self, statement):
        text = str(statement)
        if text.upper().startswith("SELECT"):
            code = next(iter(statement.compile().params.values()))
            return _Result(rows=self._series.get(code, []))
        if self.fail_upsert:
            raise RuntimeError("numeric overflow")
        return _Result()

    @asynccontextmanager
    async def begin_nested(self):
        yield

    async def commit(self):
        return None


@pytest.mark.asyncio
async def test_metric_failures_and_skips_are_counted_not_hidden():
    day = date(2026, 1, 1)
    series = {1: [(day + timedelta(days=i), 10.0 + i * 0.01) for i in range(30)], 2: [(day, 10.0)]}
    session = _MetricsSession(series)
    ok = await mf_ingest.recompute_metrics(session, [1, 2])
    assert ok["computed"] == 1 and ok["skipped"] == 1 and ok["failed"] == 0

    session.fail_upsert = True
    bad = await mf_ingest.recompute_metrics(session, [1])
    assert bad["computed"] == 0 and bad["failed"] == 1


class _CapturingSession(_Session):
    """Like _Session, but keeps the INSERT statements so the ON CONFLICT clause can be read."""

    def __init__(self):
        super().__init__(active=14000, would_deactivate=0)
        self.inserts = []

    async def execute(self, statement):
        if str(statement).upper().startswith("INSERT INTO MF_SCHEMES"):
            self.inserts.append(statement)
            return _Result()
        return await super().execute(statement)


@pytest.mark.asyncio
async def test_an_na_nav_keeps_the_stored_nav_instead_of_wiping_it():
    """AMFI prints "N.A." for a day with no price: the scheme keeps its last known NAV, date and status."""
    from sqlalchemy.dialects import postgresql

    session = _CapturingSession()
    await mf_ingest.ingest_schemes(session, [_scheme(100001, date.today())], as_of=date.today())
    (stmt,) = session.inserts
    sql = str(stmt.compile(dialect=postgresql.dialect())).replace("\n", " ")
    update_part = sql.split("DO UPDATE SET", 1)[1]
    assert "latest_nav=coalesce(excluded.latest_nav, mf_schemes.latest_nav)" in update_part.replace(" =", "=").replace("= ", "=")
    assert "latest_nav_date=coalesce(excluded.latest_nav_date, mf_schemes.latest_nav_date)" in update_part.replace(" =", "=").replace("= ", "=")
    assert "CASE WHEN (excluded.latest_nav IS NOT NULL)" in update_part


def test_an_absurd_nav_is_refused_at_the_boundary():
    with pytest.raises(ValidationError):
        SchemeIn(**{**_scheme(100001, date.today()), "latest_nav": 1e13})


class _TerWriteSession:
    """One active scheme to match; records the compiled factsheet statements."""

    def __init__(self):
        self.statements: list[str] = []

    async def execute(self, statement):
        from sqlalchemy.dialects import postgresql

        self.statements.append(str(statement.compile(dialect=postgresql.dialect())))
        return _Result(rows=[(100001, "Alpha Fund", "House", "direct", "growth", None)])

    async def commit(self):
        return None


@pytest.mark.asyncio
async def test_ter_without_a_file_date_keeps_the_stored_date_only_for_an_unchanged_ratio():
    rows = [TerRow(name="Alpha Fund", regular=None, direct=0.5)] * mf_ingest.MIN_TER_ROWS
    session = _TerWriteSession()
    out = await mf_ingest.ingest_ter(session, rows, None)
    assert out["as_of"] is None
    upsert = next(s for s in session.statements if "INSERT INTO mf_factsheet" in s)
    assert "as_of = CASE WHEN (mf_factsheet.expense_ratio = excluded.expense_ratio) THEN mf_factsheet.as_of" in upsert


class _TerCountSession:
    """`matched` active schemes to match, and `stored` of them already carrying a ratio from this source."""

    def __init__(self, matched: int, stored: int):
        self.writes: list[str] = []
        self._schemes = [(i, f"Fund {i}", "House", "direct", "growth", None) for i in range(matched)]
        self._stored = stored

    async def execute(self, statement):
        text = str(statement).upper()
        if not text.startswith("SELECT"):
            self.writes.append(text)
            return _Result()
        return _Result(scalar=self._stored) if "COUNT(" in text else _Result(rows=self._schemes)

    async def commit(self):
        return None


def _ter_file(matched: int) -> list[TerRow]:
    rows = [TerRow(f"Fund {i}", None, 0.5) for i in range(matched)]
    return rows + [TerRow(f"Unknown {i}", 1.0, 0.5) for i in range(mf_ingest.MIN_TER_ROWS)]


@pytest.mark.asyncio
async def test_a_ter_file_that_matches_far_fewer_schemes_than_before_is_refused():
    session = _TerCountSession(matched=690, stored=1000)
    out = await mf_ingest.ingest_ter(session, _ter_file(690), date.today())
    assert "refusing" in out["error"] and out["previous_schemes"] == 1000
    assert session.writes == []


@pytest.mark.parametrize(("matched", "stored"), [(700, 1000), (1200, 1000), (3, 50)])
@pytest.mark.asyncio
async def test_a_small_drop_or_a_young_catalogue_still_loads(matched: int, stored: int):
    session = _TerCountSession(matched=matched, stored=stored)
    out = await mf_ingest.ingest_ter(session, _ter_file(matched), date.today())
    assert "error" not in out and out["schemes_filled"] == matched
    assert any(w.startswith("UPDATE") for w in session.writes)
