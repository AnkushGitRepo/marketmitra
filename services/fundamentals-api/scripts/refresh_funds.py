#!/usr/bin/env python3
"""Out-of-band mutual fund refresh (ADR 0067).

Stages (run any subset; default is `schemes metrics ter`):
  schemes    download AMFI NAVAll.txt, parse it, POST the scheme master + latest NAV
  backfill   fetch full NAV history from mfapi.in for ONE slice (--limit) of Direct-Growth
             schemes that have none yet, POST it (resumable: re-run to continue)
  seed       everything needed to fill a fresh install, in one resumable command:
             schemes, ter, then backfill slice after slice until none are left, then metrics.
             --category Equity does the most useful funds first; --max-minutes N stops cleanly
             between slices (re-run to continue). A scheme whose fetch fails is skipped for
             this run and retried next time.
  metrics    ask the service to recompute returns/risk for every Direct-Growth scheme
  ter        download the community TER tracker CSV (AMFI expense ratios, MIT), POST it;
             the service matches rows to schemes by name and stores the expense ratio
  factsheet  POST disclosed facts (expense ratio, AUM, ...) from --factsheet-file

A refused batch or a failed stage is reported and the run carries on, then exits 1. Three refused
requests in a row end that stage.

Env:
  FUNDAMENTALS_API_URL   base URL of the service to fill (required unless --dry-run). For a local
                         install this is your own service, e.g. http://localhost:8420, never the
                         hosted one. Must be https unless it is this machine (localhost).
  MF_INGEST_TOKEN        shared secret for /funds/ingest/* (required unless --dry-run); locally any
                         throwaway string, set to the same value in services/fundamentals-api/.env

Usage:
  python scripts/refresh_funds.py                       # schemes + metrics + ter (daily)
  python scripts/refresh_funds.py seed --category Equity   # fill a fresh local install (Equity first)
  python scripts/refresh_funds.py seed --max-minutes 30    # ...for at most 30 minutes, then continue later
  python scripts/refresh_funds.py backfill --limit 200  # one backfill slice
  python scripts/refresh_funds.py schemes --dry-run     # download + parse only
  python scripts/refresh_funds.py factsheet --factsheet-file ter.json
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import traceback
from collections.abc import Awaitable
from dataclasses import asdict
from pathlib import Path
from urllib.parse import urlsplit

import httpx

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.ingestion import mf_amfi, mf_mfapi, mf_seed, mf_ter

BATCH_SCHEMES = 1000
_FIELD_LIMITS = {"name": 300, "base_name": 300, "fund_house": 160, "sub_category": 96}
BATCH_METRICS = 100
MFAPI_PAUSE_S = 0.4  # be polite to a free community service
STAGES = ("schemes", "backfill", "seed", "metrics", "ter", "factsheet")
SEED_SLICE = 100  # schemes per queue slice during `seed`
MAX_CONSECUTIVE_FAILURES = 3  # a wrong token or a dead service should not be retried hundreds of times
_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}


class Poster:
    """POSTs batches: a refused one is recorded in `failures` and the caller carries on."""

    def __init__(self, api: httpx.AsyncClient, failures: list[str]) -> None:
        self._api, self._failures, self._streak = api, failures, 0

    async def post(self, path: str, body: dict, label: str) -> dict | None:
        try:
            response = await self._api.post(path, json=body)
            response.raise_for_status()
            data: dict = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            detail = f" {exc.response.text[:200]!r}" if isinstance(exc, httpx.HTTPStatusError) else ""
            self._failures.append(f"{label}: {type(exc).__name__}{detail}")
            print(f"  FAILED {label}: {exc}{detail}", file=sys.stderr, flush=True)
            self._streak += 1
            if self._streak >= MAX_CONSECUTIVE_FAILURES:
                raise RuntimeError(f"{self._streak} requests in a row failed; stopping this stage") from exc
            return None
        self._streak = 0
        return data


async def run_stage(name: str, stage: Awaitable[None], failures: list[str]) -> None:
    """One stage must not stop the ones after it; the run still ends red."""
    print(f"== {name}", flush=True)
    try:
        await stage
    except Exception as exc:  # noqa: BLE001 - the top of a batch job: record it and go on
        traceback.print_exc()
        failures.append(f"stage {name}: {type(exc).__name__}: {exc}")


def _client() -> tuple[httpx.AsyncClient, str]:
    base = os.environ["FUNDAMENTALS_API_URL"].rstrip("/")
    url = urlsplit(base)
    if url.scheme != "https" and not (url.scheme == "http" and url.hostname in _LOOPBACK_HOSTS):
        raise SystemExit("FUNDAMENTALS_API_URL must be https (http is allowed for localhost only)")
    headers = {"Authorization": f"Bearer {os.environ['MF_INGEST_TOKEN']}"}
    return httpx.AsyncClient(base_url=base, headers=headers, timeout=280), base


def _json_row(row: mf_amfi.SchemeRow) -> dict:
    data = asdict(row)
    for field, limit in _FIELD_LIMITS.items():  # the API rejects a whole batch for one long value
        data[field] = data[field][:limit] if data[field] else data[field]
    data["latest_nav"] = float(row.nav) if row.nav is not None else None
    data["latest_nav_date"] = row.nav_date.isoformat() if row.nav_date else None
    del data["nav"], data["nav_date"]
    return data


async def stage_schemes(api: httpx.AsyncClient | None, failures: list[str]) -> None:
    rows = mf_amfi.parse_navall(await mf_amfi.fetch_navall())
    print(f"parsed {len(rows)} schemes", flush=True)
    if not rows:
        raise RuntimeError("no schemes parsed (AMFI format may have changed)")
    if api is None:
        for r in rows[:5]:
            print(f"  {r.scheme_code} {r.category}/{r.sub_category} {r.plan}/{r.option} {r.name[:50]}")
        return
    as_of = max((r.nav_date for r in rows if r.nav_date), default=None)
    poster = Poster(api, failures)
    before = len(failures)
    for i in range(0, len(rows), BATCH_SCHEMES):
        chunk = [_json_row(r) for r in rows[i : i + BATCH_SCHEMES]]
        body = {"rows": chunk, "as_of": as_of.isoformat() if as_of else None, "sweep": False}
        label = f"schemes {i + len(chunk)}/{len(rows)}"
        out = await poster.post("/funds/ingest/schemes", body, label)
        if out is not None:
            print(f"  {label}: {out}", flush=True)
    # Only sweep dormant schemes once every batch succeeded (#690).
    if as_of is not None and len(failures) == before:
        fin = await poster.post("/funds/ingest/schemes/finalize", {"as_of": as_of.isoformat()}, "schemes finalize")
        if fin is not None:
            print(f"  schemes finalize: {fin}", flush=True)


async def backfill_slice(
    api: httpx.AsyncClient, src: httpx.AsyncClient, codes: list[int], failures: list[str]
) -> int:
    """Fetch and post NAV history for `codes`, then recompute their metrics. Returns how many were fetched.

    A scheme whose fetch fails (None) or whose post is refused stays queued for the next run.
    """
    fetched: list[int] = []
    poster = Poster(api, failures)
    for n, code in enumerate(codes, 1):
        points = await mf_mfapi.fetch_history(code, src)
        if points is not None:
            body = {"scheme_code": code, "points": [[d.isoformat(), v] for d, v in points]}
            if await poster.post("/funds/ingest/nav", body, f"nav {code}") is not None:
                fetched.append(code)
        if n % 25 == 0:
            print(f"  {n}/{len(codes)}", flush=True)
        await asyncio.sleep(MFAPI_PAUSE_S)
    for i in range(0, len(fetched), BATCH_METRICS):
        batch = fetched[i : i + BATCH_METRICS]
        await poster.post("/funds/ingest/metrics", {"scheme_codes": batch}, f"metrics from {batch[0]}")
    return len(fetched)


async def backfill_queue(api: httpx.AsyncClient, limit: int, category: str | None, after: int = 0) -> list[int]:
    params: dict[str, str | int] = {"limit": limit, "after": after}
    if category:
        params["category"] = category
    resp = await api.get("/funds/ingest/backfill-queue", params=params)
    resp.raise_for_status()
    return resp.json()["scheme_codes"]


async def stage_backfill(
    api: httpx.AsyncClient, limit: int, failures: list[str], category: str | None = None
) -> None:
    codes = await backfill_queue(api, limit, category)
    print(f"backfilling {len(codes)} schemes", flush=True)
    async with mf_mfapi.make_client() as src:
        await backfill_slice(api, src, codes, failures)


async def stage_seed(
    api: httpx.AsyncClient, category: str | None, max_minutes: float | None, failures: list[str]
) -> None:
    """Fill a fresh install: scheme master, expense ratios, then every NAV history, then metrics."""
    await run_stage("schemes", stage_schemes(api, failures), failures)
    await run_stage("ter", stage_ter(api), failures)
    scope = f" ({category})" if category else ""
    print(f"== backfill{scope}: slices of {SEED_SLICE}, until none are left", flush=True)

    async def next_codes(after: int) -> list[int]:
        return await backfill_queue(api, SEED_SLICE, category, after)

    async with mf_mfapi.make_client() as src:
        async def process(codes: list[int]) -> int:
            fetched = await backfill_slice(api, src, codes, failures)
            print(f"  slice of {len(codes)}: {fetched} fetched", flush=True)
            return fetched

        result = await mf_seed.drain(
            next_codes, process, budget_s=max_minutes * 60 if max_minutes else None
        )
    print(f"  backfill: {result}", flush=True)
    await run_stage("metrics", stage_metrics(api, failures), failures)
    if result["stopped"] == "budget":
        print("stopped at the time limit: run `seed` again to continue where it left off.", flush=True)
    elif result["failed"]:
        print(f"{result['failed']} scheme(s) could not be fetched this time; run `seed` again to retry them.", flush=True)
    else:
        print("seed complete. Keep it current with: refresh_funds.py   (schemes metrics ter, about a minute).", flush=True)


async def stage_metrics(api: httpx.AsyncClient, failures: list[str]) -> None:
    after, total, failed = 0, 0, 0
    poster = Poster(api, failures)
    while True:
        resp = await api.get("/funds/ingest/metrics-queue", params={"after": after, "limit": BATCH_METRICS})
        resp.raise_for_status()
        codes: list[int] = resp.json()["scheme_codes"]
        if not codes:
            break
        out = await poster.post("/funds/ingest/metrics", {"scheme_codes": codes}, f"metrics from {codes[0]}")
        if out is not None:
            total += out["computed"]
            failed += out.get("failed", 0)
        after = codes[-1]
        print(f"  metrics through {after}: {total} computed", flush=True)
    if failed:
        # A silent partial run leaves stale ratios behind a green job.
        failures.append(f"{failed} metric computations failed")


async def stage_ter(api: httpx.AsyncClient | None) -> None:
    async with mf_ter.make_client() as src:
        rows, parse_stats = mf_ter.parse_ter_csv(await mf_ter.fetch_ter_csv(src))
        as_of = await mf_ter.fetch_ter_as_of(src)
    print(f"parsed {parse_stats} (file updated {as_of})", flush=True)
    if not rows:
        raise RuntimeError("no TER rows parsed")
    if api is None:
        return
    body = {
        "rows": [{"name": r.name, "regular": r.regular, "direct": r.direct} for r in rows],
        "as_of": as_of.isoformat() if as_of else None,
    }
    resp = await api.post("/funds/ingest/ter", json=body)
    resp.raise_for_status()
    print(f"  ter: {resp.json()}", flush=True)


async def stage_factsheet(api: httpx.AsyncClient, path: Path, failures: list[str]) -> None:
    rows = json.loads(path.read_text(encoding="utf-8"))
    poster = Poster(api, failures)
    for i in range(0, len(rows), BATCH_SCHEMES):
        label = f"factsheet {min(i + BATCH_SCHEMES, len(rows))}/{len(rows)}"
        out = await poster.post("/funds/ingest/factsheet", {"rows": rows[i : i + BATCH_SCHEMES]}, label)
        if out is not None:
            print(f"  {label}: {out}", flush=True)


async def run(args: argparse.Namespace) -> int:
    stages = args.stages or ["schemes", "metrics", "ter"]
    if args.dry_run:
        await stage_schemes(None, [])
        await stage_ter(None)
        return 0
    if "factsheet" in stages and not args.factsheet_file:
        raise SystemExit("factsheet stage needs --factsheet-file")
    api, base = _client()
    # Say where the data is going: a local seed must never be pointed at the hosted service by accident.
    print(f"target: {base}", flush=True)
    failures: list[str] = []
    async with api:
        for stage in stages:
            if stage == "seed":
                await run_stage(stage, stage_seed(api, args.category, args.max_minutes, failures), failures)
            elif stage == "schemes":
                await run_stage(stage, stage_schemes(api, failures), failures)
            elif stage == "backfill":
                await run_stage(stage, stage_backfill(api, args.limit, failures, args.category), failures)
            elif stage == "metrics":
                await run_stage(stage, stage_metrics(api, failures), failures)
            elif stage == "ter":
                await run_stage(stage, stage_ter(api), failures)
            elif stage == "factsheet":
                await run_stage(stage, stage_factsheet(api, args.factsheet_file, failures), failures)
    if failures:
        print(f"{len(failures)} failure(s):", file=sys.stderr)
        for failure in failures:
            print(f"  {failure}", file=sys.stderr)
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("stages", nargs="*", choices=STAGES, help="stages to run")
    parser.add_argument("--limit", type=int, default=200, help="backfill: schemes per run")
    parser.add_argument("--category", help="backfill/seed: only this category (Equity, Debt, Hybrid, Solution Oriented, Other)")
    parser.add_argument("--max-minutes", type=float, help="seed: stop between slices after this long; re-run to continue")
    parser.add_argument("--factsheet-file", type=Path)
    parser.add_argument("--dry-run", action="store_true", help="download + parse only, no POST")
    return asyncio.run(run(parser.parse_args()))


if __name__ == "__main__":
    sys.exit(main())
