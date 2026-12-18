"""Retention v2: warmup auto-recap, weekly challenge claims, Sunday digest opt-in (1.9.0-rc3).

Revision ID: 0072_retention_v2
Revises: 0071_floorplan_v2
Create Date: 2026-12-18
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0072_retention_v2"
down_revision = "0071_floorplan_v2"
branch_labels = None
depends_on = None


def _cols(table_name: str) -> set[str]:
    bind = op.get_bind()
    return {c["name"] for c in inspect(bind).get_columns(table_name)}


def _tables() -> set[str]:
    return set(inspect(op.get_bind()).get_table_names())


def upgrade() -> None:
    user_cols = _cols("users")
    if "weekly_digest_opt_in" not in user_cols:
        op.add_column(
            "users",
            sa.Column("weekly_digest_opt_in", sa.Boolean(), nullable=False, server_default="0"),
        )

    warmup_cols = _cols("warmup_sessions")
    if "recap_posted_at" not in warmup_cols:
        op.add_column(
            "warmup_sessions",
            sa.Column("recap_posted_at", sa.DateTime(), nullable=True),
        )

    tables = _tables()
    if "weekly_challenge_claims" not in tables:
        op.create_table(
            "weekly_challenge_claims",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("week_key", sa.String(length=16), nullable=False, unique=True),
            sa.Column("challenge_key", sa.String(length=40), nullable=False),
            sa.Column("completed_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        )


def downgrade() -> None:
    tables = _tables()
    if "weekly_challenge_claims" in tables:
        op.drop_table("weekly_challenge_claims")

    warmup_cols = _cols("warmup_sessions")
    if "recap_posted_at" in warmup_cols:
        with op.batch_alter_table("warmup_sessions") as batch_op:
            batch_op.drop_column("recap_posted_at")

    user_cols = _cols("users")
    if "weekly_digest_opt_in" in user_cols:
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("weekly_digest_opt_in")
