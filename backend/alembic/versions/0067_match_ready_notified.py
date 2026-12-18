"""Add notified_ready_at column to matches (1.8.0-rc2 Jalon 2).

Revision ID: 0067_match_ready_notified
Revises: 0066_user_live_status
Create Date: 2026-12-16
"""
from alembic import op
import sqlalchemy as sa

revision = "0067_match_ready_notified"
down_revision = "0066_user_live_status"
branch_labels = None
depends_on = None


def _cols(table_name: str) -> set[str]:
    bind = op.get_bind()
    return {c["name"] for c in sa.inspect(bind).get_columns(table_name)}


def upgrade() -> None:
    cols = _cols("matches")
    if "notified_ready_at" not in cols:
        op.add_column("matches", sa.Column("notified_ready_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    cols = _cols("matches")
    if "notified_ready_at" in cols:
        with op.batch_alter_table("matches") as batch:
            batch.drop_column("notified_ready_at")
