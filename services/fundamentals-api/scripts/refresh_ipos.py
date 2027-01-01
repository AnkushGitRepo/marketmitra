#!/usr/bin/env python3
"""Out-of-band IPO refresh (ADR 0017).

Meant to run from CI (see `.github/workflows/refresh-ipos.yml`): renders the
InvestorGain report with Playwright Chromium, parses it with the same
`_parse_ipo_rows` the tests use, adds GMP from ipomarket.in (`gmp.py`) and
category-wise subscription, and POSTs the rows to `POST /ipos/ingest`.

Env:
  FUNDAMENTALS_API_URL   base URL of the deployed service (required unless --dry-run)
  IPO_INGEST_TOKEN       shared secret for /ipos/ingest (required unless --dry-run)

Usage:
  python scripts/refresh_ipos.py            # render, parse, POST
  python scripts/refresh_ipos.py --dry-run  # render + parse + print, no POST
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from collections.abc import Callable

import httpx

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.ingestion.client_name import USER_AGENT
from app.ingestion.tier3_ipo_scraper.gmp import REQUEST_HEADERS, fetch_gmp_entries, merge_gmp
from app.ingestion.tier3_ipo_scraper.scraper import REPORT_URL, _parse_ipo_rows
from app.ingestion.tier3_ipo_scraper.subscription import parse_subscription, subscription_url

# Category-wise subscription (#285) is one page per IPO. Only issues that have been open have bids to show, and a listed issue's page
# no longer changes, so open and closed ones only. Paced, capped, and a page that fails is skipped, never fatal.
_SUBSCRIPTION_STATUSES = frozenset({"open", "closed"})
_MAX_SUBSCRIPTION_PAGES = 15
_PAGE_PAUSE_SECONDS = 2.0

# The report page sometimes takes over a minute to settle (#1112). Three tries add at most about five minutes to a run.
RENDER_ATTEMPTS = 3
RENDER_RETRY_PAUSE_SECONDS = 20.0


def render_html(url: str) -> str:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page(user_agent=USER_AGENT)
        page.goto(url, wait_until="domcontentloaded", timeout=60_000)
        page.wait_for_selector("td[data-label='Name']", timeout=30_000)
        html = page.content()
        browser.close()
        return html


def render_with_retry(url: str, render: Callable[[str], str] = render_html, sleep: Callable[[float], None] = time.sleep) -> str:
    """The rendered page, trying again after a failed load. The last failure is raised, so the run still fails loudly."""
    for attempt in range(1, RENDER_ATTEMPTS):
        try:
            return render(url)
        except Exception as exc:  # noqa: BLE001 - any failed load is worth one more try; the last one is raised
            print(f"  page load {attempt} of {RENDER_ATTEMPTS} failed: {type(exc).__name__}", file=sys.stderr, flush=True)
            sleep(RENDER_RETRY_PAUSE_SECONDS)
    return render(url)


def add_category_subscription(rows: list[dict]) -> list[dict]:
    """Rows with the category-wise subscription merged in where its page could be read. A row whose page fails or has no table is
    returned unchanged, so the previously stored figures stay.

    Plain GETs, not the headless browser: the page's own server response carries the table (#296)."""
    candidates = [
        (i, url)
        for i, r in enumerate(rows)
        if r.get("status") in _SUBSCRIPTION_STATUSES and (url := subscription_url(r.get("source_url")))
    ]
    # Fetch open issues before closed ones so the page cap never starves live IPOs (#697).
    candidates.sort(key=lambda pair: 0 if rows[pair[0]].get("status") == "open" else 1)
    targets = candidates[:_MAX_SUBSCRIPTION_PAGES]

    merged = list(rows)
    with httpx.Client(headers=REQUEST_HEADERS, timeout=30, follow_redirects=True) as client:
        for n, (i, url) in enumerate(targets):
            if n:
                time.sleep(_PAGE_PAUSE_SECONDS)
            try:
                response = client.get(url)
                response.raise_for_status()
                sub = parse_subscription(response.text)
            except Exception as exc:  # noqa: BLE001 - one bad page must not stop the refresh
                print(f"  subscription skipped for {rows[i]['slug']}: {type(exc).__name__}", file=sys.stderr, flush=True)
                continue
            if sub:
                merged[i] = {**rows[i], **sub}
            else:
                print(f"  no subscription table for {rows[i]['slug']}", file=sys.stderr, flush=True)
    return merged


_PARSE_HEALTH_FIELDS = ("price", "open_date", "close_date")
_MIN_STORED_FOR_HEALTH_CHECK = 5


def parse_health_failures(new_rows: list[dict], stored_rows: list[dict]) -> list[str]:
    """Return fields populated in most stored rows (>=50%) that vanished from all new rows (#697)."""
    if len(stored_rows) < _MIN_STORED_FOR_HEALTH_CHECK or not new_rows:
        return []
    broken: list[str] = []
    for field in _PARSE_HEALTH_FIELDS:
        populated = sum(1 for r in stored_rows if r.get(field) is not None)
        if populated * 2 >= len(stored_rows) and all(r.get(field) is None for r in new_rows):
            broken.append(field)
    return broken


def _fetch_existing_ipos(base: str) -> list[dict]:
    try:
        resp = httpx.get(f"{base}/ipos", timeout=30)
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, list) else []
    except Exception as exc:  # noqa: BLE001 - health check must not block refresh on transient GET error
        print(f"  parse-health baseline skipped: {type(exc).__name__}", file=sys.stderr, flush=True)
        return []


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="parse + print, don't POST")
    args = parser.parse_args()

    print(f"rendering {REPORT_URL} …", flush=True)
    html = render_with_retry(REPORT_URL)
    rows = _parse_ipo_rows(html)
    print(f"parsed {len(rows)} IPO rows", flush=True)
    if not rows:
        print("no rows — aborting (nothing to ingest)", file=sys.stderr)
        return 1

    rows = merge_gmp(rows, asyncio.run(fetch_gmp_entries()))
    print(f"GMP matched for {sum(1 for r in rows if r.get('gmp') is not None)} IPOs", flush=True)

    rows = add_category_subscription(rows)
    with_cats = sum(1 for r in rows if r.get("sub_retail") is not None)
    print(f"category-wise subscription read for {with_cats} IPOs", flush=True)

    payload = {"rows": json.loads(json.dumps(rows, default=str))}

    if args.dry_run:
        for r in rows:
            print(f"  {r['name'][:30]:30} {r['status']:9} GMP={r.get('gmp')} retail={r.get('sub_retail')} sNII={r.get('sub_snii')} bNII={r.get('sub_bnii')}")
        return 0

    base = os.environ["FUNDAMENTALS_API_URL"].rstrip("/")
    token = os.environ["IPO_INGEST_TOKEN"]
    broken = parse_health_failures(payload["rows"], _fetch_existing_ipos(base))
    if broken:
        print(
            f"parse-health check failed: {', '.join(broken)} missing in all {len(rows)} new rows — aborting",
            file=sys.stderr,
        )
        return 1
    resp = httpx.post(
        f"{base}/ipos/ingest",
        json=payload,
        headers={"Authorization": f"Bearer {token}"},
        timeout=60,
    )
    resp.raise_for_status()
    print(f"ingest ok: {resp.json()}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
