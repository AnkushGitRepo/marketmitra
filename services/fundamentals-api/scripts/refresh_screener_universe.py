#!/usr/bin/env python3
"""Bulk screener-universe refresh (ADR 0025).

Every other table in this service is populated lazily, one company at a
time, only when a user views that company's page. A screener needs
criteria data across most of the ~2,570-company NSE universe to be
useful — this script is the bulk-ingestion pipeline that makes that real,
mirroring refresh_ipos.py's shape: runs out-of-band (see
.github/workflows/refresh-screener.yml), fetches/parses itself, and POSTs
results to a dedicated authenticated ingest endpoint.

Unlike refresh_ipos.py (one client-rendered SPA page via Playwright), this
scrapes ~2,570 individual Screener.in company pages directly with plain
httpx (no headless browser needed — see scraper.py's own docstring for why
Playwright isn't in this dependency chain at all). Rate-limited
deliberately conservatively (2 req/s — more conservative than NSE's own
~3 req/s community etiquette rate, since Screener.in has no stated rate at
all and this is a much larger sustained burst than any single lazy fetch
ever generates): ~2,570 symbols / 2 req/s =~ 21 minutes for a full run.

Per-symbol failures are logged and skipped, never abort the whole run —
this script exits non-zero if the main-board failure rate is
suspiciously high (>20%), which likely means Screener's markup changed or
the run got blocked, and CI should go red rather than silently "succeed"
partially. A refused ingest batch is logged and the run carries on (three
in a row stop it); any lost batch also ends the run non-zero.

Env:
  FUNDAMENTALS_API_URL     base URL of the deployed service (required unless --dry-run)
  SCREENER_INGEST_TOKEN    shared secret for /screener/ingest (required unless --dry-run)

Usage:
  python scripts/refresh_screener_universe.py                # full run, POST results
  python scripts/refresh_screener_universe.py --dry-run       # fetch+parse+print, no POST
  python scripts/refresh_screener_universe.py --limit 20      # only the first 20 symbols
  python scripts/refresh_screener_universe.py --stale-first --limit 400
                                                              # incremental: stalest 400 only
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys

import httpx

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.ingestion.rate_limit import RateLimiter
from app.ingestion.tier3_screener_scrapling.scraper import fetch_screener_snapshot
from app.services.board import failure_rate_exceeded

_REQUESTS_PER_SECOND = 2.0
_INGEST_BATCH_SIZE = 100
_FAILURE_RATE_THRESHOLD = 0.20
# This many refused batches in a row means the service or the token is broken, not one bad batch.
_MAX_CONSECUTIVE_BATCH_FAILURES = 3


async def _fetch_universe(base_url: str) -> list[dict]:
    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.get(f"{base_url}/companies/master", params={"board": "all"})
        response.raise_for_status()
        return response.json()


async def _fetch_stale(base_url: str, token: str, limit: int) -> list[dict]:
    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.get(
            f"{base_url}/screener/stale",
            params={"limit": limit},
            headers={"Authorization": f"Bearer {token}"},
        )
        response.raise_for_status()
        return response.json()


async def _ingest_batch(base_url: str, token: str, rows: list[dict]) -> None:
    # fetch_screener_snapshot's values are Decimal (from _parse_number) —
    # not JSON-serializable directly, same issue refresh_ipos.py already
    # solves the same way: stringify via default=str, then re-parse so
    # httpx's own json= encoding never sees a raw Decimal.
    payload = {"rows": json.loads(json.dumps(rows, default=str))}
    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.post(
            f"{base_url}/screener/ingest",
            json=payload,
            headers={"Authorization": f"Bearer {token}"},
        )
        response.raise_for_status()


async def run(limit: int | None, dry_run: bool, stale_first: bool = False) -> int:
    base_url = os.environ.get("FUNDAMENTALS_API_URL", "").rstrip("/")
    token = os.environ.get("SCREENER_INGEST_TOKEN", "")
    if not dry_run and (not base_url or not token):
        print("FUNDAMENTALS_API_URL and SCREENER_INGEST_TOKEN are required unless --dry-run", file=sys.stderr)
        return 1
    if dry_run and not base_url:
        base_url = "http://localhost:8420"

    print(f"fetching universe from {base_url}/companies/master ...", flush=True)
    if stale_first:
        if not limit:
            print("--stale-first needs --limit", file=sys.stderr)
            return 1
        universe = await _fetch_stale(base_url, token, limit)
    else:
        universe = await _fetch_universe(base_url)
        if limit:
            universe = universe[:limit]
    print(f"{len(universe)} symbols to refresh", flush=True)

    limiter = RateLimiter(_REQUESTS_PER_SECOND)
    attempted = 0
    succeeded = 0
    failed = 0
    # The health check judges the main board only (see failure_rate_exceeded).
    main_attempted = 0
    main_failed = 0
    sme_attempted = 0
    sme_failed = 0
    batch: list[dict] = []

    lost_rows = 0
    batch_failures_in_a_row = 0

    async def flush_batch() -> None:
        nonlocal lost_rows, batch_failures_in_a_row
        if not batch:
            return
        if dry_run:
            for row in batch:
                print(f"  {row['symbol']:15} {row['name'][:35]:35} PE={row.get('pe')} ROE={row.get('roe')}")
        else:
            try:
                await _ingest_batch(base_url, token, batch)
                batch_failures_in_a_row = 0
            except httpx.HTTPError as exc:
                lost_rows += len(batch)
                batch_failures_in_a_row += 1
                symbols = f"{batch[0]['symbol']}..{batch[-1]['symbol']}"
                print(f"  ingest of {len(batch)} rows ({symbols}) failed, carrying on ({exc})", file=sys.stderr)
        batch.clear()

    for company in universe:
        symbol, name = company["symbol"], company["name"]
        is_sme = bool(company.get("is_sme"))
        attempted += 1
        if is_sme:
            sme_attempted += 1
        else:
            main_attempted += 1
        await limiter.wait()
        try:
            snapshot = await fetch_screener_snapshot(symbol, before_standalone=limiter.wait)
        except Exception as exc:  # noqa: BLE001 — one bad symbol must never abort the run
            print(f"  {symbol}: unexpected error, skipping ({exc})", file=sys.stderr)
            failed += 1
            sme_failed, main_failed = (sme_failed + 1, main_failed) if is_sme else (sme_failed, main_failed + 1)
            continue

        if snapshot is None:
            print(f"  {symbol}: page fetch failed, skipping", file=sys.stderr)
            failed += 1
            sme_failed, main_failed = (sme_failed + 1, main_failed) if is_sme else (sme_failed, main_failed + 1)
            continue

        succeeded += 1
        batch.append({"symbol": symbol, "name": name, **snapshot})
        if len(batch) >= _INGEST_BATCH_SIZE:
            await flush_batch()
            if batch_failures_in_a_row >= _MAX_CONSECUTIVE_BATCH_FAILURES:
                print(f"{batch_failures_in_a_row} ingest batches failed in a row, stopping", file=sys.stderr)
                return 1

    await flush_batch()

    print(f"done: attempted={attempted} succeeded={succeeded} failed={failed}", flush=True)
    print(f"  main board: {main_attempted - main_failed}/{main_attempted} ok; SME: {sme_attempted - sme_failed}/{sme_attempted} ok", flush=True)
    if failure_rate_exceeded(main_attempted, main_failed, _FAILURE_RATE_THRESHOLD):
        print(
            f"main-board failure rate {main_failed / main_attempted:.0%} exceeds {_FAILURE_RATE_THRESHOLD:.0%} — "
            "Screener's markup may have changed or this run got blocked",
            file=sys.stderr,
        )
        return 1
    if lost_rows:
        print(f"{lost_rows} scraped rows were not ingested", file=sys.stderr)
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="fetch+parse+print, don't POST")
    parser.add_argument("--limit", type=int, default=None, help="only refresh the first N symbols")
    parser.add_argument(
        "--stale-first",
        action="store_true",
        help="refresh the --limit companies with the oldest/missing fundamentals (incremental mode)",
    )
    args = parser.parse_args()
    return asyncio.run(run(args.limit, args.dry_run, args.stale_first))


if __name__ == "__main__":
    raise SystemExit(main())
