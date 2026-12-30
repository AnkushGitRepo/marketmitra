from datetime import datetime

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db
from app.config import get_settings
from app.security import require_bearer
from app.services import screener_service as svc
from app.services import stock_sip_service as sip_svc
from app.services.board import resolve_board
from app.services.screener_rows import MAX_INGEST_ROWS, QuoteIngestRow, ScreenerIngestRow

router = APIRouter(prefix="/screener", tags=["screener"])
_settings = get_settings()
# An unknown sort column is refused (422), not quietly replaced by market cap.
_SORT_PATTERN = f"^({'|'.join(svc._NUMERIC_FIELDS)})$"


class ScreenerMetricOut(BaseModel):
    symbol: str
    name: str
    sector: str | None
    industry: str | None
    market_cap: float | None
    current_price: float | None
    pe: float | None
    book_value: float | None
    pb: float | None
    dividend_yield: float | None
    roce: float | None
    roe: float | None
    face_value: float | None
    debt_to_equity: float | None
    sales_growth_3y_cagr: float | None
    profit_growth_3y_cagr: float | None
    is_sme: bool = False
    fetch_status: str
    source_tier: str
    fetched_at: datetime
    quote_updated_at: datetime | None = None
    fundamentals_updated_at: datetime | None = None


def _to_out(row, is_sme: bool = False) -> ScreenerMetricOut:
    def f(v: object) -> float | None:
        return float(v) if v is not None else None

    return ScreenerMetricOut(
        symbol=row.symbol,
        name=row.name,
        sector=row.sector,
        industry=row.industry,
        market_cap=f(row.market_cap),
        current_price=f(row.current_price),
        pe=f(row.pe),
        book_value=f(row.book_value),
        pb=svc.shown_pb(f(row.book_value), f(row.pb)),
        dividend_yield=f(row.dividend_yield),
        roce=f(row.roce),
        roe=f(row.roe),
        face_value=f(row.face_value),
        debt_to_equity=f(row.debt_to_equity),
        sales_growth_3y_cagr=f(row.sales_growth_3y_cagr),
        profit_growth_3y_cagr=f(row.profit_growth_3y_cagr),
        is_sme=is_sme,
        fetch_status=row.fetch_status,
        source_tier=row.source_tier,
        fetched_at=row.fetched_at,
        quote_updated_at=getattr(row, "quote_updated_at", None),
        fundamentals_updated_at=getattr(row, "fundamentals_updated_at", None),
    )


@router.get("/facets")
async def get_screener_facets(
    sector: str | None = Query(default=None, max_length=128),
    board: str = Query(default="mainboard", pattern="^(mainboard|sme|all)$"),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """{ sectors, industries, sector_counts, industry_counts } — populates
    the Screener page's dropdowns from what's actually in the data, never a
    hand-maintained list. Pass `sector` to narrow `industries` to it."""
    return await svc.get_screener_facets(session, sector, board)


@router.get("/stats")
async def get_screener_stats(
    board: str = Query(default="mainboard", pattern="^(mainboard|sme|all)$"),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """{ universe, by_board, with_quotes, with_fundamentals, quotes_updated_at,
    fundamentals_updated_at } — coverage/freshness for the Screener page, for one
    board (default main board) or `all`."""
    return await svc.get_screener_stats(session, board)


@router.get("", response_model=list[ScreenerMetricOut])
async def get_screener_metrics(
    response: Response,
    board: str = Query(default="mainboard", pattern="^(mainboard|sme|all)$"),
    sector: str | None = Query(default=None, max_length=128),
    industry: str | None = Query(default=None, max_length=128),
    q: str | None = Query(default=None, max_length=64),
    market_cap_min: float | None = Query(default=None, allow_inf_nan=False),
    market_cap_max: float | None = Query(default=None, allow_inf_nan=False),
    pe_min: float | None = Query(default=None, allow_inf_nan=False),
    pe_max: float | None = Query(default=None, allow_inf_nan=False),
    pb_min: float | None = Query(default=None, allow_inf_nan=False),
    pb_max: float | None = Query(default=None, allow_inf_nan=False),
    dividend_yield_min: float | None = Query(default=None, allow_inf_nan=False),
    dividend_yield_max: float | None = Query(default=None, allow_inf_nan=False),
    roce_min: float | None = Query(default=None, allow_inf_nan=False),
    roce_max: float | None = Query(default=None, allow_inf_nan=False),
    roe_min: float | None = Query(default=None, allow_inf_nan=False),
    roe_max: float | None = Query(default=None, allow_inf_nan=False),
    debt_to_equity_min: float | None = Query(default=None, allow_inf_nan=False),
    debt_to_equity_max: float | None = Query(default=None, allow_inf_nan=False),
    sales_growth_3y_cagr_min: float | None = Query(default=None, allow_inf_nan=False),
    sales_growth_3y_cagr_max: float | None = Query(default=None, allow_inf_nan=False),
    profit_growth_3y_cagr_min: float | None = Query(default=None, allow_inf_nan=False),
    profit_growth_3y_cagr_max: float | None = Query(default=None, allow_inf_nan=False),
    sort_by: str | None = Query(default=None, pattern=_SORT_PATTERN),
    order: str = Query(default="desc", pattern="^(asc|desc)$"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0, le=100_000),
    session: AsyncSession = Depends(get_db),
) -> list[ScreenerMetricOut]:
    """Filter the bulk-refreshed screener_metrics table (ADR 0025) — every
    param is optional; omit all of them for the top companies by market
    cap. Rows whose last scrape failed are excluded (a failed scrape isn't
    "confirmed no data")."""
    filters = {
        "board": board,
        "sector": sector,
        "industry": industry,
        "q": q,
        "market_cap_min": market_cap_min, "market_cap_max": market_cap_max,
        "pe_min": pe_min, "pe_max": pe_max,
        "pb_min": pb_min, "pb_max": pb_max,
        "dividend_yield_min": dividend_yield_min, "dividend_yield_max": dividend_yield_max,
        "roce_min": roce_min, "roce_max": roce_max,
        "roe_min": roe_min, "roe_max": roe_max,
        "debt_to_equity_min": debt_to_equity_min, "debt_to_equity_max": debt_to_equity_max,
        "sales_growth_3y_cagr_min": sales_growth_3y_cagr_min,
        "sales_growth_3y_cagr_max": sales_growth_3y_cagr_max,
        "profit_growth_3y_cagr_min": profit_growth_3y_cagr_min,
        "profit_growth_3y_cagr_max": profit_growth_3y_cagr_max,
        "sort_by": sort_by,
        "order": order,
        "limit": limit,
        "offset": offset,
    }
    for field in svc._NUMERIC_FIELDS:
        low, high = filters[f"{field}_min"], filters[f"{field}_max"]
        if low is not None and high is not None and low > high:
            raise HTTPException(status_code=422, detail=f"{field}_min cannot be more than {field}_max")
    rows = await svc.query_screener_metrics(session, filters)
    # Total matches (ignoring limit/offset) for pagination — a header so the
    # body stays the plain array existing consumers already parse.
    response.headers["X-Total-Count"] = str(await svc.count_screener_metrics(session, filters))
    return [_to_out(r, is_sme) for r, is_sme in rows]


def _require_ingest_token(authorization: str | None = Header(default=None)) -> None:
    """A route dependency, so it runs before the body is validated: validation logs what it drops."""
    require_bearer(authorization, _settings.screener_ingest_token, name="screener_ingest_token")


class IngestIn(BaseModel):
    rows: list[ScreenerIngestRow] = Field(max_length=MAX_INGEST_ROWS)


@router.post("/ingest", dependencies=[Depends(_require_ingest_token)])
async def ingest_screener_metrics(
    body: IngestIn,
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Called only by scripts/refresh_screener_universe.py. Guarded by
    `screener_ingest_token` — refused (503) if that isn't configured, same
    shared-secret-bearer-token pattern as POST /ipos/ingest."""
    return await svc.ingest_screener_metrics(session, [r.model_dump(exclude_unset=True) for r in body.rows])


class QuotesIn(BaseModel):
    rows: list[QuoteIngestRow] = Field(max_length=MAX_INGEST_ROWS)


@router.post("/quotes", dependencies=[Depends(_require_ingest_token)])
async def ingest_screener_quotes(
    body: QuotesIn,
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Daily bulk-quote feed (market cap in ₹ Cr, price, P/E, P/B, dividend
    yield %), posted by the Next app's refresh-screener-quotes cron. Same
    bearer token as /ingest."""
    return await svc.ingest_quotes(session, [r.model_dump(exclude_unset=True) for r in body.rows])


@router.get("/stale")
async def get_stale_symbols(
    limit: int = Query(default=400, ge=1, le=3000),
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_db),
) -> list[dict]:
    """Symbols whose fundamentals most need a re-scrape — consumed by
    scripts/refresh_screener_universe.py --stale-first."""
    require_bearer(authorization, _settings.screener_ingest_token, name="screener_ingest_token")
    return await svc.stale_symbols(session, limit)


class StockSipMetricOut(BaseModel):
    symbol: str
    company_name: str | None = None
    sector: str | None = None
    market_cap: float | None = None
    market_cap_tier: str | None = None
    current_price: float | None = None
    avg_daily_volume: int | None = None
    sip_xirr_1y: float | None = None
    sip_xirr_3y: float | None = None
    sip_xirr_5y: float | None = None
    sip_xirr_10y: float | None = None
    total_invested_5y: float | None = None
    corpus_1y: float | None = None
    corpus_3y: float | None = None
    corpus_5y: float | None = None
    corpus_10y: float | None = None
    max_sip_drawdown_5y: float | None = None
    nifty50_sip_alpha_5y: float | None = None
    rolling_3y_consistency_pct: float | None = None
    min_single_share_sip: float | None = None
    updated_at: datetime | None = None


class StockSipIngestRequest(BaseModel):
    rows: list[dict] = Field(default_factory=list)


@router.get("/sip", response_model=list[StockSipMetricOut])
async def list_stock_sip_metrics(
    response: Response,
    sector: str | None = Query(default=None),
    market_cap_tier: str | None = Query(default=None, pattern="^(Large|Mid|Small)$"),
    min_market_cap: float | None = Query(default=None, ge=0),
    min_avg_volume: int | None = Query(default=None, ge=0),
    max_price: float | None = Query(default=None, gt=0),
    search: str | None = Query(default=None, max_length=80),
    board: str | None = Query(default=None, pattern="^(mainboard|sme|all)$"),
    include_sme: bool = Query(default=False),
    sort_by: str = Query(default="sip_xirr_5y"),
    order: str = Query(default="desc", pattern="^(asc|desc)$"),
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    session: AsyncSession = Depends(get_db),
) -> list[dict]:
    """Filtered, paginated precomputed whole-share Stock SIP metrics."""
    resolved_board = resolve_board(board, include_sme)
    filters = {
        "sector": sector,
        "market_cap_tier": market_cap_tier,
        "min_market_cap": min_market_cap,
        "min_avg_volume": min_avg_volume,
        "max_price": max_price,
        "search": search,
        "board": resolved_board,
        "sort_by": sort_by,
        "order": order,
        "limit": limit,
        "offset": offset,
    }
    total = await sip_svc.count_stock_sip_metrics(session, filters)
    rows = await sip_svc.query_stock_sip_metrics(session, filters)
    response.headers["X-Total-Count"] = str(total)
    return rows


@router.post("/sip/ingest")
async def ingest_stock_sip_metrics(
    body: StockSipIngestRequest,
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Batch upsert precomputed Stock SIP metrics rows (bearer-protected)."""
    require_bearer(authorization, _settings.screener_ingest_token, name="screener_ingest_token")
    return await sip_svc.ingest_stock_sip_metrics(session, body.rows)
