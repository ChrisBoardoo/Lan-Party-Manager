"""Add live_status columns to users (1.8.0-rc2 Jalon 3).

Revision ID: 0066_user_live_status
Revises: 0065_user_achievements
Create Date: 2026-12-16
"""
from alembic import op
import sqlalchemy as sa

revision = "0066_user_live_status"
down_revision = "0065_user_achievements"
branch_labels = None
depends_on = None


def _cols(table_name: str) -> set[str]:
    bind = op.get_bind()
    return {c["name"] for c in sa.inspect(bind).get_columns(table_name)}


def upgrade() -> None:
    cols = _cols("users")
    if "live_status" not in cols:
        op.add_column("users", sa.Column("live_status", sa.String(length=16), nullable=True))
    if "live_status_note" not in cols:
        op.add_column("users", sa.Column("live_status_note", sa.String(length=40), nullable=True))
    if "live_status_until" not in cols:
        op.add_column("users", sa.Column("live_status_until", sa.DateTime(), nullable=True))


def downgrade() -> None:
    cols = _cols("users")
    with op.batch_alter_table("users") as batch:
        for col in ("live_status_until", "live_status_note", "live_status"):
            if col in cols:
                batch.drop_column(col)
