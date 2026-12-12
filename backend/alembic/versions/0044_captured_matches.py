"""captured_matches — generic game tracking beyond LoL (1.6.0, roadmap 1.1)

Four new tables: captured_matches (one match of a tracked game, unique per
game_key + external_id), captured_match_players (a player's line, stats as
JSON), captured_match_submitters (which members' apps sent it) and
game_accounts (a member's in-game identity for a game that isn't on Steam).
See tracked_games.py and router_tracking.py. The LoL tables stay as they are.

New tables, nothing to backfill. Each CREATE TABLE is guarded, so a re-run
after a partial failure is safe. The downgrade drops the four tables.

Revision ID: 0044_captured_matches
Revises: 0043_souvenir_decks
Create Date: 2026-11-09
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0044_captured_matches"
down_revision = "0043_souvenir_decks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    existing = set(sa.inspect(op.get_bind()).get_table_names())

    if "captured_matches" not in existing:
        op.create_table(
            "captured_matches",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("game_key", sa.String(), nullable=False),
            sa.Column("external_id", sa.String(), nullable=False),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("lan_events.id"), nullable=True),
            sa.Column("category", sa.String(), nullable=True),
            sa.Column("mode", sa.String(), nullable=True),
            sa.Column("map", sa.String(), nullable=True),
            sa.Column("duration_s", sa.Integer(), nullable=True),
            sa.Column("private", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("submitted_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("game_key", "external_id", name="uq_captured_match"),
        )
        op.create_index("ix_captured_matches_id", "captured_matches", ["id"])
        op.create_index("ix_captured_matches_game_key", "captured_matches", ["game_key"])
        op.create_index("ix_captured_matches_event_id", "captured_matches", ["event_id"])

    if "captured_match_players" not in existing:
        op.create_table(
            "captured_match_players",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("match_id", sa.Integer(), sa.ForeignKey("captured_matches.id"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("player_key", sa.String(), nullable=False),
            sa.Column("player_name", sa.String(), nullable=False),
            sa.Column("team", sa.Integer(), nullable=True),
            sa.Column("result", sa.String(), nullable=True),
            sa.Column("stats", sa.JSON(), nullable=False),
            sa.UniqueConstraint("match_id", "player_key", name="uq_captured_match_player"),
        )
        op.create_index("ix_captured_match_players_id", "captured_match_players", ["id"])
        op.create_index("ix_captured_match_players_match_id", "captured_match_players", ["match_id"])
        op.create_index("ix_captured_match_players_user_id", "captured_match_players", ["user_id"])
        op.create_index("ix_captured_match_players_player_key", "captured_match_players", ["player_key"])

    if "captured_match_submitters" not in existing:
        op.create_table(
            "captured_match_submitters",
            sa.Column("match_id", sa.Integer(), sa.ForeignKey("captured_matches.id"), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), primary_key=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )

    if "game_accounts" not in existing:
        op.create_table(
            "game_accounts",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("game_key", sa.String(), nullable=False),
            sa.Column("account_key", sa.String(), nullable=False),
            sa.Column("account_name", sa.String(), nullable=False),
            sa.Column("region", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("game_key", "account_key", name="uq_game_account"),
            sa.UniqueConstraint("user_id", "game_key", name="uq_game_account_user"),
        )
        op.create_index("ix_game_accounts_id", "game_accounts", ["id"])
        op.create_index("ix_game_accounts_user_id", "game_accounts", ["user_id"])


def downgrade() -> None:
    for table in ("captured_match_submitters", "captured_match_players", "captured_matches", "game_accounts"):
        op.drop_table(table)
