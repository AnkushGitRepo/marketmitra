"""Pure Python whole-share Stock SIP metrics engine (issue #462, ADR 0088).

Models real NSE/BSE Stock SIP execution:
- Split- and bonus-adjusted close prices (excluding dividend deflation).
- Integer whole shares only: `floor(cash_wallet / close)` per installment,
  rolling uninvested cash forward to subsequent installments.
- Exact annualised XIRR via bisection on actual cashflow dates.
- Daily-mark-to-market max corpus drawdown and Nifty 50 continuous-index
  benchmark alpha + monthly-stepped 3Y rolling consistency score.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from dataclasses import dataclass
from datetime import UTC, date, datetime

from app.services.mf_metrics import Series, _months_ago, _sane, nav_on_or_before

DEFAULT_MONTHLY_SIP = 5000.0
MIN_ROLLING_WINDOWS = 12
MAX_ROLLING_WINDOWS = 60


@dataclass(frozen=True)
class WholeShareSipResult:
    years: int
    total_invested: float
    total_shares: int
    residual_cash: float
    corpus: float
    xirr_percent: float | None
    max_drawdown_percent: float


def _prepare_series(series: Series) -> tuple[list[date], list[float], Series]:
    """Filter strictly positive finite prices and sort chronologically."""
    cleaned = sorted(
        ((d, float(p)) for d, p in series if p is not None and math.isfinite(p) and p > 0),
        key=lambda item: item[0],
    )
    return [d for d, _ in cleaned], [p for _, p in cleaned], cleaned


def _lookup_on_or_before(dates: list[date], prices: list[float], target: date) -> tuple[int, float] | None:
    idx = bisect_right(dates, target) - 1
    if idx < 0:
        return None
    return idx, prices[idx]


def xirr_percent(cashflows: list[tuple[date, float]], max_rate: float = 10.0) -> float | None:
    """Solve annualized XIRR (in percent) from dated cashflows via bisection.

    Returns `None` if cashflows lack both negative and positive flows or fail to bracket.
    """
    if len(cashflows) < 2:
        return None
    has_neg = any(cf < 0 for _, cf in cashflows)
    has_pos = any(cf > 0 for _, cf in cashflows)
    if not (has_neg and has_pos):
        return None

    d0 = cashflows[0][0]
    timed = [((d - d0).days / 365.0, cf) for d, cf in cashflows]

    def npv(rate: float) -> float | None:
        base = 1.0 + rate
        if base <= 0:
            return None
        total = 0.0
        for years, cf in timed:
            try:
                disc = base**years
            except OverflowError:
                return 0.0 if cf == 0 else None
            if disc == 0 or not math.isfinite(disc):
                return None
            total += cf / disc
        return total

    lo = -0.99
    hi = max_rate
    f_lo = npv(lo)
    f_hi = npv(hi)
    if f_lo is None:
        return None
    while f_hi is not None and f_lo * f_hi > 0 and hi < 50.0:
        hi *= 2.0
        f_hi = npv(hi)
    if f_hi is None or f_lo * f_hi > 0:
        return None

    for _ in range(80):
        mid = (lo + hi) * 0.5
        f_mid = npv(mid)
        if f_mid is None:
            return None
        if abs(f_mid) < 1e-6:
            lo = hi = mid
            break
        if f_lo * f_mid <= 0:
            hi = mid
            f_hi = f_mid
        else:
            lo = mid
            f_lo = f_mid

    return _sane(round((lo + hi) * 0.5 * 100.0, 2))


def _simulate_stock_indexed(
    dates: list[date],
    prices: list[float],
    years: int,
    monthly_amount: float,
    as_of: date,
    *,
    with_drawdown: bool = True,
) -> WholeShareSipResult | None:
    months = years * 12
    end_lookup = _lookup_on_or_before(dates, prices, as_of)
    if end_lookup is None:
        return None
    end_idx, end_price = end_lookup

    start_date = _months_ago(as_of, months)
    start_lookup = _lookup_on_or_before(dates, prices, start_date)
    if start_lookup is None:
        return None
    start_idx, _ = start_lookup

    installment_dates = [_months_ago(as_of, k) for k in range(months, 0, -1)]
    shares = 0
    cash_wallet = 0.0
    total_invested = 0.0
    flows: list[tuple[date, float]] = []
    inst_prices: list[float] = []

    for inst_date in installment_dates:
        found = _lookup_on_or_before(dates, prices, inst_date)
        if found is None:
            return None
        _, px = found
        inst_prices.append(px)
        cash_wallet += monthly_amount
        total_invested += monthly_amount
        bought = math.floor(cash_wallet / px)
        if bought > 0:
            shares += bought
            cash_wallet -= bought * px
        flows.append((inst_date, -monthly_amount))

    corpus = shares * end_price + cash_wallet
    xirr = xirr_percent([*flows, (as_of, corpus)])

    max_dd = 0.0
    if with_drawdown:
        dd_shares = 0
        dd_cash = 0.0
        peak = 0.0
        inst_ptr = 0
        n_inst = len(installment_dates)
        for i in range(start_idx, end_idx + 1):
            bar_d = dates[i]
            bar_px = prices[i]
            while inst_ptr < n_inst and installment_dates[inst_ptr] <= bar_d:
                dd_cash += monthly_amount
                px = inst_prices[inst_ptr]
                bought = math.floor(dd_cash / px)
                if bought > 0:
                    dd_shares += bought
                    dd_cash -= bought * px
                inst_ptr += 1
            val = dd_shares * bar_px + dd_cash
            if val > peak:
                peak = val
            elif peak > 0:
                dd = ((val - peak) / peak) * 100.0
                max_dd = min(max_dd, dd)
        while inst_ptr < n_inst:
            dd_cash += monthly_amount
            px = inst_prices[inst_ptr]
            bought = math.floor(dd_cash / px)
            if bought > 0:
                dd_shares += bought
                dd_cash -= bought * px
            inst_ptr += 1
        final_val = dd_shares * end_price + dd_cash
        if peak > 0 and final_val < peak:
            dd = ((final_val - peak) / peak) * 100.0
            max_dd = min(max_dd, dd)

    return WholeShareSipResult(
        years=years,
        total_invested=round(total_invested, 2),
        total_shares=shares,
        residual_cash=round(cash_wallet, 2),
        corpus=round(corpus, 2),
        xirr_percent=xirr,
        max_drawdown_percent=round(max_dd, 2),
    )


def simulate_whole_share_sip(
    series: Series,
    years: int,
    monthly_amount: float = DEFAULT_MONTHLY_SIP,
    as_of: date | None = None,
) -> WholeShareSipResult | None:
    """Simulate a real Indian whole-share Stock SIP with monthly cash rollover."""
    if not series or years <= 0 or monthly_amount <= 0:
        return None
    dates, prices, _ = _prepare_series(series)
    if not dates:
        return None
    target_end = as_of or dates[-1]
    return _simulate_stock_indexed(dates, prices, years, monthly_amount, target_end)


def _simulate_benchmark_indexed(
    dates: list[date],
    prices: list[float],
    years: int,
    monthly_amount: float,
    as_of: date,
) -> float | None:
    months = years * 12
    end_lookup = _lookup_on_or_before(dates, prices, as_of)
    if end_lookup is None:
        return None
    _, end_price = end_lookup

    start_date = _months_ago(as_of, months)
    if _lookup_on_or_before(dates, prices, start_date) is None:
        return None

    units = 0.0
    flows: list[tuple[date, float]] = []
    for k in range(months, 0, -1):
        inst_date = _months_ago(as_of, k)
        found = _lookup_on_or_before(dates, prices, inst_date)
        if found is None:
            return None
        _, px = found
        units += monthly_amount / px
        flows.append((inst_date, -monthly_amount))

    corpus = units * end_price
    return xirr_percent([*flows, (as_of, corpus)])


def simulate_benchmark_sip_xirr(
    series: Series,
    years: int,
    monthly_amount: float = DEFAULT_MONTHLY_SIP,
    as_of: date | None = None,
) -> float | None:
    """Continuous-index SIP XIRR for Nifty 50 benchmark comparison over identical dates."""
    if not series or years <= 0 or monthly_amount <= 0:
        return None
    dates, prices, _ = _prepare_series(series)
    if not dates:
        return None
    return _simulate_benchmark_indexed(dates, prices, years, monthly_amount, as_of or dates[-1])


def _rolling_3y_consistency_indexed(
    s_dates: list[date],
    s_prices: list[float],
    b_dates: list[date],
    b_prices: list[float],
    latest_date: date,
    monthly_amount: float,
) -> float | None:
    beats = 0
    windows = 0
    for step in range(MAX_ROLLING_WINDOWS):
        w_end = _months_ago(latest_date, step)
        stock_res = _simulate_stock_indexed(
            s_dates, s_prices, 3, monthly_amount, w_end, with_drawdown=False
        )
        bench_xirr = _simulate_benchmark_indexed(b_dates, b_prices, 3, monthly_amount, w_end)
        if stock_res is None or stock_res.xirr_percent is None or bench_xirr is None:
            break
        windows += 1
        if stock_res.xirr_percent > bench_xirr:
            beats += 1

    if windows < MIN_ROLLING_WINDOWS:
        return None
    return round((beats / windows) * 100.0, 2)


def rolling_3y_consistency(
    stock_series: Series,
    benchmark_series: Series,
    monthly_amount: float = DEFAULT_MONTHLY_SIP,
    as_of: date | None = None,
) -> float | None:
    """Percentage of monthly-stepped 3Y rolling windows where stock SIP XIRR beat Nifty 50."""
    if not stock_series or not benchmark_series or monthly_amount <= 0:
        return None
    s_dates, s_prices, _ = _prepare_series(stock_series)
    b_dates, b_prices, _ = _prepare_series(benchmark_series)
    if not s_dates or not b_dates:
        return None
    latest = as_of or min(s_dates[-1], b_dates[-1])
    return _rolling_3y_consistency_indexed(
        s_dates, s_prices, b_dates, b_prices, latest, monthly_amount
    )


def avg_daily_volume(volumes: list[tuple[date, float]], window: int = 30) -> int | None:
    """Mean daily share volume across the trailing `window` non-negative bars."""
    if not volumes or window <= 0:
        return None
    valid = [float(v) for _, v in volumes if v is not None and math.isfinite(v) and v >= 0]
    if not valid:
        return None
    tail = valid[-window:]
    mean_vol = sum(tail) / len(tail)
    if mean_vol <= 0 or not math.isfinite(mean_vol):
        return None
    return round(mean_vol)


def market_cap_tier(market_cap_cr: float | None) -> str | None:
    """Bucket INR market cap (in Crores) into Large (>=20,000), Mid (>=5,000), or Small."""
    if market_cap_cr is None or not math.isfinite(market_cap_cr) or market_cap_cr <= 0:
        return None
    if market_cap_cr >= 20000.0:
        return "Large"
    if market_cap_cr >= 5000.0:
        return "Mid"
    return "Small"


def min_single_share_sip(current_price: float | None) -> float | None:
    """Minimum monthly SIP (floored at ₹500) needed to avoid multi-month whole-share cash drag."""
    if current_price is None or not math.isfinite(current_price) or current_price <= 0:
        return None
    return round(max(500.0, float(current_price)), 2)


def compute_stock_sip_metrics(
    *,
    symbol: str,
    company_name: str | None,
    sector: str | None,
    market_cap: float | None,
    current_price: float | None,
    price_series: Series,
    volume_series: list[tuple[date, float]] | None = None,
    benchmark_series: Series | None = None,
    monthly_amount: float = DEFAULT_MONTHLY_SIP,
    as_of: date | None = None,
) -> dict:
    """Compute all precomputed Stock SIP analytics columns for one equity symbol."""
    s_dates, s_prices, _ = _prepare_series(price_series)
    b_dates: list[date] = []
    b_prices: list[float] = []
    if benchmark_series:
        b_dates, b_prices, _ = _prepare_series(benchmark_series)

    target_end = as_of or (s_dates[-1] if s_dates else datetime.now(tz=UTC).date())
    latest_price = (
        round(float(current_price), 2)
        if current_price is not None and math.isfinite(current_price) and current_price > 0
        else (round(s_prices[-1], 2) if s_prices else None)
    )

    sim_1y = _simulate_stock_indexed(s_dates, s_prices, 1, monthly_amount, target_end, with_drawdown=False)
    sim_3y = _simulate_stock_indexed(s_dates, s_prices, 3, monthly_amount, target_end, with_drawdown=False)
    sim_5y = _simulate_stock_indexed(s_dates, s_prices, 5, monthly_amount, target_end, with_drawdown=True)
    sim_10y = _simulate_stock_indexed(s_dates, s_prices, 10, monthly_amount, target_end, with_drawdown=False)

    alpha_5y: float | None = None
    consistency: float | None = None
    if b_dates:
        if sim_5y is not None and sim_5y.xirr_percent is not None:
            bench_5y = _simulate_benchmark_indexed(b_dates, b_prices, 5, monthly_amount, target_end)
            if bench_5y is not None:
                alpha_5y = _sane(round(sim_5y.xirr_percent - bench_5y, 2))
        consistency = _rolling_3y_consistency_indexed(
            s_dates,
            s_prices,
            b_dates,
            b_prices,
            min(target_end, b_dates[-1]),
            monthly_amount,
        )

    # Confirm `nav_on_or_before` remains callable if external callers pass unsorted/sparse series;
    # keep helper referenced for type checking and API consistency with mf_metrics.
    _ = nav_on_or_before

    clean_mcap = (
        round(float(market_cap), 2)
        if market_cap is not None
        and not isinstance(market_cap, bool)
        and math.isfinite(market_cap)
        and market_cap > 0
        else None
    )

    return {
        "symbol": symbol.strip().upper(),
        "company_name": company_name.strip() if company_name else None,
        "sector": sector.strip() if sector else None,
        "market_cap": clean_mcap,
        "market_cap_tier": market_cap_tier(market_cap),
        "current_price": latest_price,
        "avg_daily_volume": avg_daily_volume(volume_series or []),
        "sip_xirr_1y": sim_1y.xirr_percent if sim_1y else None,
        "sip_xirr_3y": sim_3y.xirr_percent if sim_3y else None,
        "sip_xirr_5y": sim_5y.xirr_percent if sim_5y else None,
        "sip_xirr_10y": sim_10y.xirr_percent if sim_10y else None,
        "total_invested_5y": sim_5y.total_invested if sim_5y else None,
        "corpus_1y": sim_1y.corpus if sim_1y else None,
        "corpus_3y": sim_3y.corpus if sim_3y else None,
        "corpus_5y": sim_5y.corpus if sim_5y else None,
        "corpus_10y": sim_10y.corpus if sim_10y else None,
        "max_sip_drawdown_5y": sim_5y.max_drawdown_percent if sim_5y else None,
        "nifty50_sip_alpha_5y": alpha_5y,
        "rolling_3y_consistency_pct": consistency,
        "min_single_share_sip": min_single_share_sip(latest_price),
    }
