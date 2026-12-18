"""Add media_items.source (Bingo proof isolation) and users.last_nudge_email_at (1.9.0-rc1).

Revision ID: 0070_rc1_bingo_isolation_and_nudge
Revises: 0069_tournament_formats
Create Date: 2026-12-18
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0070_rc1_bingo_isolation_and_nudge"
down_revision = "0069_tournament_formats"
branch_labels = None
depends_on = None


def _cols(table_name: str) -> set[str]:
    bind = op.get_bind()
    return {c["name"] for c in inspect(bind).get_columns(table_name)}


def upgrade() -> None:
    if "source" not in _cols("media_items"):
        op.add_column(
            "media_items",
            sa.Column("source", sa.String(length=24), nullable=False, server_default="gallery"),
        )
    if "last_nudge_email_at" not in _cols("users"):
        op.add_column(
            "users",
            sa.Column("last_nudge_email_at", sa.DateTime(), nullable=True),
        )


def downgrade() -> None:
    if "last_nudge_email_at" in _cols("users"):
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("last_nudge_email_at")
    if "source" in _cols("media_items"):
        with op.batch_alter_table("media_items") as batch_op:
            batch_op.drop_column("source")
