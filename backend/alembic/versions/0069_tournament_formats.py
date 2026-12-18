"""Extend tournaments & matches for all tournament formats + tournament_ffa_results (1.8.0-rc2).

Revision ID: 0069_tournament_formats
Revises: 0068_event_bingo
Create Date: 2026-12-16
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0069_tournament_formats"
down_revision = "0068_event_bingo"
branch_labels = None
depends_on = None


def _cols(table_name: str) -> set[str]:
    bind = op.get_bind()
    return {c["name"] for c in inspect(bind).get_columns(table_name)}


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(inspect(bind).get_table_names())

    t_cols = _cols("tournaments")
    if "third_place_match" not in t_cols:
        op.add_column(
            "tournaments",
            sa.Column("third_place_match", sa.Boolean(), nullable=False, server_default="0"),
        )
    if "group_count" not in t_cols:
        op.add_column("tournaments", sa.Column("group_count", sa.Integer(), nullable=True))
    if "swiss_rounds" not in t_cols:
        op.add_column("tournaments", sa.Column("swiss_rounds", sa.Integer(), nullable=True))
    if "ffa_rounds" not in t_cols:
        op.add_column("tournaments", sa.Column("ffa_rounds", sa.Integer(), nullable=True))
    if "allow_bracket_reset" not in t_cols:
        op.add_column(
            "tournaments",
            sa.Column("allow_bracket_reset", sa.Boolean(), nullable=False, server_default="1"),
        )

    m_cols = _cols("matches")
    if "stage" not in m_cols:
        op.add_column(
            "matches",
            sa.Column("stage", sa.String(length=20), nullable=False, server_default="main"),
        )
    if "group_index" not in m_cols:
        op.add_column("matches", sa.Column("group_index", sa.Integer(), nullable=True))
    if "next_winner_match_id" not in m_cols:
        op.add_column("matches", sa.Column("next_winner_match_id", sa.Integer(), nullable=True))
    if "next_winner_slot" not in m_cols:
        op.add_column("matches", sa.Column("next_winner_slot", sa.String(length=1), nullable=True))
    if "next_loser_match_id" not in m_cols:
        op.add_column("matches", sa.Column("next_loser_match_id", sa.Integer(), nullable=True))
    if "next_loser_slot" not in m_cols:
        op.add_column("matches", sa.Column("next_loser_slot", sa.String(length=1), nullable=True))

    if "tournament_ffa_results" not in tables:
        op.create_table(
            "tournament_ffa_results",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("tournament_id", sa.Integer(), sa.ForeignKey("tournaments.id"), nullable=False),
            sa.Column("round_number", sa.Integer(), nullable=False),
            sa.Column("team_id", sa.Integer(), sa.ForeignKey("teams.id"), nullable=False),
            sa.Column("placement", sa.Integer(), nullable=True),
            sa.Column("points", sa.Integer(), nullable=False, server_default="0"),
            sa.UniqueConstraint("tournament_id", "round_number", "team_id", name="uq_ffa_tournament_round_team"),
        )
        op.create_index("ix_tournament_ffa_results_id", "tournament_ffa_results", ["id"])
        op.create_index("ix_tournament_ffa_results_tournament_id", "tournament_ffa_results", ["tournament_id"])
        op.create_index("ix_tournament_ffa_results_team_id", "tournament_ffa_results", ["team_id"])


def downgrade() -> None:
    bind = op.get_bind()
    tables = set(inspect(bind).get_table_names())
    if "tournament_ffa_results" in tables:
        op.drop_table("tournament_ffa_results")

    m_cols = _cols("matches")
    with op.batch_alter_table("matches") as batch:
        for col in (
            "next_loser_slot",
            "next_loser_match_id",
            "next_winner_slot",
            "next_winner_match_id",
            "group_index",
            "stage",
        ):
            if col in m_cols:
                batch.drop_column(col)

    t_cols = _cols("tournaments")
    with op.batch_alter_table("tournaments") as batch:
        for col in ("allow_bracket_reset", "ffa_rounds", "swiss_rounds", "group_count", "third_place_match"):
            if col in t_cols:
                batch.drop_column(col)
