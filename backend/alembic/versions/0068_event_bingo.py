"""Add event_bingo_cells and event_bingo_votes tables (1.8.0-rc2 Jalon 4).

Revision ID: 0068_event_bingo
Revises: 0067_match_ready_notified
Create Date: 2026-12-16
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0068_event_bingo"
down_revision = "0067_match_ready_notified"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(inspect(bind).get_table_names())

    if "event_bingo_cells" not in tables:
        op.create_table(
            "event_bingo_cells",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=False),
            sa.Column("grid_size", sa.Integer(), nullable=False, server_default="4"),
            sa.Column("position", sa.Integer(), nullable=False),
            sa.Column("label", sa.String(100), nullable=False),
            sa.Column("status", sa.String(16), nullable=False, server_default="open"),
            sa.Column("claimed_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("claimed_note", sa.String(200), nullable=True),
            sa.Column("claimed_at", sa.DateTime(), nullable=True),
            sa.Column("media_id", sa.Integer(), sa.ForeignKey("media_items.id"), nullable=True),
            sa.Column("validated_at", sa.DateTime(), nullable=True),
            sa.UniqueConstraint("event_id", "position", name="uq_event_bingo_cell_pos"),
        )
        op.create_index("ix_event_bingo_cells_id", "event_bingo_cells", ["id"])
        op.create_index("ix_event_bingo_cells_event_id", "event_bingo_cells", ["event_id"])

    if "event_bingo_votes" not in tables:
        op.create_table(
            "event_bingo_votes",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("cell_id", sa.Integer(), sa.ForeignKey("event_bingo_cells.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("cell_id", "user_id", name="uq_event_bingo_vote"),
        )
        op.create_index("ix_event_bingo_votes_id", "event_bingo_votes", ["id"])
        op.create_index("ix_event_bingo_votes_cell_id", "event_bingo_votes", ["cell_id"])


def downgrade() -> None:
    bind = op.get_bind()
    tables = set(inspect(bind).get_table_names())
    if "event_bingo_votes" in tables:
        op.drop_table("event_bingo_votes")
    if "event_bingo_cells" in tables:
        op.drop_table("event_bingo_cells")
