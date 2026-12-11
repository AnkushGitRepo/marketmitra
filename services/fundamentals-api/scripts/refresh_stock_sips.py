"""Nightly batch job: compute whole-share Stock SIP metrics and push to fundamentals-api.

Runs after NSE market close (Mon–Fri, see `.github/workflows/refresh-stock-sips.yml`).
Uses `yfinance` with `auto_adjust=False` so historical `Close` reflects splits/bonuses
without dividend deflation — matching `/api/stock/[ticker]/sip-history` (ADR 0088).

Usage:
    python scripts/refresh_stock_sips.py --dry-run --limit 25
    python scripts/refresh_stock_sips.py --board all
"""

from __future__ import annotations

import argparse
import logging
import math
import os
import sys
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx
import pandas as pd
import yfinance as yf

from app.services.stock_sip_metrics import compute_stock_sip_metrics

log = logging.getLogger(__name__)

PriceSeries = list[tuple[date, float]]
VolSeries = list[tuple[date, float]]
SeriesPair = tuple[PriceSeries, VolSeries]


def extract_series(df: pd.DataFrame, ticker: str | None = None) -> SeriesPair:
    """Extract sorted `(date, close)` and `(date, volume)` lists from a yfinance DataFrame.

    Supports single-ticker DataFrames as well as both `(Ticker, Field)` and
    `(Field, Ticker)` MultiIndex column layouts across yfinance versions.
    """
    if df is None or df.empty:
        return [], []

    sub = df
    if isinstance(df.columns, pd.MultiIndex):
        if ticker is None:
            return [], []
        level0 = df.columns.get_level_values(0)
        level1 = df.columns.get_level_values(1)
        if ticker in level0:
            sub = df[ticker]
        elif ticker in level1:
            sub = df.xs(ticker, axis=1, level=1)
        else:
            return [], []

    if "Close" not in sub.columns:
        return [], []

    close_col = sub["Close"]
    vol_col = sub["Volume"] if "Volume" in sub.columns else None

    prices_by_day: dict[date, float] = {}
    vols_by_day: dict[date, float] = {}
    for idx, raw_close in close_col.items():
        if raw_close is None:
            continue
        try:
            px = float(raw_close)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(px) or px <= 0:
            continue
        d = idx.date() if hasattr(idx, "date") else pd.Timestamp(idx).date()
        prices_by_day[d] = px
        if vol_col is not None:
            raw_v = vol_col.get(idx)
            try:
                v = float(raw_v) if raw_v is not None else float("nan")
            except (TypeError, ValueError):
                v = float("nan")
            if math.isfinite(v) and v >= 0:
                vols_by_day[d] = v

    prices = sorted(prices_by_day.items(), key=lambda x: x[0])
    vols = sorted(vols_by_day.items(), key=lambda x: x[0])
    return prices, vols


def select_best_series(candidates: list[tuple[str, SeriesPair]]) -> SeriesPair:
    """Pick the freshest non-empty `(prices, vols)` candidate (beats stale plain SME lines)."""
    non_empty = [(idx, pair) for idx, (_, pair) in enumerate(candidates) if pair[0]]
    if not non_empty:
        return [], []
    best_idx, best_pair = max(
        non_empty,
        key=lambda item: (item[1][0][-1][0], len(item[1][0]), -item[0]),
    )
    _ = best_idx
    return best_pair


def _fetch_universe(
    client: httpx.Client, api_url: str, *, board: str, limit: int | None
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    offset = 0
    page_size = 500
    while True:
        take = page_size if limit is None else min(page_size, limit - len(rows))
        if take <= 0:
            break
        resp = client.get(
            f"{api_url}/screener",
            params={"board": board, "limit": take, "offset": offset},
            timeout=60.0,
        )
        resp.raise_for_status()
        batch = resp.json()
        if not batch:
            break
        rows.extend(batch)
        if len(batch) < take:
            break
        offset += len(batch)
    return rows


def _download_batch(tickers: list[str], start_iso: str) -> pd.DataFrame:
    if not tickers:
        return pd.DataFrame()
    return yf.download(
        tickers=tickers if len(tickers) > 1 else tickers[0],
        start=start_iso,
        interval="1d",
        auto_adjust=False,
        group_by="ticker",
        threads=True,
        progress=False,
    )


def _extract_ticker_map(df: pd.DataFrame, tickers: list[str]) -> dict[str, SeriesPair]:
    out: dict[str, SeriesPair] = {}
    if df is None or df.empty:
        return out
    if len(tickers) == 1 and not isinstance(df.columns, pd.MultiIndex):
        out[tickers[0]] = extract_series(df)
        return out
    for t in tickers:
        out[t] = extract_series(df, ticker=t)
    return out


def run(args: argparse.Namespace) -> int:
    api_url = args.api_url.rstrip("/")
    token = args.token
    if not args.dry_run and not token:
        log.error("SCREENER_INGEST_TOKEN (--token) is required unless --dry-run is set.")
        return 2

    start_date = datetime.now(tz=UTC).date() - timedelta(days=366 * 10 + 60)
    start_iso = start_date.isoformat()

    with httpx.Client() as client:
        universe = _fetch_universe(client, api_url, board=args.board, limit=args.limit)
        if not universe:
            log.error("Screener universe returned 0 symbols for board=%s.", args.board)
            return 1
        log.info("Loaded %d symbols from %s/screener (board=%s).", len(universe), api_url, args.board)

        bench_df = _download_batch(["^NSEI"], start_iso)
        bench_prices, _ = _extract_ticker_map(bench_df, ["^NSEI"]).get("^NSEI", ([], []))
        if not bench_prices:
            log.error("Failed to download ^NSEI benchmark history.")
            return 1
        bench_latest = bench_prices[-1][0]
        stale_cutoff = bench_latest - timedelta(days=21)

        raw_series_by_sym: dict[str, list[tuple[str, SeriesPair]]] = {}
        symbols = [str(r["symbol"]).strip().upper() for r in universe if r.get("symbol")]
        for i in range(0, len(symbols), args.batch_size):
            chunk = symbols[i : i + args.batch_size]
            tickers = [f"{s}.NS" for s in chunk]
            try:
                df = _download_batch(tickers, start_iso)
                extracted = _extract_ticker_map(df, tickers)
            except Exception as exc:  # noqa: BLE001
                log.warning("Batch %d download failed: %s", i // args.batch_size, exc)
                extracted = {}
            for s in chunk:
                t = f"{s}.NS"
                raw_series_by_sym[s] = [(t, extracted.get(t, ([], [])))]
            if i + args.batch_size < len(symbols):
                time.sleep(args.delay)

        # Retry SME suffixed tickers when `.NS` is missing or stale (> 21d behind Nifty).
        needs_sme = [
            s
            for s in symbols
            if not raw_series_by_sym[s][0][1][0]
            or raw_series_by_sym[s][0][1][0][-1][0] < stale_cutoff
        ]
        if needs_sme:
            log.info("Checking -SM.NS / -ST.NS fallback for %d missing/stale symbols.", len(needs_sme))
            for i in range(0, len(needs_sme), args.batch_size):
                chunk = needs_sme[i : i + args.batch_size]
                tickers = [suffix for s in chunk for suffix in (f"{s}-SM.NS", f"{s}-ST.NS")]
                try:
                    df = _download_batch(tickers, start_iso)
                    extracted = _extract_ticker_map(df, tickers)
                except Exception as exc:  # noqa: BLE001
                    log.warning("SME fallback batch failed: %s", exc)
                    extracted = {}
                for s in chunk:
                    raw_series_by_sym[s].append((f"{s}-SM.NS", extracted.get(f"{s}-SM.NS", ([], []))))
                    raw_series_by_sym[s].append((f"{s}-ST.NS", extracted.get(f"{s}-ST.NS", ([], []))))
                if i + args.batch_size < len(needs_sme):
                    time.sleep(args.delay)

        computed_rows: list[dict[str, Any]] = []
        for meta in universe:
            sym = str(meta.get("symbol") or "").strip().upper()
            if not sym:
                continue
            prices, vols = select_best_series(raw_series_by_sym.get(sym, []))
            if not prices:
                continue
            computed_rows.append(
                compute_stock_sip_metrics(
                    symbol=sym,
                    company_name=meta.get("name"),
                    sector=meta.get("sector"),
                    market_cap=meta.get("market_cap"),
                    current_price=meta.get("current_price"),
                    price_series=prices,
                    volume_series=vols,
                    benchmark_series=bench_prices,
                )
            )

        log.info("Computed SIP metrics for %d / %d symbols.", len(computed_rows), len(universe))
        if not computed_rows:
            log.error("Computed 0 Stock SIP rows — aborting.")
            return 1

        if args.dry_run:
            top = sorted(
                (r for r in computed_rows if r["sip_xirr_5y"] is not None),
                key=lambda r: r["sip_xirr_5y"],
                reverse=True,
            )[:5]
            log.info("Dry-run top 5 by 5Y SIP XIRR: %s", top)
            return 0

        headers = {"Authorization": f"Bearer {token}"}
        total_ingested = 0
        for i in range(0, len(computed_rows), 250):
            batch = computed_rows[i : i + 250]
            resp = client.post(
                f"{api_url}/screener/sip/ingest",
                json={"rows": batch},
                headers=headers,
                timeout=60.0,
            )
            resp.raise_for_status()
            total_ingested += int(resp.json().get("ingested", 0))
        log.info("Ingested %d Stock SIP metric rows.", total_ingested)
    return 0


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--api-url",
        default=os.environ.get("FUNDAMENTALS_API_URL", "http://127.0.0.1:8420"),
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("SCREENER_INGEST_TOKEN", ""),
    )
    parser.add_argument("--board", choices=("mainboard", "sme", "all"), default="all")
    parser.add_argument("--batch-size", type=int, default=60)
    parser.add_argument("--delay", type=float, default=0.5)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--dry-run", action="store_true")
    return run(parser.parse_args(argv))


if __name__ == "__main__":
    sys.exit(main())
