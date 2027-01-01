from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db
from app.config import get_settings
from app.security import require_bearer
from app.services import ipo_service as svc

router = APIRouter(prefix="/ipos", tags=["ipos"])
_settings = get_settings()


class IpoOut(BaseModel):
    slug: str
    name: str
    source_url: str | None
    category: str  # mainboard | sme
    status: str  # upcoming | open | closed | listed
    price: float | None
    ipo_size_cr: float | None
    lot_size: int | None
    rating: int | None
    subscription_times: float | None
    # Category-wise subscription multiples (retail, small/big NII, QIB), null when unknown (#285).
    sub_qib: float | None = None
    sub_nii: float | None = None
    sub_snii: float | None = None
    sub_bnii: float | None = None
    sub_retail: float | None = None
    sub_as_of: datetime | None = None
    anchor: bool | None
    # GMP: unofficial grey-market estimate from a third-party tracker — not
    # from any exchange, not a prediction.
    gmp: float | None
    gmp_pct: float | None
    gmp_low: float | None
    gmp_high: float | None
    gmp_updated_at: datetime | None
    open_date: date | None
    close_date: date | None
    allotment_date: date | None
    listing_date: date | None
    source_tier: str
    fetched_at: datetime


@router.get("", response_model=list[IpoOut])
async def get_ipos(
    status: str | None = Query(default=None, pattern="^(upcoming|open|closed|listed)$"),
    session: AsyncSession = Depends(get_db),
) -> list[IpoOut]:
    rows = await svc.get_ipos(session, status=status)
    return [IpoOut(**r) for r in rows]


MAX_INGEST_ROWS = 200


class IpoIngestRow(BaseModel):
    slug: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=300)
    source_url: str | None = Field(default=None, max_length=1000, pattern=r"^https?://")
    category: Literal["mainboard", "sme"] = "mainboard"
    status: Literal["upcoming", "open", "closed", "listed"] = "upcoming"
    price: float | None = Field(default=None, ge=0)
    ipo_size_cr: float | None = Field(default=None, ge=0)
    lot_size: int | None = Field(default=None, ge=0)
    rating: int | None = Field(default=None, ge=0, le=5)
    subscription_times: float | None = Field(default=None, ge=0)
    sub_qib: float | None = Field(default=None, ge=0)
    sub_nii: float | None = Field(default=None, ge=0)
    sub_snii: float | None = Field(default=None, ge=0)
    sub_bnii: float | None = Field(default=None, ge=0)
    sub_retail: float | None = Field(default=None, ge=0)
    sub_as_of: datetime | str | None = None
    anchor: bool | None = None
    gmp: float | None = None
    gmp_pct: float | None = None
    gmp_low: float | None = None
    gmp_high: float | None = None
    gmp_updated_at: datetime | str | None = None
    open_date: date | str | None = None
    close_date: date | str | None = None
    allotment_date: date | str | None = None
    listing_date: date | str | None = None


class IngestIn(BaseModel):
    rows: list[dict] = Field(max_length=MAX_INGEST_ROWS)


@router.post("/ingest")
async def ingest_ipos(
    body: IngestIn,
    authorization: str | None = Header(default=None),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Called by the out-of-band headless-browser refresh job. Guarded by
    `ipo_ingest_token` — refused (503) if that isn't configured.

    Validates each row individually so one bad row cannot discard a whole batch;
    returns 422 only when every row fails validation (#697)."""
    require_bearer(authorization, _settings.ipo_ingest_token, name="ipo_ingest_token")
    valid: list[dict] = []
    rejected: list[dict] = []
    for idx, raw in enumerate(body.rows):
        try:
            valid.append(IpoIngestRow.model_validate(raw).model_dump())
        except ValidationError as exc:
            slug = raw.get("slug") if isinstance(raw, dict) else None
            rejected.append({"index": idx, "slug": slug, "error": exc.errors()[0].get("msg", "invalid row")})
    if not valid and rejected:
        raise HTTPException(status_code=422, detail={"message": "All rows rejected", "rejected": rejected})
    result = await svc.ingest_ipos(session, valid)
    return {**result, "rejected": [*result.get("rejected", []), *rejected]}
