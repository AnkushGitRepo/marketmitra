"""Ties the three ingestion tiers to Postgres storage: check the DB cache
first, only call out to the ingestion tiers when data is missing or stale,
and persist whatever the fallback chain returns with its source_tier intact.

**Current real coverage, stated plainly:**
- Quotes/price history: Tier 1 (BSE via bsedata; NSE via nsepython, though
  NSE itself is frequently blocked — see tier1_nse_bse.py) falling back to
  Tier 2 (yfinance). Both genuinely wired and tested.
- Ratios: Tier 3 (Screener.in) only for now — Tiers 1/2 don't expose a
  comparable set of named/computed ratios (P/E, ROCE, etc.) as raw data,
  so there is nothing for them to resolve here yet.
- Shareholding pattern: Tier 1 (direct NSE endpoint) falling back to
  Tier 3 (Screener.in). Tier 1's parsing is defensive/unverified end-to-end
  (see tier1_nse_bse.py); Tier 3's is verified working.
- Financial statements (P&L/balance sheet/cash flow): Tier 1 for the latest
  period, Tier 3 (Screener.in) for the history. `filing_discovery.py` finds
  the most recent NSE/BSE results filing (XBRL preferred, PDF fallback),
  `xbrl_parser`/`pdf_financials` extract it; if that yields nothing the
  Screener scrape serves as before. The NSE fetch is unverified live from
  a blocked environment (ADR 0011) — parsers are fixture-tested and every
  failure collapses to "Tier 1 had nothing", so there's no regression.
- About (business description) and peer comparison: Tier 3 (Screener.in)
  only — neither has a Tier 1/2 equivalent.
- Documents: Tier 3 only, and only annual reports specifically — Screener's
  Documents section links directly to BSE-hosted PDFs, so this doesn't need
  the Tier 1 filing-URL discovery step above (that's still open for other
  document types / for driving financial-statement extraction directly).
"""

from __future__ import annotations

import logging
from datetime import UTC, date, datetime, timedelta
from typing import Literal, NamedTuple

from sqlalchemy import Select, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import (
    CompanyAnnouncementORM,
    CompanyInsightORM,
    CompanyORM,
    DocumentReferenceORM,
    FinancialLineItemORM,
    PeerComparisonORM,
    PriceHistoryPointORM,
    RatioORM,
    ScreenerMetricsORM,
    ShareholdingEntryORM,
)
from app.ingestion import filing_discovery, tier1_nse_bse, tier2_yfinance, yahoo_enterprise
from app.ingestion.orchestrator import TieredResolver, resolve_with_fallback
from app.ingestion.tier3_screener_scrapling import scraper as tier3
from app.schemas import DocumentType, PeriodType, SourceTier, StatementType

logger = logging.getLogger("fundamentals.service")
_settings = get_settings()


async def get_or_create_company(
    session: AsyncSession, nse_symbol: str | None = None, bse_code: str | None = None
) -> CompanyORM:
    stmt = select(CompanyORM)
    if nse_symbol:
        stmt = stmt.where(CompanyORM.nse_symbol == nse_symbol)
    elif bse_code:
        stmt = stmt.where(CompanyORM.bse_code == bse_code)
    else:
        raise ValueError("nse_symbol or bse_code is required")

    existing = (await session.execute(stmt)).scalar_one_or_none()
    company = existing or await _create_company(session, stmt, nse_symbol, bse_code)
    return await _with_screener_classification(session, company)


async def _with_screener_classification(session: AsyncSession, company: CompanyORM) -> CompanyORM:
    """Sector and industry are asked for only when the row is created, so a company created with neither would keep
    the lender rules off for good (#959). The Screener universe job has both, so they are copied from there."""
    if company.sector or company.industry or not company.nse_symbol:
        return company
    stmt = select(ScreenerMetricsORM).where(ScreenerMetricsORM.symbol == company.nse_symbol)
    metrics = (await session.execute(stmt)).scalar_one_or_none()
    if metrics is None or not (metrics.sector or metrics.industry):
        return company
    company.sector, company.industry = metrics.sector, metrics.industry
    await session.commit()
    await session.refresh(company)
    return company


async def _create_company(
    session: AsyncSession,
    select_stmt: Select[tuple[CompanyORM]],
    nse_symbol: str | None,
    bse_code: str | None,
) -> CompanyORM:
    """A brand-new company's page fires ~10 concurrent requests (company,
    ratios, shareholding, peers, documents, financials x3, prices x4),
    every one of which reaches here at once when nothing exists yet — only
    one INSERT can win the unique nse_symbol/bse_code constraint, so every
    other concurrent caller must not treat the resulting IntegrityError as a
    real failure. On conflict, roll back and re-select: the row now exists,
    created by whichever request won the race."""
    resolvers = [
        TieredResolver(
            SourceTier.TIER1_NSE_BSE, lambda: _resolve_tier1_quote(nse_symbol, bse_code), "quote",
        ),
        TieredResolver(
            SourceTier.TIER2_YFINANCE,
            lambda: tier2_yfinance.get_quote_gap_fill(nse_symbol, bse_code),
            "quote-gap-fill",
        ),
    ]
    result = await resolve_with_fallback(
        {"name", "industry", "sector"}, resolvers, context_label=f"company:{nse_symbol or bse_code}"
    )

    name_tier = result.tier_for("name")
    company = CompanyORM(
        nse_symbol=nse_symbol,
        bse_code=bse_code,
        name=result.values.get("name") or nse_symbol or bse_code or "Unknown",
        industry=result.values.get("industry"),
        sector=result.values.get("sector"),
        # None (not a fabricated tier) when neither tier actually resolved a
        # name — e.g. NSE blocked and yfinance had no match either — so the
        # "Unknown"/symbol-as-name fallback above is never misattributed.
        source_tier=name_tier.value if name_tier else None,
    )
    session.add(company)
    try:
        await session.commit()
    except IntegrityError:
        # Lost the race — another concurrent request already created this
        # company. Not an error: roll back this session's failed insert and
        # hand back the row that won.
        await session.rollback()
        existing = (await session.execute(select_stmt)).scalar_one_or_none()
        if existing:
            return existing
        raise  # genuinely a different conflict (e.g. a stale unique index) — surface it
    await session.refresh(company)
    return company


async def _resolve_tier1_quote(nse_symbol: str | None, bse_code: str | None) -> dict:
    if nse_symbol:
        data = await tier1_nse_bse.get_nse_quote(nse_symbol)
        if data:
            return data
    if bse_code:
        return await tier1_nse_bse.get_bse_quote(bse_code)
    return {}


def _is_stale(fetched_at: datetime | None, ttl_hours: int) -> bool:
    if fetched_at is None:
        return True
    if fetched_at.tzinfo is None:
        fetched_at = fetched_at.replace(tzinfo=UTC)
    return datetime.now(UTC) - fetched_at > timedelta(hours=ttl_hours)


def _reread(stmt: Select) -> Select:
    """For the read that follows a write. The staleness check has already loaded these rows into the session, and
    without this the session hands back its own copies with the values from before the upsert (#950)."""
    return stmt.execution_options(populate_existing=True)


async def _latest_snapshot(session: AsyncSession, model: type, company_id: int, *order_by):
    """Ratios and peer comparisons are re-scraped daily, keyed into their
    upsert conflict target by (..., as_of) — so every calendar day this ran
    on adds a *new* row rather than replacing the previous one (as_of
    differs). Without narrowing to the most recent as_of, a caller gets
    every historical daily snapshot ever taken, not just the latest —
    surfaced as visibly duplicated rows on the stock page. Always call
    through this rather than a bare `WHERE company_id = ...` select."""
    latest_as_of = (
        select(func.max(model.as_of)).where(model.company_id == company_id).scalar_subquery()
    )
    stmt = (
        select(model)
        .where(model.company_id == company_id, model.as_of == latest_as_of)
        .order_by(*order_by)
    )
    return list((await session.execute(stmt)).scalars())


# One Yahoo fetch serves both the enterprise ratios and the balance-sheet cash/debt rows. Kept in memory per company so a
# failure (or a company Yahoo does not know) is not retried on every request: a hit lasts the ratios TTL, a miss an hour.
_ENTERPRISE_MISS_RETRY = timedelta(hours=1)
_enterprise_cache: dict[int, tuple[datetime, dict | None]] = {}


async def _enterprise_data(company: CompanyORM) -> dict | None:
    cached = _enterprise_cache.get(company.id)
    if cached is not None:
        fetched, data = cached
        ttl = timedelta(hours=_settings.ratios_cache_ttl_hours) if data is not None else _ENTERPRISE_MISS_RETRY
        if datetime.now(UTC) - fetched < ttl:
            return data
    data = await tier2_yfinance.get_enterprise_data(company.nse_symbol, company.bse_code)
    _enterprise_cache[company.id] = (datetime.now(UTC), data)
    return data


async def get_ratios(session: AsyncSession, company: CompanyORM) -> list[RatioORM]:
    """The latest ratios. A lender's stored enterprise figures are left out: a snapshot written before the company
    counted as one (#953) is still served while it is fresh, or for as long as Screener returns nothing newer."""
    ratios = await _get_ratios_base(session, company)
    if not yahoo_enterprise.is_lender(company.sector, company.industry):
        return ratios
    return [
        r
        for r in ratios
        if not (r.source_tier == SourceTier.TIER2_YFINANCE.value and r.name in yahoo_enterprise.ENTERPRISE_RATIO_NAMES)
    ]


async def _get_ratios_base(session: AsyncSession, company: CompanyORM) -> list[RatioORM]:
    existing = await _latest_snapshot(session, RatioORM, company.id, RatioORM.name)
    most_recent_fetch = existing[0].fetched_at if existing else None

    if existing and not _is_stale(most_recent_fetch, _settings.ratios_cache_ttl_hours):
        return existing

    if not company.nse_symbol:
        return existing  # Screener needs an NSE-style symbol; nothing more to try

    scraped = await tier3.fetch_ratios(company.nse_symbol)
    today = datetime.now(UTC).date()
    for item in scraped:
        stmt = (
            insert(RatioORM)
            .values(
                company_id=company.id,
                name=item["name"],
                value=item["value"],
                unit=item["unit"],
                as_of=today,
                source_tier=SourceTier.TIER3_SCREENER.value,
            )
            .on_conflict_do_update(
                index_elements=["company_id", "name", "as_of"],
                set_={"value": item["value"], "unit": item["unit"], "fetched_at": func.now()},
            )
        )
        await session.execute(stmt)

    # Enterprise value, cash, debt, net debt and EV/EBITDA (#365), best-effort from Yahoo: a miss leaves the Screener ratios as they are.
    enterprise = await _enterprise_data(company)
    for item in yahoo_enterprise.enterprise_ratios(enterprise["info"], company.sector, company.industry) if enterprise else []:
        await session.execute(
            insert(RatioORM)
            .values(
                company_id=company.id,
                name=item["name"],
                value=item["value"],
                unit=item["unit"],
                as_of=today,
                source_tier=SourceTier.TIER2_YFINANCE.value,
            )
            .on_conflict_do_update(
                index_elements=["company_id", "name", "as_of"],
                set_={"value": item["value"], "unit": item["unit"], "fetched_at": func.now()},
            )
        )
    await session.commit()

    return await _latest_snapshot(session, RatioORM, company.id, RatioORM.name)


async def get_shareholding(session: AsyncSession, company: CompanyORM) -> list[ShareholdingEntryORM]:
    stmt = (
        select(ShareholdingEntryORM)
        .where(ShareholdingEntryORM.company_id == company.id)
        .order_by(ShareholdingEntryORM.quarter_end.desc())
    )
    existing = list((await session.execute(stmt)).scalars())
    if existing and not _is_stale(existing[0].fetched_at, _settings.ratios_cache_ttl_hours):
        return existing

    resolvers = []
    if company.nse_symbol:
        resolvers.append(
            TieredResolver(
                SourceTier.TIER1_NSE_BSE,
                lambda: _nse_shareholding_as_field_dict(company.nse_symbol),
                "shareholding",
            )
        )
        resolvers.append(
            TieredResolver(
                SourceTier.TIER3_SCREENER,
                lambda: _screener_shareholding_as_field_dict(company.nse_symbol),
                "shareholding",
            )
        )

    if not resolvers:
        return existing

    result = await resolve_with_fallback(
        {"entries"}, resolvers, context_label=f"shareholding:{company.nse_symbol}"
    )
    entries = result.values.get("entries") or []
    source_tier = result.tier_for("entries") or SourceTier.TIER3_SCREENER

    for entry in entries:
        stmt = (
            insert(ShareholdingEntryORM)
            .values(
                company_id=company.id,
                category=entry["category"],
                percentage=entry["percentage"],
                quarter_end=entry["quarter_end"] or datetime.now(UTC).date(),
                source_tier=source_tier.value,
            )
            .on_conflict_do_update(
                index_elements=["company_id", "category", "quarter_end"],
                set_={"percentage": entry["percentage"], "fetched_at": func.now()},
            )
        )
        await session.execute(stmt)
    await session.commit()

    stmt = (
        select(ShareholdingEntryORM)
        .where(ShareholdingEntryORM.company_id == company.id)
        .order_by(ShareholdingEntryORM.quarter_end.desc())
    )
    return list((await session.execute(_reread(stmt))).scalars())


async def _nse_shareholding_as_field_dict(nse_symbol: str) -> dict:
    entries = await tier1_nse_bse.get_shareholding_pattern(nse_symbol)
    return {"entries": entries} if entries else {}


async def _screener_shareholding_as_field_dict(nse_symbol: str) -> dict:
    entries = await tier3.fetch_shareholding(nse_symbol)
    return {"entries": entries} if entries else {}


async def _upsert_financial_items(
    session: AsyncSession,
    company: CompanyORM,
    statement_type: StatementType,
    items: list[dict],
    source_tier: SourceTier,
) -> None:
    for item in items:
        period_end = item.get("period_end")
        if period_end is None:
            continue
        period_type = item["period_type"]
        stmt = (
            insert(FinancialLineItemORM)
            .values(
                company_id=company.id,
                statement_type=statement_type.value,
                period_type=period_type.value if hasattr(period_type, "value") else str(period_type),
                period_end=period_end,
                label=item["label"],
                value=item["value"],
                source_tier=source_tier.value,
            )
            .on_conflict_do_update(
                index_elements=["company_id", "statement_type", "period_type", "period_end", "label"],
                set_={
                    "value": item["value"],
                    "source_tier": source_tier.value,
                    "fetched_at": func.now(),
                },
            )
        )
        await session.execute(stmt)


async def get_financial_statement(
    session: AsyncSession, company: CompanyORM, statement_type: StatementType
) -> list[FinancialLineItemORM]:
    items = await _get_financial_statement_base(session, company, statement_type)
    if statement_type is not StatementType.BALANCE_SHEET:
        return items
    if yahoo_enterprise.is_lender(company.sector, company.industry):
        return _without_yahoo_cash_and_debt(items)
    if not company.nse_symbol:
        return items
    return await _with_yahoo_cash_and_debt(session, company, items)


def _is_yahoo_cash_or_debt(item: FinancialLineItemORM) -> bool:
    return item.source_tier == SourceTier.TIER2_YFINANCE.value and item.label in (
        yahoo_enterprise.DEBT_LABEL,
        yahoo_enterprise.CASH_LABEL,
    )


def _without_yahoo_cash_and_debt(items: list[FinancialLineItemORM]) -> list[FinancialLineItemORM]:
    """A lender's balance sheet: rows stored before the company counted as one (#953) stay in the table, unserved."""
    return [i for i in items if not _is_yahoo_cash_or_debt(i)]


def _yahoo_rows_are_fresh(items: list[FinancialLineItemORM]) -> bool:
    ours = [i for i in items if _is_yahoo_cash_or_debt(i)]
    return bool(ours) and not _is_stale(max(i.fetched_at for i in ours), _settings.financials_cache_ttl_hours)


async def _with_yahoo_cash_and_debt(
    session: AsyncSession, company: CompanyORM, items: list[FinancialLineItemORM]
) -> list[FinancialLineItemORM]:
    """The balance sheet with Yahoo's annual ``Total Debt`` and ``Cash and Short-Term Investments`` added (#365), which
    Screener's balance sheet has no cash line for. Best-effort: when Yahoo has nothing, the statement is returned as it was.
    Not called for lenders, whose debt and cash are the business, so net debt would mislead."""
    if _yahoo_rows_are_fresh(items):
        return items
    enterprise = await _enterprise_data(company)
    rows = yahoo_enterprise.balance_sheet_items(enterprise["balance_sheet"]) if enterprise else []
    if not rows:
        return items
    await _upsert_financial_items(session, company, StatementType.BALANCE_SHEET, rows, SourceTier.TIER2_YFINANCE)
    await session.commit()
    return await _read_statement(session, company, StatementType.BALANCE_SHEET)


async def _read_statement(
    session: AsyncSession, company: CompanyORM, statement_type: StatementType
) -> list[FinancialLineItemORM]:
    stmt = (
        select(FinancialLineItemORM)
        .where(
            FinancialLineItemORM.company_id == company.id,
            FinancialLineItemORM.statement_type == statement_type.value,
        )
        .order_by(FinancialLineItemORM.period_end.desc())
    )
    return list((await session.execute(_reread(stmt))).scalars())


async def _get_financial_statement_base(
    session: AsyncSession, company: CompanyORM, statement_type: StatementType
) -> list[FinancialLineItemORM]:
    stmt = (
        select(FinancialLineItemORM)
        .where(
            FinancialLineItemORM.company_id == company.id,
            FinancialLineItemORM.statement_type == statement_type.value,
        )
        .order_by(FinancialLineItemORM.period_end.desc())
    )
    existing = list((await session.execute(stmt)).scalars())
    # The last read of any row, not of the newest period: a filed interim row that no refresh rewrites would
    # otherwise force one on every request (#985). Yahoo's rows are refreshed on their own.
    fetched = [i.fetched_at for i in existing if not _is_yahoo_cash_or_debt(i)]
    if fetched and not _is_stale(max(fetched), _settings.financials_cache_ttl_hours):
        return existing

    if not company.nse_symbol:
        return existing

    # Tier 1: the actual NSE/BSE results filing for the latest period. If it
    # yields enough to be useful, store it; the Screener scrape is then skipped
    # only when its history is already held, as a filing is one period (#997).
    #
    # "Enough" is a real gate, not a formality: our XBRL tag map is tuned to
    # a general commercial Ind-AS taxonomy (see xbrl_parser.py) and banks in
    # particular report P&L under a different tag set — a bank filing
    # typically maps to only 2 of our ~12 known labels (e.g. Other Income,
    # Tax Expense), which would otherwise show up as a column that's
    # entirely "—" apart from those two rows, sitting next to Tier 3's fully
    # populated annual columns. Below this threshold, Tier 3 alone (which
    # always reports a consistent field set) is strictly more useful than a
    # mostly-empty "extra" column.
    _MIN_USEFUL_TIER1_ITEMS = 4

    # The Ratios section (working-capital days and similar) is a Screener-only table with no filing behind it.
    filing = (
        None
        if statement_type is StatementType.RATIOS
        else await filing_discovery.discover_latest_financial_filing(
            company.nse_symbol, company.bse_code
        )
    )
    tier1_items = (
        await filing_discovery.extract_tier1_line_items(filing, statement_type) if filing else []
    )
    filed = len(tier1_items) >= _MIN_USEFUL_TIER1_ITEMS
    # An interim cash flow is one part-year column, so Screener is still read for the years (#985).
    part_year_cash = statement_type is StatementType.CASH_FLOW and all(
        item["period_type"] is not PeriodType.ANNUAL for item in tier1_items
    )
    has_history = any(i.source_tier == SourceTier.TIER3_SCREENER.value for i in existing)
    if not filed or part_year_cash or not has_history:
        scraped = await tier3.fetch_financial_statement(company.nse_symbol, statement_type)
        await _upsert_financial_items(
            session, company, statement_type, scraped, SourceTier.TIER3_SCREENER
        )
    if filed:
        await _upsert_financial_items(
            session, company, statement_type, tier1_items, SourceTier.TIER1_NSE_BSE
        )
    await session.commit()
    return await _read_statement(session, company, statement_type)


_PRICE_PERIOD_LOOKBACK: dict[str, timedelta] = {
    "1mo": timedelta(days=30),
    "6mo": timedelta(days=182),
    "1y": timedelta(days=365),
    "5y": timedelta(days=365 * 5),
}

# Always ingest at this width from yfinance regardless of which period was
# requested, so every supported UI range (1mo/6mo/1y/5y) can later be served
# by slicing the same cached rows. Previously this ingested at whichever
# period happened to trigger the *first* fetch for a company, and the read
# path never filtered by period at all — every range read back the same
# unfiltered rows, so the range tabs only relabeled the chart's x-axis
# without changing the plotted series.
_PRICE_INGEST_PERIOD = "5y"


def price_period_cutoff(period: str, today: date) -> date:
    """The oldest trade_date to include for a given UI period ('1mo' /
    '6mo' / '1y' / '5y'). An unrecognized period falls back to '1y' rather
    than raising, matching the API route's own default."""
    return today - _PRICE_PERIOD_LOOKBACK.get(period, _PRICE_PERIOD_LOOKBACK["1y"])


async def _upsert_price_points(session: AsyncSession, company: CompanyORM, points: list[dict]) -> None:
    """Writes a whole history in one statement. One per bar was ~1,240 round trips per symbol, which took
    requests past the app's 15 s limit (#944). Five years is far below asyncpg's 32,767-parameter limit."""
    # Postgres rejects a statement that touches a row twice, so the last bar of a repeated day wins.
    by_day = {point["trade_date"]: point for point in points}
    if not by_day:
        return
    exchange = "NSE" if company.nse_symbol else "BSE"
    # Date order, so two requests writing the same company take row locks in the same order.
    rows = [
        {
            "company_id": company.id,
            "exchange": exchange,
            **by_day[day],
            "source_tier": SourceTier.TIER2_YFINANCE.value,
        }
        for day in sorted(by_day)
    ]
    stmt = insert(PriceHistoryPointORM).values(rows)
    # The whole bar: Yahoo re-adjusts past prices after splits and dividends.
    replaced = ("open", "high", "low", "close", "volume", "source_tier")
    await session.execute(
        stmt.on_conflict_do_update(
            index_elements=["company_id", "exchange", "trade_date"],
            set_={**{column: stmt.excluded[column] for column in replaced}, "fetched_at": func.now()},
        )
    )


# When Yahoo answers with nothing (or nothing as new as what is stored), no row's `fetched_at` moves, so every
# request would fetch again (#951). Kept in memory per company, like `_enterprise_cache`. Short, because a failed
# fetch looks the same as no data.
_PRICE_MISS_RETRY = timedelta(minutes=15)
_price_misses: dict[int, datetime] = {}


def _missed_recently(company_id: int) -> bool:
    missed = _price_misses.get(company_id)
    return missed is not None and datetime.now(UTC) - missed < _PRICE_MISS_RETRY


# The newest stored bar a deferred read will show first. Older rows would leave the short ranges empty, so those
# reads wait. Ten days covers a weekend with market holidays.
_DEFERRABLE_AGE = timedelta(days=10)

HistoryState = Literal["refresh-due", "not-updated"]


class PriceHistory(NamedTuple):
    """`state` is None when the rows are current: otherwise whether another read would refresh them."""

    points: list[PriceHistoryPointORM]
    state: HistoryState | None


async def get_price_history(
    session: AsyncSession, company: CompanyORM, period: str = "1y", defer_refresh: bool = False
) -> PriceHistory:
    """Stale rows are refreshed from Yahoo inside this read. `defer_refresh` is for a page a person is reading
    (#1069): recently stored rows are returned at once, marked `refresh-due`, and the caller
    makes an ordinary read to refresh them."""
    company_id = company.id
    latest_stmt = (
        select(PriceHistoryPointORM)
        .where(PriceHistoryPointORM.company_id == company_id)
        .order_by(PriceHistoryPointORM.trade_date.desc())
        .limit(1)
    )
    latest = (await session.execute(latest_stmt)).scalar_one_or_none()
    today = datetime.now(UTC).date()
    cutoff = price_period_cutoff(period, today)

    stale = latest is None or _is_stale(latest.fetched_at, _settings.prices_cache_ttl_hours)
    due = stale and not _missed_recently(company_id)
    deferred = due and defer_refresh and latest is not None and latest.trade_date >= today - _DEFERRABLE_AGE
    if due and not deferred:
        stored_day = latest.trade_date if latest else None
        points = await tier2_yfinance.get_price_history(
            company.nse_symbol, company.bse_code, _PRICE_INGEST_PERIOD
        )
        await _upsert_price_points(session, company, points)
        await session.commit()
        newest_day = max((point["trade_date"] for point in points), default=None)
        if newest_day is None or (stored_day is not None and newest_day < stored_day):
            _price_misses[company_id] = datetime.now(UTC)
        else:
            _price_misses.pop(company_id, None)

    stmt = (
        select(PriceHistoryPointORM)
        .where(
            PriceHistoryPointORM.company_id == company_id,
            PriceHistoryPointORM.trade_date >= cutoff,
        )
        .order_by(PriceHistoryPointORM.trade_date.desc())
    )
    rows = list((await session.execute(_reread(stmt))).scalars())
    if deferred:
        return PriceHistory(rows, "refresh-due")
    return PriceHistory(rows, "not-updated" if stale and _missed_recently(company_id) else None)


async def get_about(session: AsyncSession, company: CompanyORM) -> str | None:
    """Business description text. Backfilled once and cached indefinitely
    (not TTL-refreshed like ratios/prices) — a company's About paragraph
    doesn't change often enough to justify re-scraping it on a schedule."""
    if company.about is not None:
        return company.about

    if not company.nse_symbol:
        return None

    about = await tier3.fetch_about(company.nse_symbol)
    if about is not None:
        company.about = about
        session.add(company)
        await session.commit()
    return about


async def get_peers(session: AsyncSession, company: CompanyORM) -> list[PeerComparisonORM]:
    existing = await _latest_snapshot(
        session, PeerComparisonORM, company.id, PeerComparisonORM.market_cap.desc().nullslast()
    )
    most_recent_fetch = existing[0].fetched_at if existing else None
    if existing and not _is_stale(most_recent_fetch, _settings.ratios_cache_ttl_hours):
        return existing

    if not company.nse_symbol:
        return existing

    scraped = await tier3.fetch_peers(company.nse_symbol)
    today = datetime.now(UTC).date()
    for peer in scraped:
        stmt = (
            insert(PeerComparisonORM)
            .values(
                company_id=company.id,
                peer_symbol=peer["symbol"],
                peer_name=peer["name"],
                is_target=peer["is_target"],
                cmp=peer["cmp"],
                pe=peer["pe"],
                market_cap=peer["market_cap"],
                div_yield=peer["div_yield"],
                net_profit_qtr=peer["net_profit_qtr"],
                qtr_profit_var_pct=peer["qtr_profit_var_pct"],
                sales_qtr=peer["sales_qtr"],
                qtr_sales_var_pct=peer["qtr_sales_var_pct"],
                roce_pct=peer["roce_pct"],
                as_of=today,
                source_tier=SourceTier.TIER3_SCREENER.value,
            )
            .on_conflict_do_update(
                index_elements=["company_id", "peer_symbol", "as_of"],
                set_={
                    "cmp": peer["cmp"],
                    "pe": peer["pe"],
                    "market_cap": peer["market_cap"],
                    "div_yield": peer["div_yield"],
                    "net_profit_qtr": peer["net_profit_qtr"],
                    "qtr_profit_var_pct": peer["qtr_profit_var_pct"],
                    "sales_qtr": peer["sales_qtr"],
                    "qtr_sales_var_pct": peer["qtr_sales_var_pct"],
                    "roce_pct": peer["roce_pct"],
                    "fetched_at": func.now(),
                },
            )
        )
        await session.execute(stmt)
    await session.commit()

    return await _latest_snapshot(
        session, PeerComparisonORM, company.id, PeerComparisonORM.market_cap.desc().nullslast()
    )


async def get_documents(session: AsyncSession, company: CompanyORM) -> list[DocumentReferenceORM]:
    """Currently populates annual reports only (see module docstring) — the
    other DocumentType values have no ingestion path yet."""
    stmt = (
        select(DocumentReferenceORM)
        .where(DocumentReferenceORM.company_id == company.id)
        .order_by(DocumentReferenceORM.period_end.desc().nullslast())
    )
    existing = list((await session.execute(stmt)).scalars())
    if existing or not company.nse_symbol:
        return existing

    scraped = await tier3.fetch_annual_reports(company.nse_symbol)
    for report in scraped:
        stmt = (
            insert(DocumentReferenceORM)
            .values(
                company_id=company.id,
                document_type=DocumentType.ANNUAL_REPORT.value,
                title=report["title"],
                url=report["url"],
                period_end=report["period_end"],
                source_tier=SourceTier.TIER3_SCREENER.value,
            )
            .on_conflict_do_nothing(index_elements=["company_id", "url"])
        )
        await session.execute(stmt)
    await session.commit()

    stmt = (
        select(DocumentReferenceORM)
        .where(DocumentReferenceORM.company_id == company.id)
        .order_by(DocumentReferenceORM.period_end.desc().nullslast())
    )
    return list((await session.execute(stmt)).scalars())


async def _announcements_for(
    session: AsyncSession, company: CompanyORM, limit: int
) -> list[CompanyAnnouncementORM]:
    stmt = (
        select(CompanyAnnouncementORM)
        .where(CompanyAnnouncementORM.company_id == company.id)
        .order_by(
            CompanyAnnouncementORM.announced_on.desc().nullslast(),
            CompanyAnnouncementORM.id.desc(),
        )
        .limit(limit)
    )
    return list((await session.execute(_reread(stmt))).scalars())


async def get_announcements(
    session: AsyncSession, company: CompanyORM, limit: int = 50
) -> list[CompanyAnnouncementORM]:
    """The company's recent exchange announcements (#365), newest first. Lazy refresh like the statements: when
    nothing is stored, or the newest row is older than the TTL, Screener's list is read again and any new
    announcements are added (existing ones are kept as history)."""
    existing = await _announcements_for(session, company, limit)
    newest_fetch = max((a.fetched_at for a in existing), default=None)
    if existing and not _is_stale(newest_fetch, _settings.announcements_cache_ttl_hours):
        return existing
    if not company.nse_symbol:
        return existing

    scraped = await tier3.fetch_announcements(company.nse_symbol)
    if not scraped:
        return existing
    for entry in scraped:
        await session.execute(
            insert(CompanyAnnouncementORM)
            .values(
                company_id=company.id,
                announced_on=entry["announced_on"],
                title=entry["title"],
                summary=entry["summary"],
                category=entry["category"],
                url=entry["url"],
                source_tier=SourceTier.TIER3_SCREENER.value,
            )
            .on_conflict_do_update(
                index_elements=["company_id", "url", "title"],
                set_={"fetched_at": func.now()},
            )
        )
    await session.commit()
    return await _announcements_for(session, company, limit)


async def get_insights(session: AsyncSession, company: CompanyORM) -> list[CompanyInsightORM]:
    """Screener's machine-generated pros and cons (#365). A current snapshot: when stale, the set is replaced."""
    stmt = select(CompanyInsightORM).where(CompanyInsightORM.company_id == company.id).order_by(
        CompanyInsightORM.kind.desc(), CompanyInsightORM.id
    )
    existing = list((await session.execute(stmt)).scalars())
    newest_fetch = max((i.fetched_at for i in existing), default=None)
    if existing and not _is_stale(newest_fetch, _settings.ratios_cache_ttl_hours):
        return existing
    if not company.nse_symbol:
        return existing

    scraped = await tier3.fetch_insights(company.nse_symbol)
    if not scraped:
        return existing
    await session.execute(delete(CompanyInsightORM).where(CompanyInsightORM.company_id == company.id))
    for entry in scraped:
        await session.execute(
            insert(CompanyInsightORM)
            .values(
                company_id=company.id,
                kind=entry["kind"],
                text=entry["text"],
                source_tier=SourceTier.TIER3_SCREENER.value,
            )
            .on_conflict_do_nothing(index_elements=["company_id", "kind", "text"])
        )
    await session.commit()
    return list((await session.execute(stmt)).scalars())
