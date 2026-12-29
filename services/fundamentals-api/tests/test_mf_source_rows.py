"""One bad upstream line must not get a whole ingest batch refused (#691)."""

from datetime import UTC, date, datetime, timedelta

from app.ingestion.mf_amfi import parse_navall
from app.ingestion.mf_mfapi import MAX_POINTS, parse_history
from app.ingestion.mf_ter import parse_ter_csv

_TOMORROW_PLUS = datetime.now(tz=UTC).date() + timedelta(days=400)


def _navall(nav: str, day: str, code: str = "100001") -> str:
    return f"House Mutual Fund\n{code};-;-;Alpha Fund;Direct;Growth;{nav};{day}\n"


def test_a_future_date_drops_the_figure_and_its_date():
    (row,) = parse_navall(_navall("10.5", _TOMORROW_PLUS.strftime("%d-%b-%Y")))
    assert row.nav is None and row.nav_date is None


def test_a_nav_the_column_cannot_hold_is_dropped():
    for bad in ("1e13", "Infinity", "NaN", "-4"):
        (row,) = parse_navall(_navall(bad, "01-Jan-2026"))
        assert row.nav is None and row.nav_date is None, bad


def test_a_good_line_is_kept_and_na_keeps_its_date():
    (row,) = parse_navall(_navall("10.5", "01-Jan-2026"))
    assert float(row.nav) == 10.5 and row.nav_date == date(2026, 1, 1)
    (row,) = parse_navall(_navall("N.A.", "01-Jan-2026"))
    assert row.nav is None and row.nav_date == date(2026, 1, 1)


def test_a_scheme_code_too_large_for_the_database_is_skipped():
    assert parse_navall(_navall("10.5", "01-Jan-2026", code="99999999999")) == []


def _item(day: date, nav: str) -> dict:
    return {"date": day.strftime("%d-%m-%Y"), "nav": nav}


def test_history_drops_points_the_service_would_refuse():
    data = [
        _item(date(2026, 1, 1), "10"),
        _item(date(2026, 1, 2), "inf"),
        _item(date(2026, 1, 3), "nan"),
        _item(date(2026, 1, 4), "1e13"),
        _item(_TOMORROW_PLUS, "11"),
    ]
    assert parse_history({"data": data}) == [(date(2026, 1, 1), 10.0)]


def test_history_keeps_only_the_newest_points_the_service_accepts():
    start = date(1900, 1, 1)
    data = [_item(start + timedelta(days=i), "10") for i in range(MAX_POINTS + 5)]
    points = parse_history({"data": data})
    assert len(points) == MAX_POINTS and points[0][0] == start + timedelta(days=5)


def test_a_ter_row_with_an_overlong_name_is_skipped():
    header = "Scheme Name,Regular Plan - Total TER (%),Direct Plan - Total TER (%)\n"
    rows, stats = parse_ter_csv(header + f"{'x' * 301},1.0,0.5\nAlpha Fund,1.0,0.5\n")
    assert [r.name for r in rows] == ["Alpha Fund"] and stats["skipped"] == 1
