"""add sentiment_source to news_items

Revision ID: c4d8a1f6e290
Revises: b7e4d91a2c03
Create Date: 2026-12-16 14:00:00

#565: which method read a headline's tone, `vader` (the free word list, the default) or `gemini` (Gemini Decision 2, only when the
operator sets NEWS_DECISION_API_KEY). One column with a constant default, so existing rows read `vader` and the app version already
in production, which does not write the column, keeps working. Additive.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = 'c4d8a1f6e290'
down_revision: Union[str, None] = 'b7e4d91a2c03'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'news_items',
        sa.Column('sentiment_source', sa.String(16), nullable=False, server_default='vader'),
    )


def downgrade() -> None:
    op.drop_column('news_items', 'sentiment_source')
