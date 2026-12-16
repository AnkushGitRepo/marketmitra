"""SQLAlchemy ORM models — the Postgres-backed storage mirror of app.schemas.

One table per pydantic model in app/schemas.py, plus a `source_tier` column
on every table whose data can come from more than one tier, so a stored
record always shows which tier produced it.
"""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    false,
    func,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class CompanyMasterORM(Base):
    """The full NSE-listed-equity symbol/name list, for search (see
    app/ingestion/company_master.py) — distinct from CompanyORM, which
    only gets a row once something actually queries that company's data."""

    __tablename__ = "company_master"

    symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(256))
    isin: Mapped[str | None] = mapped_column(String(16), index=True)
    series: Mapped[str | None] = mapped_column(String(8))
    listing_date: Mapped[date | None] = mapped_column(Date)
    face_value: Mapped[float | None] = mapped_column(Numeric(12, 4))
    is_sme: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class CompanyORM(Base):
    __tablename__ = "companies"

    id: Mapped[int] = mapped_column(primary_key=True)
    nse_symbol: Mapped[str | None] = mapped_column(String(32), unique=True, index=True)
    bse_code: Mapped[str | None] = mapped_column(String(16), unique=True, index=True)
    isin: Mapped[str | None] = mapped_column(String(16), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(256))
    industry: Mapped[str | None] = mapped_column(String(128))
    sector: Mapped[str | None] = mapped_column(String(128))
    about: Mapped[str | None] = mapped_column(String(2000))
    source_tier: Mapped[str | None] = mapped_column(String(32))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    financial_line_items: Mapped[list[FinancialLineItemORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )
    ratios: Mapped[list[RatioORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )
    shareholding_entries: Mapped[list[ShareholdingEntryORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )
    peer_comparisons: Mapped[list[PeerComparisonORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )
    price_history: Mapped[list[PriceHistoryPointORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )
    documents: Mapped[list[DocumentReferenceORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )
    announcements: Mapped[list[CompanyAnnouncementORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )
    insights: Mapped[list[CompanyInsightORM]] = relationship(
        back_populates="company", cascade="all, delete-orphan"
    )


class FinancialLineItemORM(Base):
    __tablename__ = "financial_line_items"
    __table_args__ = (
        UniqueConstraint(
            "company_id", "statement_type", "period_type", "period_end", "label",
            name="uq_financial_line_item",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    statement_type: Mapped[str] = mapped_column(String(32))
    period_type: Mapped[str] = mapped_column(String(16))
    period_end: Mapped[date] = mapped_column(Date)
    label: Mapped[str] = mapped_column(String(128))
    value: Mapped[float | None] = mapped_column(Numeric(20, 4))
    unit: Mapped[str] = mapped_column(String(16), default="INR_CR")
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="financial_line_items")


class RatioORM(Base):
    __tablename__ = "ratios"
    __table_args__ = (
        UniqueConstraint("company_id", "name", "as_of", name="uq_ratio"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(64))
    value: Mapped[float | None] = mapped_column(Numeric(20, 4))
    unit: Mapped[str | None] = mapped_column(String(16))
    as_of: Mapped[date] = mapped_column(Date)
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="ratios")


class PeerComparisonORM(Base):
    """One peer's row in a company's peer-comparison table (Screener's
    #peers section), including the company itself as one row."""

    __tablename__ = "peer_comparisons"
    __table_args__ = (
        UniqueConstraint(
            "company_id", "peer_symbol", "as_of", name="uq_peer_comparison"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    peer_symbol: Mapped[str] = mapped_column(String(32))
    peer_name: Mapped[str] = mapped_column(String(256))
    is_target: Mapped[bool] = mapped_column(default=False)
    cmp: Mapped[float | None] = mapped_column(Numeric(16, 4))
    pe: Mapped[float | None] = mapped_column(Numeric(12, 4))
    market_cap: Mapped[float | None] = mapped_column(Numeric(20, 4))
    div_yield: Mapped[float | None] = mapped_column(Numeric(8, 4))
    net_profit_qtr: Mapped[float | None] = mapped_column(Numeric(16, 4))
    qtr_profit_var_pct: Mapped[float | None] = mapped_column(Numeric(10, 4))
    sales_qtr: Mapped[float | None] = mapped_column(Numeric(16, 4))
    qtr_sales_var_pct: Mapped[float | None] = mapped_column(Numeric(10, 4))
    roce_pct: Mapped[float | None] = mapped_column(Numeric(8, 4))
    as_of: Mapped[date] = mapped_column(Date)
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="peer_comparisons")


class ShareholdingEntryORM(Base):
    __tablename__ = "shareholding_entries"
    __table_args__ = (
        UniqueConstraint(
            "company_id", "category", "quarter_end", name="uq_shareholding_entry"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    category: Mapped[str] = mapped_column(String(64))
    percentage: Mapped[float] = mapped_column(Numeric(6, 3))
    quarter_end: Mapped[date] = mapped_column(Date)
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="shareholding_entries")


class PriceHistoryPointORM(Base):
    __tablename__ = "price_history"
    __table_args__ = (
        UniqueConstraint(
            "company_id", "exchange", "trade_date", name="uq_price_history_point"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    exchange: Mapped[str] = mapped_column(String(8))
    trade_date: Mapped[date] = mapped_column(Date)
    open: Mapped[float | None] = mapped_column(Numeric(16, 4))
    high: Mapped[float | None] = mapped_column(Numeric(16, 4))
    low: Mapped[float | None] = mapped_column(Numeric(16, 4))
    close: Mapped[float | None] = mapped_column(Numeric(16, 4))
    volume: Mapped[int | None]
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="price_history")


class IpoORM(Base):
    """An IPO's calendar + subscription + grey-market premium (ADR 0017).
    Deduped on `slug`. GMP fields are an unofficial grey-market estimate,
    labelled as such everywhere they surface."""

    __tablename__ = "ipos"

    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(160), unique=True)
    name: Mapped[str] = mapped_column(String(256))
    source_url: Mapped[str | None] = mapped_column(String(512))
    category: Mapped[str] = mapped_column(String(16))  # mainboard | sme
    status: Mapped[str] = mapped_column(String(16), index=True)  # upcoming | open | closed | listed

    price: Mapped[float | None] = mapped_column(Numeric(12, 2))
    ipo_size_cr: Mapped[float | None] = mapped_column(Numeric(14, 2))
    lot_size: Mapped[int | None]
    rating: Mapped[int | None]  # 0-5 "fire" rating from the aggregator
    subscription_times: Mapped[float | None] = mapped_column(Numeric(12, 2))
    # Category-wise subscription multiples (#285), the latest bidding day on the aggregator's subscription page. Null = unknown.
    sub_qib: Mapped[float | None] = mapped_column(Numeric(12, 2))
    sub_nii: Mapped[float | None] = mapped_column(Numeric(12, 2))
    sub_snii: Mapped[float | None] = mapped_column(Numeric(12, 2))  # small NII: above Rs 2 lakh up to Rs 10 lakh
    sub_bnii: Mapped[float | None] = mapped_column(Numeric(12, 2))  # big NII: above Rs 10 lakh
    sub_retail: Mapped[float | None] = mapped_column(Numeric(12, 2))
    sub_as_of: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    anchor: Mapped[bool | None]

    gmp: Mapped[float | None] = mapped_column(Numeric(12, 2))
    gmp_pct: Mapped[float | None] = mapped_column(Numeric(8, 2))
    gmp_low: Mapped[float | None] = mapped_column(Numeric(12, 2))
    gmp_high: Mapped[float | None] = mapped_column(Numeric(12, 2))
    gmp_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    open_date: Mapped[date | None] = mapped_column(Date)
    close_date: Mapped[date | None] = mapped_column(Date)
    allotment_date: Mapped[date | None] = mapped_column(Date)
    listing_date: Mapped[date | None] = mapped_column(Date)

    source_tier: Mapped[str] = mapped_column(String(32), default="tier3_ipo_aggregator")
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class NewsItemORM(Base):
    """A single news headline (ADR 0015). URL is the dedup key. Sentiment is
    a VADER headline-tone label, not an analyst/market signal."""

    __tablename__ = "news_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    url: Mapped[str] = mapped_column(String(1024), unique=True)
    title: Mapped[str] = mapped_column(String(512))
    summary: Mapped[str | None] = mapped_column(String(2000))
    source: Mapped[str] = mapped_column(String(128))
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    sentiment: Mapped[str] = mapped_column(String(16))  # positive | neutral | negative
    sentiment_score: Mapped[float] = mapped_column(Numeric(6, 4))
    # Which method read the tone (#565): the free VADER word list, or Gemini Decision 2 when the operator set a key.
    sentiment_source: Mapped[str] = mapped_column(String(16), server_default="vader")
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    symbols: Mapped[list[NewsItemSymbolORM]] = relationship(
        back_populates="news_item", cascade="all, delete-orphan"
    )


class NewsItemSymbolORM(Base):
    """Many-to-many tag: which NSE symbol(s) a news item is about. Empty for
    a broad-feed item that matched no company."""

    __tablename__ = "news_item_symbols"
    __table_args__ = (
        UniqueConstraint("news_item_id", "symbol", name="uq_news_item_symbol"),
        Index("ix_news_item_symbols_symbol", "symbol"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    news_item_id: Mapped[int] = mapped_column(
        ForeignKey("news_items.id", ondelete="CASCADE")
    )
    symbol: Mapped[str] = mapped_column(String(32))

    news_item: Mapped[NewsItemORM] = relationship(back_populates="symbols")


class DocumentReferenceORM(Base):
    __tablename__ = "document_references"
    __table_args__ = (
        UniqueConstraint("company_id", "url", name="uq_document_reference_url"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    document_type: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(String(512))
    url: Mapped[str] = mapped_column(String(1024))
    period_end: Mapped[date | None] = mapped_column(Date)
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="documents")


class CompanyAnnouncementORM(Base):
    """A stock-exchange announcement or credit-rating link for a company (#365), read from Screener's Documents
    section. Kept as history (a refresh adds new ones and never rewrites old ones); `category` comes from
    `app.ingestion.announcements.categorise_announcement`."""

    __tablename__ = "company_announcements"
    __table_args__ = (
        UniqueConstraint("company_id", "url", "title", name="uq_company_announcement"),
        Index("ix_company_announcements_company_date", "company_id", "announced_on"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    announced_on: Mapped[date | None] = mapped_column(Date)
    title: Mapped[str] = mapped_column(String(512))
    summary: Mapped[str | None] = mapped_column(String(1000))
    category: Mapped[str] = mapped_column(String(32))
    url: Mapped[str] = mapped_column(String(1024))
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="announcements")


class CompanyInsightORM(Base):
    """One machine-generated pro or con from Screener's checklist (#365). A current snapshot: a refresh replaces
    the company's whole set."""

    __tablename__ = "company_insights"
    __table_args__ = (
        UniqueConstraint("company_id", "kind", "text", name="uq_company_insight"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(8))
    text: Mapped[str] = mapped_column(String(1000))
    source_tier: Mapped[str] = mapped_column(String(32))
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    company: Mapped[CompanyORM] = relationship(back_populates="insights")


class ScreenerMetricsORM(Base):
    """One row per NSE-listed company, refreshed wholesale by the bulk
    screener-universe job (scripts/refresh_screener_universe.py, via
    POST /screener/ingest) — see ADR 0025. Deliberately NOT the same shape
    as RatioORM (EAV: one row per named ratio per company per date, right
    for "whatever Screener's per-company widget happened to show," wrong
    for "filter/sort across the whole universe"). This table exists
    specifically to be filtered and indexed across ~2,570 companies at
    once; RatioORM/PeerComparisonORM are untouched and keep serving the
    per-company lazy stock-detail-page path exactly as before.

    Keyed by `symbol` like CompanyMasterORM (a standalone reference table,
    not a child of `companies` via FK) since this table is refreshed
    independently of the lazy `companies`/`ratios` population path."""

    __tablename__ = "screener_metrics"

    symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(256))
    sector: Mapped[str | None] = mapped_column(String(128), index=True)
    industry: Mapped[str | None] = mapped_column(String(128), index=True)

    market_cap: Mapped[float | None] = mapped_column(Numeric(20, 4), index=True)
    current_price: Mapped[float | None] = mapped_column(Numeric(16, 4))
    pe: Mapped[float | None] = mapped_column(Numeric(12, 4), index=True)
    book_value: Mapped[float | None] = mapped_column(Numeric(16, 4))
    pb: Mapped[float | None] = mapped_column(Numeric(12, 4), index=True)
    dividend_yield: Mapped[float | None] = mapped_column(Numeric(8, 4), index=True)
    roce: Mapped[float | None] = mapped_column(Numeric(8, 4), index=True)
    roe: Mapped[float | None] = mapped_column(Numeric(8, 4), index=True)
    face_value: Mapped[float | None] = mapped_column(Numeric(12, 4))
    debt_to_equity: Mapped[float | None] = mapped_column(Numeric(10, 4), index=True)
    sales_growth_3y_cagr: Mapped[float | None] = mapped_column(Numeric(8, 4), index=True)
    profit_growth_3y_cagr: Mapped[float | None] = mapped_column(Numeric(8, 4), index=True)

    # ok = fully parsed; partial = page fetched but a section (e.g. balance
    # sheet) didn't parse, so some derived fields are null; failed = the
    # page fetch itself failed, this row was NOT updated this run (fetched_at
    # still reflects the last successful scrape). Callers should treat
    # 'failed' rows as stale, not as "confirmed no data."
    fetch_status: Mapped[str] = mapped_column(String(16), default="ok")
    source_tier: Mapped[str] = mapped_column(String(32), default="tier3_screener_bulk")
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # Per-source freshness. The daily quote job owns market_cap / current_price
    # / pe / pb / dividend_yield (quote_updated_at); the stalest-first
    # Screener.in job owns the rest (fundamentals_updated_at). NULL = never.
    quote_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    fundamentals_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)


class MfSchemeORM(Base):
    """A mutual fund scheme (one row per AMFI scheme code — each plan/option
    is its own scheme). Master data from AMFI NAVAll (ADR 0067)."""

    __tablename__ = "mf_schemes"

    scheme_code: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(300))
    base_name: Mapped[str] = mapped_column(String(300), index=True)
    fund_house: Mapped[str] = mapped_column(String(160), index=True)
    scheme_type: Mapped[str] = mapped_column(String(16))  # open_ended | close_ended | interval
    category: Mapped[str] = mapped_column(String(32), index=True)
    sub_category: Mapped[str | None] = mapped_column(String(96), index=True)
    plan: Mapped[str] = mapped_column(String(8))  # direct | regular
    option: Mapped[str] = mapped_column(String(8))  # growth | idcw | other
    isin_growth: Mapped[str | None] = mapped_column(String(12), index=True)
    isin_reinvest: Mapped[str | None] = mapped_column(String(12))
    latest_nav: Mapped[float | None] = mapped_column(Numeric(18, 6))
    latest_nav_date: Mapped[date | None] = mapped_column(Date)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    # Set once NAV history has been fetched (even if the source had none), so the
    # backfill queue never depends on how many rows daily ingest has added.
    history_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class MfNavORM(Base):
    """One NAV per scheme per day."""

    __tablename__ = "mf_nav"

    scheme_code: Mapped[int] = mapped_column(
        ForeignKey("mf_schemes.scheme_code", ondelete="CASCADE"), primary_key=True
    )
    nav_date: Mapped[date] = mapped_column(Date, primary_key=True)
    nav: Mapped[float] = mapped_column(Numeric(18, 6))


class MfMetricsORM(Base):
    """Returns and risk ratios computed from mf_nav (app/services/mf_metrics.py).
    Null means "not enough history", never a guess."""

    __tablename__ = "mf_metrics"

    scheme_code: Mapped[int] = mapped_column(
        ForeignKey("mf_schemes.scheme_code", ondelete="CASCADE"), primary_key=True
    )
    as_of: Mapped[date] = mapped_column(Date)
    ret_1m: Mapped[float | None] = mapped_column(Numeric(10, 4))
    ret_3m: Mapped[float | None] = mapped_column(Numeric(10, 4))
    ret_6m: Mapped[float | None] = mapped_column(Numeric(10, 4))
    ret_1y: Mapped[float | None] = mapped_column(Numeric(10, 4), index=True)
    ret_3y: Mapped[float | None] = mapped_column(Numeric(10, 4), index=True)
    ret_5y: Mapped[float | None] = mapped_column(Numeric(10, 4), index=True)
    ret_10y: Mapped[float | None] = mapped_column(Numeric(10, 4))
    std_dev_3y: Mapped[float | None] = mapped_column(Numeric(10, 4))
    sharpe_3y: Mapped[float | None] = mapped_column(Numeric(10, 4))
    sortino_3y: Mapped[float | None] = mapped_column(Numeric(10, 4))
    max_drawdown_3y: Mapped[float | None] = mapped_column(Numeric(10, 4))
    sip_xirr_3y: Mapped[float | None] = mapped_column(Numeric(10, 4))
    sip_xirr_5y: Mapped[float | None] = mapped_column(Numeric(10, 4))
    computed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class MfFactsheetORM(Base):
    """Disclosed (not computed) fund facts: expense ratio, AUM, exit load,
    manager, benchmark. Every row carries its `source` and `as_of`."""

    __tablename__ = "mf_factsheet"

    scheme_code: Mapped[int] = mapped_column(
        ForeignKey("mf_schemes.scheme_code", ondelete="CASCADE"), primary_key=True
    )
    expense_ratio: Mapped[float | None] = mapped_column(Numeric(6, 3))  # total TER, percent
    aum_cr: Mapped[float | None] = mapped_column(Numeric(16, 2))
    exit_load: Mapped[str | None] = mapped_column(String(300))
    fund_manager: Mapped[str | None] = mapped_column(String(300))
    benchmark: Mapped[str | None] = mapped_column(String(200))
    launch_date: Mapped[date | None] = mapped_column(Date)
    as_of: Mapped[date | None] = mapped_column(Date)
    source: Mapped[str] = mapped_column(String(64))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class StockSipMetricsORM(Base):
    """Precomputed whole-share historical Stock SIP metrics per NSE symbol
    (issue #462, ADR 0088). Populated nightly after market close by
    `scripts/refresh_stock_sips.py` assuming a ₹5,000/month split-adjusted baseline.
    """

    __tablename__ = "stock_sip_metrics"

    symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    company_name: Mapped[str | None] = mapped_column(String(200))
    sector: Mapped[str | None] = mapped_column(String(100), index=True)
    market_cap: Mapped[float | None] = mapped_column(Numeric(16, 2), index=True)
    market_cap_tier: Mapped[str | None] = mapped_column(String(16), index=True)
    current_price: Mapped[float | None] = mapped_column(Numeric(14, 2), index=True)
    avg_daily_volume: Mapped[int | None] = mapped_column(BigInteger, index=True)

    sip_xirr_1y: Mapped[float | None] = mapped_column(Numeric(10, 2), index=True)
    sip_xirr_3y: Mapped[float | None] = mapped_column(Numeric(10, 2), index=True)
    sip_xirr_5y: Mapped[float | None] = mapped_column(Numeric(10, 2), index=True)
    sip_xirr_10y: Mapped[float | None] = mapped_column(Numeric(10, 2), index=True)

    total_invested_5y: Mapped[float | None] = mapped_column(Numeric(14, 2))
    corpus_1y: Mapped[float | None] = mapped_column(Numeric(16, 2))
    corpus_3y: Mapped[float | None] = mapped_column(Numeric(16, 2))
    corpus_5y: Mapped[float | None] = mapped_column(Numeric(16, 2))
    corpus_10y: Mapped[float | None] = mapped_column(Numeric(16, 2))

    max_sip_drawdown_5y: Mapped[float | None] = mapped_column(Numeric(8, 2))
    nifty50_sip_alpha_5y: Mapped[float | None] = mapped_column(Numeric(10, 2))
    rolling_3y_consistency_pct: Mapped[float | None] = mapped_column(Numeric(6, 2))
    min_single_share_sip: Mapped[float | None] = mapped_column(Numeric(14, 2))

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
