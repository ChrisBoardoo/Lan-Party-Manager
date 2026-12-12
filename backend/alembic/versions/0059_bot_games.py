"""bot games — chess against the computer, with an Elo

Lot E.6.1 of 1.6.0 (md/2.features/duels/ia_locale.md § 6). The bot plays in
the member's browser; the server keeps the games and the member's Elo.

- bot_games: one game against the bot (status playing | finished, the
  member's result, its end, its moves once replayed, the Elo before and
  after). A member keeps their last 50 finished games (bot_games.py).
- bot_ratings: a member's Elo against the bot, the number of games (for K
  only) and the strongest bot they beat. No win/draw/loss columns, decided
  2026-12-04: only the Elo moves.

Nothing to backfill. Guarded, so a re-run is safe and a database built from
the models goes through. The downgrade drops both tables.

Revision ID: 0059_bot_games
Revises: 0058_chat_media_polls
Create Date: 2026-12-04
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0059_bot_games"
down_revision = "0058_chat_media_polls"
branch_labels = None
depends_on = None


def _tables(bind) -> set:
    return set(sa.inspect(bind).get_table_names())


def upgrade() -> None:
    bind = op.get_bind()
    if "bot_games" not in _tables(bind):
        op.create_table(
            "bot_games",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("bot_elo", sa.Integer(), nullable=False),
            sa.Column("color", sa.String(), nullable=False),
            sa.Column("status", sa.String(), nullable=False, server_default="playing"),
            sa.Column("result", sa.String(), nullable=True),
            sa.Column("end_reason", sa.String(), nullable=True),
            sa.Column("plies", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("moves", sa.Text(), nullable=True),
            sa.Column("rating_before", sa.Integer(), nullable=True),
            sa.Column("rating_after", sa.Integer(), nullable=True),
            sa.Column("started_at", sa.DateTime(), nullable=False),
            sa.Column("finished_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_bot_games_id", "bot_games", ["id"])
        op.create_index("ix_bot_games_user_id", "bot_games", ["user_id"])
    if "bot_ratings" not in _tables(bind):
        op.create_table(
            "bot_ratings",
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), primary_key=True),
            sa.Column("rating", sa.Integer(), nullable=False, server_default="600"),
            sa.Column("games", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("best_win", sa.Integer(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )


def downgrade() -> None:
    bind = op.get_bind()
    for table in ("bot_ratings", "bot_games"):
        if table in _tables(bind):
            op.drop_table(table)
