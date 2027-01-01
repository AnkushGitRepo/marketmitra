from __future__ import annotations

from datetime import date

from app.services.mf_ingest import _should_stamp_history


def test_stamps_when_points_were_inserted() -> None:
    today = date(2027, 1, 1)
    assert _should_stamp_history(10, date(2015, 1, 1), today) is True
    assert _should_stamp_history(1, None, today) is True


def test_refuses_to_stamp_empty_reply_for_fund_older_than_a_year() -> None:
    today = date(2027, 1, 1)
    assert _should_stamp_history(0, date(2025, 12, 31), today) is False
    assert _should_stamp_history(0, date(2020, 6, 15), today) is False


def test_stamps_empty_reply_for_new_fund_or_unknown_launch_date() -> None:
    today = date(2027, 1, 1)
    assert _should_stamp_history(0, date(2026, 6, 1), today) is True
    assert _should_stamp_history(0, date(2026, 1, 1), today) is True
    assert _should_stamp_history(0, None, today) is True
