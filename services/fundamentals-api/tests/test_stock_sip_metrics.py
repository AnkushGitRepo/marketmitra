"""Unit tests for the pure Python whole-share Stock SIP analytics engine (issue #462)."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.services.stock_sip_metrics import (
    DEFAULT_MONTHLY_SIP,
    avg_daily_volume,
    compute_stock_sip_metrics,
    market_cap_tier,
    min_single_share_sip,
    rolling_3y_consistency,
    simulate_whole_share_sip,
)


def _daily_series(
    days: int,
    *,
    daily_rate: float = 0.0,
    start_price: float = 100.0,
    end: date = date(2026, 11, 17),
) -> list[tuple[date, float]]:
    """Generate a daily calendar-day compounding price series ending on `end`."""
    out: list[tuple[date, float]] = []
    price = start_price
    for i in range(days):
        d = end - timedelta(days=days - 1 - i)
        out.append((d, round(price, 6)))
        price *= 1.0 + daily_rate
    return out


class TestWholeShareSipSimulation:
    def test_whole_shares_and_cash_rollover(self) -> None:
        # Stock trades flat at ₹3,500 while SIP is ₹2,000/month for 1Y (₹24,000 total).
        # Cash rolls over every month until >= ₹3,500: buys floor(24000 / 3500) = 6 shares
        # costing ₹21,000 and leaves ₹3,000 uninvested cash in the wallet.
        end = date(2026, 11, 17)
        series = _daily_series(400, daily_rate=0.0, start_price=3500.0, end=end)
        res = simulate_whole_share_sip(series, years=1, monthly_amount=2000.0, as_of=end)

        assert res is not None
        assert res.total_invested == pytest.approx(24000.0)
        assert res.total_shares == 6
        assert res.residual_cash == pytest.approx(3000.0)
        assert res.corpus == pytest.approx(24000.0)
        assert res.xirr_percent == pytest.approx(0.0, abs=0.05)
        assert res.max_drawdown_percent == pytest.approx(0.0)

    def test_uninvested_cash_when_price_exceeds_total_budget(self) -> None:
        end = date(2026, 11, 17)
        series = _daily_series(400, daily_rate=0.0, start_price=90000.0, end=end)
        res = simulate_whole_share_sip(series, years=1, monthly_amount=5000.0, as_of=end)

        assert res is not None
        assert res.total_shares == 0
        assert res.residual_cash == pytest.approx(60000.0)
        assert res.corpus == pytest.approx(60000.0)
        assert res.max_drawdown_percent == pytest.approx(0.0)

    def test_rising_series_xirr_matches_annualized_growth(self) -> None:
        end = date(2026, 11, 17)
        daily = (1.12 ** (1.0 / 365.0)) - 1.0
        # Low share price keeps cash drag minimal so SIP XIRR tracks 12%/yr closely.
        series = _daily_series(1200, daily_rate=daily, start_price=10.0, end=end)
        res = simulate_whole_share_sip(series, years=3, monthly_amount=5000.0, as_of=end)

        assert res is not None
        assert res.total_invested == pytest.approx(180000.0)
        assert res.corpus > res.total_invested
        assert res.xirr_percent == pytest.approx(12.0, abs=0.8)
        assert res.max_drawdown_percent == pytest.approx(0.0)

    def test_midway_crash_records_negative_max_sip_drawdown(self) -> None:
        end = date(2026, 11, 17)
        total_days = 1900
        series: list[tuple[date, float]] = []
        for i in range(total_days):
            d = end - timedelta(days=total_days - 1 - i)
            if i < 1200:
                price = 50.0 + i * 0.05  # steady climb to 110
            elif i < 1450:
                price = 110.0 - (i - 1200) * 0.28  # crash ~63% down to 40
            else:
                price = 40.0 + (i - 1450) * 0.20  # strong recovery to ~130
            series.append((d, round(price, 4)))

        res = simulate_whole_share_sip(series, years=5, monthly_amount=DEFAULT_MONTHLY_SIP, as_of=end)
        assert res is not None
        assert res.max_drawdown_percent < -20.0
        assert res.max_drawdown_percent >= -100.0
        assert res.corpus > res.total_invested

    def test_insufficient_history_returns_none(self) -> None:
        series = _daily_series(300, daily_rate=0.0003, start_price=100.0)
        assert simulate_whole_share_sip(series, years=1) is None
        assert simulate_whole_share_sip([], years=1) is None


class TestRolling3YConsistency:
    def test_100_percent_when_all_windows_beat_benchmark(self) -> None:
        end = date(2026, 11, 17)
        stock = _daily_series(2200, daily_rate=(1.18 ** (1.0 / 365.0)) - 1.0, start_price=20.0, end=end)
        bench = _daily_series(2200, daily_rate=(1.10 ** (1.0 / 365.0)) - 1.0, start_price=10000.0, end=end)

        score = rolling_3y_consistency(stock, bench, monthly_amount=DEFAULT_MONTHLY_SIP)
        assert score == pytest.approx(100.0)

    def test_0_percent_when_all_windows_trail_benchmark(self) -> None:
        end = date(2026, 11, 17)
        stock = _daily_series(2200, daily_rate=(1.04 ** (1.0 / 365.0)) - 1.0, start_price=20.0, end=end)
        bench = _daily_series(2200, daily_rate=(1.14 ** (1.0 / 365.0)) - 1.0, start_price=10000.0, end=end)

        score = rolling_3y_consistency(stock, bench, monthly_amount=DEFAULT_MONTHLY_SIP)
        assert score == pytest.approx(0.0)

    def test_mixed_regimes_produce_intermediate_percentage(self) -> None:
        end = date(2026, 11, 17)
        total_days = 2400
        # First 4.5 years: stock surges faster than benchmark; last 2 years: flat/lagging.
        stock: list[tuple[date, float]] = []
        price = 20.0
        for i in range(total_days):
            d = end - timedelta(days=total_days - 1 - i)
            rate = (1.28 ** (1.0 / 365.0)) - 1.0 if i < 1500 else -0.0002
            stock.append((d, round(price, 4)))
            price *= 1.0 + rate
        bench = _daily_series(total_days, daily_rate=(1.12 ** (1.0 / 365.0)) - 1.0, start_price=10000.0, end=end)

        score = rolling_3y_consistency(stock, bench, monthly_amount=DEFAULT_MONTHLY_SIP)
        assert score is not None
        assert 0.0 < score < 100.0

    def test_fewer_than_12_rolling_windows_returns_none(self) -> None:
        end = date(2026, 11, 17)
        # 3Y + ~6 months = ~7 monthly 3Y windows (< 12 required)
        stock = _daily_series(1300, daily_rate=0.0005, start_price=20.0, end=end)
        bench = _daily_series(1300, daily_rate=0.0003, start_price=10000.0, end=end)
        assert rolling_3y_consistency(stock, bench) is None


class TestHelpers:
    def test_avg_daily_volume_uses_trailing_30_points(self) -> None:
        end = date(2026, 11, 17)
        vols = [(end - timedelta(days=49 - i), 1000.0 if i < 20 else 60000.0) for i in range(50)]
        assert avg_daily_volume(vols) == 60000
        assert avg_daily_volume([]) is None
        assert avg_daily_volume([(end, -10.0)]) is None

    def test_market_cap_tier_classification(self) -> None:
        assert market_cap_tier(None) is None
        assert market_cap_tier(0.0) is None
        assert market_cap_tier(20000.0) == "Large"
        assert market_cap_tier(150000.0) == "Large"
        assert market_cap_tier(5000.0) == "Mid"
        assert market_cap_tier(19999.9) == "Mid"
        assert market_cap_tier(4999.9) == "Small"

    def test_min_single_share_sip_floors_at_500(self) -> None:
        assert min_single_share_sip(None) is None
        assert min_single_share_sip(0.0) is None
        assert min_single_share_sip(185.4) == 500.0
        assert min_single_share_sip(3850.25) == 3850.25


class TestComputeStockSipMetrics:
    def test_computes_full_row_and_leaves_missing_10y_none(self) -> None:
        end = date(2026, 11, 17)
        days = 2000  # ~5.5 years: covers 1Y, 3Y, 5Y and >= 24 rolling 3Y windows; lacks 10Y
        stock = _daily_series(days, daily_rate=(1.16 ** (1.0 / 365.0)) - 1.0, start_price=50.0, end=end)
        bench = _daily_series(days, daily_rate=(1.10 ** (1.0 / 365.0)) - 1.0, start_price=12000.0, end=end)
        vols = [(d, 125000.0) for d, _ in stock]

        row = compute_stock_sip_metrics(
            symbol="TESTCO",
            company_name="Test Co Ltd",
            sector="IT",
            market_cap=25000.0,
            current_price=stock[-1][1],
            price_series=stock,
            volume_series=vols,
            benchmark_series=bench,
            as_of=end,
        )

        assert row["symbol"] == "TESTCO"
        assert row["market_cap_tier"] == "Large"
        assert row["avg_daily_volume"] == 125000
        assert row["sip_xirr_1y"] is not None
        assert row["sip_xirr_3y"] is not None
        assert row["sip_xirr_5y"] == pytest.approx(16.0, abs=0.8)
        assert row["sip_xirr_10y"] is None
        assert row["total_invested_5y"] == pytest.approx(300000.0)
        assert row["corpus_1y"] is not None
        assert row["corpus_3y"] is not None
        assert row["corpus_5y"] is not None and row["corpus_5y"] > 300000.0
        assert row["corpus_10y"] is None
        assert row["max_sip_drawdown_5y"] is not None and row["max_sip_drawdown_5y"] <= 0.0
        assert row["nifty50_sip_alpha_5y"] == pytest.approx(6.0, abs=1.2)
        assert row["rolling_3y_consistency_pct"] == pytest.approx(100.0)
        assert row["min_single_share_sip"] == pytest.approx(max(500.0, round(stock[-1][1], 2)))

    def test_preserves_megacap_market_cap_above_one_lakh_crore(self) -> None:
        end = date(2026, 11, 17)
        stock = _daily_series(400, daily_rate=0.0002, start_price=2600.0, end=end)
        row = compute_stock_sip_metrics(
            symbol="RELIANCE",
            company_name="Reliance Industries Limited",
            sector="Energy",
            market_cap=1_850_432.55,
            current_price=1350.0,
            price_series=stock,
            as_of=end,
        )
        assert row["market_cap"] == pytest.approx(1_850_432.55)
        assert row["market_cap_tier"] == "Large"
