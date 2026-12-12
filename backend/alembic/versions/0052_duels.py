"""duels — a game of chess between two members

Duels (1.6.0, roadmap piste E): a member challenges another to a game of chess
played a move at a time, over half an hour or over days. `duels` holds the
challenge and then the game; `duel_moves` one row per half-move (the daily
booster reads the day of each one). `duels_enabled` (app_settings, default
OFF) switches it on; no row is needed for that. No event_id: a duel belongs to
no LAN.

New tables, nothing to backfill. CREATE TABLE guarded, so a re-run after a
partial failure is safe and a database built from the models (0001 on an empty
file) goes through untouched. The downgrade drops both, the moves first.

Revision ID: 0052_duels
Revises: 0051_merch
Create Date: 2026-11-23
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0052_duels"
down_revision = "0051_merch"
branch_labels = None
depends_on = None


def upgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "duels" not in tables:
        op.create_table(
            "duels",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("game", sa.String(), nullable=False, server_default="chess"),
            sa.Column("challenger_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("opponent_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("white_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("black_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("status", sa.String(), nullable=False, server_default="pending"),
            sa.Column("result", sa.String(), nullable=True),
            sa.Column("end_reason", sa.String(), nullable=True),
            sa.Column("move_days", sa.Integer(), nullable=False, server_default="3"),
            sa.Column("fen", sa.String(), nullable=True),
            sa.Column("ply", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("rev", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("draw_offered_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("reminded_ply", sa.Integer(), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.Column("expires_at", sa.DateTime(), nullable=False),
            sa.Column("started_at", sa.DateTime(), nullable=True),
            sa.Column("last_move_at", sa.DateTime(), nullable=True),
            sa.Column("finished_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_duels_id", "duels", ["id"])
        op.create_index("ix_duels_challenger_id", "duels", ["challenger_id"])
        op.create_index("ix_duels_opponent_id", "duels", ["opponent_id"])
        op.create_index("ix_duels_white_id", "duels", ["white_id"])
        op.create_index("ix_duels_black_id", "duels", ["black_id"])
        op.create_index("ix_duels_status", "duels", ["status"])
    else:
        # `reminded_ply` came after the first version of this migration was
        # committed (83aefec, 2026-11-24): a database that ran that one has the
        # table without it.
        columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("duels")}
        if "reminded_ply" not in columns:
            op.add_column("duels", sa.Column("reminded_ply", sa.Integer(), nullable=True))
    if "duel_moves" not in tables:
        op.create_table(
            "duel_moves",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("duel_id", sa.Integer(), sa.ForeignKey("duels.id"), nullable=False),
            sa.Column("ply", sa.Integer(), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("uci", sa.String(), nullable=False),
            sa.Column("san", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("duel_id", "ply", name="uq_duel_moves_duel_ply"),
        )
        op.create_index("ix_duel_moves_id", "duel_moves", ["id"])
        op.create_index("ix_duel_moves_duel_id", "duel_moves", ["duel_id"])
        op.create_index("ix_duel_moves_user_id", "duel_moves", ["user_id"])


def downgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    for name in ("duel_moves", "duels"):  # children first
        if name in tables:
            op.drop_table(name)
