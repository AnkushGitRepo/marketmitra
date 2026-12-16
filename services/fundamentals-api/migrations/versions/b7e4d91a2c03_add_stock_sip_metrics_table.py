"""add stock sip metrics table

Revision ID: b7e4d91a2c03
Revises: a8c3d1e5f740
Create Date: 2026-12-07 11:00:00

#462 / ADR 0088: precomputed whole-share historical Stock SIP metrics per NSE symbol
for fast screener filtering and the dashboard compounders card without live XIRR loops.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b7e4d91a2c03"
down_revision: str | None = "a8c3d1e5f740"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "stock_sip_metrics",
        sa.Column("symbol", sa.String(32), primary_key=True),
        sa.Column("company_name", sa.String(200), nullable=True),
        sa.Column("sector", sa.String(100), nullable=True),
        sa.Column("market_cap", sa.Numeric(16, 2), nullable=True),
        sa.Column("market_cap_tier", sa.String(16), nullable=True),
        sa.Column("current_price", sa.Numeric(14, 2), nullable=True),
        sa.Column("avg_daily_volume", sa.BigInteger(), nullable=True),
        sa.Column("sip_xirr_1y", sa.Numeric(10, 2), nullable=True),
        sa.Column("sip_xirr_3y", sa.Numeric(10, 2), nullable=True),
        sa.Column("sip_xirr_5y", sa.Numeric(10, 2), nullable=True),
        sa.Column("sip_xirr_10y", sa.Numeric(10, 2), nullable=True),
        sa.Column("total_invested_5y", sa.Numeric(14, 2), nullable=True),
        sa.Column("corpus_1y", sa.Numeric(16, 2), nullable=True),
        sa.Column("corpus_3y", sa.Numeric(16, 2), nullable=True),
        sa.Column("corpus_5y", sa.Numeric(16, 2), nullable=True),
        sa.Column("corpus_10y", sa.Numeric(16, 2), nullable=True),
        sa.Column("max_sip_drawdown_5y", sa.Numeric(8, 2), nullable=True),
        sa.Column("nifty50_sip_alpha_5y", sa.Numeric(10, 2), nullable=True),
        sa.Column("rolling_3y_consistency_pct", sa.Numeric(6, 2), nullable=True),
        sa.Column("min_single_share_sip", sa.Numeric(14, 2), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_stock_sip_metrics_sector", "stock_sip_metrics", ["sector"])
    op.create_index("ix_stock_sip_metrics_market_cap", "stock_sip_metrics", ["market_cap"])
    op.create_index("ix_stock_sip_metrics_market_cap_tier", "stock_sip_metrics", ["market_cap_tier"])
    op.create_index("ix_stock_sip_metrics_current_price", "stock_sip_metrics", ["current_price"])
    op.create_index("ix_stock_sip_metrics_avg_daily_volume", "stock_sip_metrics", ["avg_daily_volume"])
    op.create_index("ix_stock_sip_metrics_sip_xirr_1y", "stock_sip_metrics", ["sip_xirr_1y"])
    op.create_index("ix_stock_sip_metrics_sip_xirr_3y", "stock_sip_metrics", ["sip_xirr_3y"])
    op.create_index("ix_stock_sip_metrics_sip_xirr_5y", "stock_sip_metrics", ["sip_xirr_5y"])
    op.create_index("ix_stock_sip_metrics_sip_xirr_10y", "stock_sip_metrics", ["sip_xirr_10y"])


def downgrade() -> None:
    for col in (
        "sip_xirr_10y",
        "sip_xirr_5y",
        "sip_xirr_3y",
        "sip_xirr_1y",
        "avg_daily_volume",
        "current_price",
        "market_cap_tier",
        "market_cap",
        "sector",
    ):
        op.drop_index(f"ix_stock_sip_metrics_{col}", table_name="stock_sip_metrics")
    op.drop_table("stock_sip_metrics")
