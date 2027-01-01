from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db
from app.services import news_service as svc

router = APIRouter(prefix="/news", tags=["news"])


class NewsItemOut(BaseModel):
    url: str
    title: str
    summary: str | None
    source: str
    published_at: datetime
    sentiment: str  # positive | neutral | negative (headline tone, not a signal)
    sentiment_score: float
    # Which method read the tone: vader (free word list) or gemini (Gemini Decision 2, when the operator set a key).
    sentiment_source: str = "vader"
    symbols: list[str]


class NewsPageOut(BaseModel):
    items: list[NewsItemOut]
    next_cursor: str | None
    # A deferred read served stored items that are due a refresh: ask again without `defer_refresh` to run it.
    refresh_due: bool = False


@router.get("", response_model=NewsPageOut)
async def get_news(
    symbols: str | None = Query(
        default=None, description="Comma-separated NSE symbols; omit for the global feed"
    ),
    limit: int = Query(default=20, ge=1, le=50),
    cursor: str | None = Query(default=None),
    include_regulatory: bool = Query(
        default=False,
        description="Also return regulator notices (RBI, TRAI, SEBI); the news page leaves them out",
    ),
    defer_refresh: bool = Query(
        default=False,
        description="Answer from stored items without refreshing them first; `refresh_due` says one is needed",
    ),
    session: AsyncSession = Depends(get_db),
) -> NewsPageOut:
    symbol_list = [s for s in (symbols or "").split(",") if s.strip()] or None
    try:
        page = await svc.get_news(
            session, symbols=symbol_list, limit=limit, cursor=cursor,
            include_regulatory=include_regulatory,
            defer_refresh=defer_refresh,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return NewsPageOut(
        items=[NewsItemOut(**item) for item in page["items"]],
        next_cursor=page["next_cursor"],
        refresh_due=page.get("refresh_due", False),
    )
