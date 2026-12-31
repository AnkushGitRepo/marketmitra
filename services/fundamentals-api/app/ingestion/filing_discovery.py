"""Tier 1 filing-URL discovery — the missing link between the XBRL/PDF
extractors (`xbrl_parser.py`, `pdf_financials.py`) and a real filing.

Given a BSE scrip code, find the most recent **financial-results filing** and
return where its XBRL and/or PDF live, plus the period it covers.
`fundamentals_service.get_financial_statement` then downloads and parses it
before falling back to the Tier 3 (Screener) scrape.

**Honest scope, stated the way the rest of Tier 1 is:**

- **BSE** (`api.bseindia.com` announcements) is the only source. NSE's filing
  results refuse this service and are not asked (ADR 0126). A filing is only
  used when a period-end date can be parsed out of the announcement subject.
- Nothing populates `bse_code` yet (ADR 0024), so today no filing is found and
  Tier 3 serves every statement.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from datetime import date, datetime

import httpx

from app.config import get_settings
from app.ingestion import xbrl_parser
from app.ingestion.client_name import USER_AGENT
from app.schemas import PeriodType, StatementType

# NOTE: `app.ingestion.pdf_financials` is imported lazily inside
# `extract_tier1_line_items` — it pulls in `pdfplumber`, which the trimmed
# production `requirements.txt` deliberately omits (ADR 0013). Keeping it off
# this module's import chain means `filing_discovery` (which IS on the live
# request path) stays lean; the PDF branch just degrades to "no items" and
# the caller falls through to Tier 3.

logger = logging.getLogger("fundamentals.filing_discovery")

_settings = get_settings()

_HEADERS = {"User-Agent": USER_AGENT, "Accept": "*/*"}

_BSE_ATTACH_BASE = "https://www.bseindia.com/xml-data/corpfiling/AttachLive/"


async def _download(url: str) -> bytes:
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True, headers=_HEADERS) as c:
        resp = await c.get(url)
        resp.raise_for_status()
        return resp.content


@dataclass(frozen=True)
class FilingRef:
    exchange: str  # "BSE"
    period_end: date
    period_type: PeriodType
    is_consolidated: bool
    xbrl_url: str | None
    pdf_url: str | None
    filed_at: date | None
    # For cash flow and balance sheet, where it differs from the P&L's `period_type`.
    cumulative_period_type: PeriodType | None = None

    def period_type_of(self, statement_type: StatementType) -> PeriodType:
        if statement_type is StatementType.PROFIT_AND_LOSS:
            return self.period_type
        cumulative = self.cumulative_period_type or self.period_type
        if statement_type is StatementType.BALANCE_SHEET and cumulative is PeriodType.IRREGULAR:
            return PeriodType.QUARTERLY  # a balance on a date has no length; an interim one is not a year end
        return cumulative


# --- date helpers -----------------------------------------------------------

_DATE_FORMATS = ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d", "%d %b %Y", "%d-%B-%Y")


def _parse_date_loose(value: object) -> date | None:
    if not value:
        return None
    text = str(value).strip().split("T", 1)[0]
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(text, fmt).date()  # noqa: DTZ007 — date-only
        except ValueError:
            continue
    return None


# "... ended June 30, 2026" / "... ended 31st March, 2026" — month-first and
# day-first are both used in Indian filing subject lines.
_PERIOD_IN_TEXT = re.compile(
    r"(?:quarter|half[\s-]?year|year|period)\s+ended\s+([A-Za-z0-9 ,./-]{6,32})",
    re.IGNORECASE,
)
_TEXT_DATE_FORMATS = ("%B %d %Y", "%d %B %Y", "%b %d %Y", "%d %b %Y")


def _period_end_from_text(text: str | None) -> date | None:
    if not text:
        return None
    m = _PERIOD_IN_TEXT.search(text)
    if not m:
        return None
    chunk = re.sub(r"(?<=\d)(st|nd|rd|th)", "", m.group(1), flags=re.IGNORECASE)
    chunk = re.sub(r"[.,/-]+", " ", chunk)
    tokens = re.sub(r"\s+", " ", chunk).strip().split(" ")
    if len(tokens) < 3:
        return None
    candidate = " ".join(tokens[:3])
    for fmt in _TEXT_DATE_FORMATS:
        try:
            return datetime.strptime(candidate, fmt).date()  # noqa: DTZ007 — date-only
        except ValueError:
            continue
    return None


# Matched in this order: what the figures cover, not merely which words appear (#965).
_QUARTER = re.compile(r"quarter")
_PART_YEAR = re.compile(r"half[\s-]*year|(?:six|nine)[\s-]+months")
_FIRST_QUARTER = re.compile(r"\bfirst\b")
_MIDDLE_QUARTER = re.compile(r"\b(?:second|third)\b")
_FOURTH_QUARTER = re.compile(r"\bfourth\b")
_FULL_YEAR = re.compile(r"\bannual\b|\byearly\b|\byear\s+ended\b")


def _period_type_for(period_end: date, relating_to: str | None) -> PeriodType:
    """What the filing's first (current) column covers, which is the P&L figure we read. A results table leads
    with the quarter, so "quarter and year ended" is quarterly; a half year or nine months alone is irregular."""
    text = (relating_to or "").lower()
    if _QUARTER.search(text):
        return PeriodType.QUARTERLY
    if _PART_YEAR.search(text):
        return PeriodType.IRREGULAR
    if _FULL_YEAR.search(text):
        return PeriodType.ANNUAL
    # Fall back on the month: March-end filings are usually the annual one.
    return PeriodType.ANNUAL if period_end.month == 3 else PeriodType.QUARTERLY


def _cumulative_period_type_for(period_end: date, relating_to: str | None) -> PeriodType:
    """What the filing's cash flow and balance sheet cover: they run from the start of the financial year. Six or nine
    months are irregular (#985)."""
    text = (relating_to or "").lower()
    if _PART_YEAR.search(text):
        return PeriodType.IRREGULAR
    if _FULL_YEAR.search(text) or _FOURTH_QUARTER.search(text):
        return PeriodType.ANNUAL
    if _FIRST_QUARTER.search(text):
        return PeriodType.QUARTERLY
    if _MIDDLE_QUARTER.search(text):
        return PeriodType.IRREGULAR
    # Nothing names the span, so an April year is assumed: March closes it (#988) and June is its first quarter.
    if period_end.month == 3:
        return PeriodType.ANNUAL
    return PeriodType.QUARTERLY if period_end.month == 6 else PeriodType.IRREGULAR


# --- pure parsers ---------------------------------------------------------


def parse_bse_annget_data(payload: object) -> list[FilingRef]:
    """From BSE's `AnnGetData` response (`{"Table": [...]}`). Results
    announcements only, PDF attachment only, and only when a period-end
    date is parseable from the subject/headline."""
    rows = payload.get("Table") if isinstance(payload, dict) else payload
    if not isinstance(rows, list):
        return []

    refs: list[FilingRef] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        category = str(row.get("CATEGORYNAME") or row.get("Category") or "").lower()
        if "result" not in category:
            continue
        attachment = row.get("ATTACHMENTNAME") or row.get("AttachmentName")
        if not attachment or not str(attachment).lower().endswith((".pdf", ".xml")):
            continue
        subject = row.get("NEWSSUB") or row.get("HEADLINE") or row.get("News_submission")
        subject = subject if isinstance(subject, str) else None
        period_end = _period_end_from_text(subject)
        if period_end is None:
            continue
        url = _BSE_ATTACH_BASE + str(attachment).lstrip("/")
        is_xml = str(attachment).lower().endswith(".xml")
        refs.append(
            FilingRef(
                exchange="BSE",
                period_end=period_end,
                period_type=_period_type_for(period_end, subject),
                cumulative_period_type=_cumulative_period_type_for(period_end, subject),
                is_consolidated="consolidated" in str(subject).lower(),
                xbrl_url=url if is_xml else None,
                pdf_url=None if is_xml else url,
                filed_at=_parse_date_loose(row.get("NEWS_DT") or row.get("DT_TM")),
            )
        )
    return refs


def pick_latest(refs: list[FilingRef]) -> FilingRef | None:
    """Newest period wins; ties broken toward a consolidated filing, then
    toward one that has an XBRL URL (structured data beats PDF scraping)."""
    if not refs:
        return None
    return max(
        refs,
        key=lambda r: (r.period_end, r.is_consolidated, r.xbrl_url is not None),
    )


# --- network (best-effort) ----------------------------------------------


async def _fetch_bse_announcements(bse_code: str) -> object:
    async with httpx.AsyncClient(headers=_HEADERS, timeout=12.0) as client:
        resp = await client.get(
            "https://api.bseindia.com/BseIndiaAPI/api/AnnGetData/w",
            params={
                "strCat": "Result",
                "strPrevDate": "",
                "strScrip": bse_code,
                "strSearch": "P",
                "strToDate": "",
                "strType": "C",
            },
        )
        resp.raise_for_status()
        return resp.json()


async def discover_latest_financial_filing(bse_code: str | None) -> FilingRef | None:
    """The single most-recent usable BSE filing, or `None`: no code, disabled,
    blocked, timeout, unrecognized shape and nothing to report all read the same."""
    if not _settings.financials_tier1_enabled or not bse_code:
        return None

    try:
        refs = parse_bse_annget_data(await _fetch_bse_announcements(bse_code))
    except (httpx.HTTPError, ValueError) as exc:
        logger.info("BSE announcements fetch for %s failed: %s", bse_code, exc)
        return None

    latest = pick_latest(refs)
    if latest:
        logger.info(
            "discovered %s filing: period_end=%s xbrl=%s pdf=%s",
            latest.exchange, latest.period_end, bool(latest.xbrl_url), bool(latest.pdf_url),
        )
    return latest


# --- filing -> line items ---------------------------------------------------


async def extract_tier1_line_items(
    filing: FilingRef, statement_type: StatementType
) -> list[dict]:
    """Download the discovered filing and parse it into
    `[{label, value, period_end, period_type}]` for `statement_type`.
    XBRL first (structured), PDF as the fallback. Returns `[]` on any
    failure so the caller falls through to Tier 3."""
    raw_items: list[dict] = []
    period_type = filing.period_type_of(statement_type)

    if filing.xbrl_url:
        try:
            xml_bytes = await _download(filing.xbrl_url)
            covered = None
            if statement_type is StatementType.CASH_FLOW:
                # The year to date, whatever quarter the filing names: its context says what span that is (#985).
                facts, covered = xbrl_parser.extract_cumulative_facts(xml_bytes, filing.period_end)
            else:
                # A balance sheet is a balance on the date; the P&L covers the span its row is labelled with.
                span = None if statement_type is StatementType.BALANCE_SHEET else period_type
                facts = xbrl_parser.extract_facts(xml_bytes, filing.period_end, span)
            mapped, _raw = xbrl_parser.map_facts_to_line_items(facts)
            raw_items = [
                {"label": it["label"], "value": it["value"]}
                for it in mapped
                if it["statement_type"] == statement_type
            ]
            if raw_items and covered is not None:
                period_type = covered
        except Exception as exc:  # noqa: BLE001 — download/parse is best-effort
            logger.info("XBRL parse for %s failed: %s", filing.xbrl_url, exc)

    if not raw_items and filing.pdf_url:
        try:
            from app.ingestion import pdf_financials  # lazy — see module note

            pdf_bytes = await _download(filing.pdf_url)
            raw_items = pdf_financials.extract_statement_from_pdf(pdf_bytes, statement_type)
        except Exception as exc:  # noqa: BLE001 — incl. ModuleNotFoundError for pdfplumber
            logger.info("PDF parse for %s skipped/failed: %s", filing.pdf_url, exc)

    return [
        {
            "label": it["label"],
            "value": it["value"],
            "period_end": filing.period_end,
            "period_type": period_type,
        }
        for it in raw_items
    ]
