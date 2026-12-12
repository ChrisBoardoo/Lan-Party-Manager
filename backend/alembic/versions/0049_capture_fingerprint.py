"""capture fingerprint — a tracked game without a match id, and what each player played as

World of Warships joins the tracked games (1.6.0, roadmap item 2.2,
tracked_wows.py). Its battle file has no battle id, so the same battle sent by
two members is recognised by a fingerprint and the game's own start time
(tracked_games.TrackedGame.same_match_within_s); and each player's line says
which ship they sailed.

- captured_matches.fingerprint: what every player's copy of the match has in
  common, hashed. NULL for the games that have their own match id.
- captured_matches.source_started_at: the game's start time in the sender's
  clock (naive), only to compare with another sender's.
- ix_captured_matches_fingerprint on (game_key, fingerprint): the lookup each
  capture of such a game does.
- captured_match_players.pick: what the player played as, in the game's own
  words (a ship's id); NULL when the game doesn't say.

Every step is guarded (column or index already there), so a re-run after a
partial failure is safe and a database built from the models (0001 on an
empty file) goes through untouched. Nothing to backfill: the rows already
there have their own match ids and no pick.

The downgrade drops the index, then the three columns (batch mode: SQLite
before 3.35 can't drop a column in place). The matches and their lines stay.

Revision ID: 0049_capture_fingerprint
Revises: 0048_planning_slots
Create Date: 2026-11-11
"""
import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0049_capture_fingerprint"
down_revision = "0048_planning_slots"
branch_labels = None
depends_on = None

INDEX = "ix_captured_matches_fingerprint"


def _columns(bind, table: str) -> set:
    return {c["name"] for c in sa.inspect(bind).get_columns(table)}


def _indexes(bind, table: str) -> set:
    return {i["name"] for i in sa.inspect(bind).get_indexes(table)}


def upgrade() -> None:
    bind = op.get_bind()
    matches = _columns(bind, "captured_matches")
    if "fingerprint" not in matches:
        op.add_column("captured_matches", sa.Column("fingerprint", sa.String(), nullable=True))
    if "source_started_at" not in matches:
        op.add_column("captured_matches", sa.Column("source_started_at", sa.DateTime(), nullable=True))
    if INDEX not in _indexes(bind, "captured_matches"):
        op.create_index(INDEX, "captured_matches", ["game_key", "fingerprint"])
    if "pick" not in _columns(bind, "captured_match_players"):
        op.add_column("captured_match_players", sa.Column("pick", sa.String(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    if INDEX in _indexes(bind, "captured_matches"):
        op.drop_index(INDEX, table_name="captured_matches")
    present = [c for c in ("fingerprint", "source_started_at") if c in _columns(bind, "captured_matches")]
    if present:
        with op.batch_alter_table("captured_matches") as batch:
            for column in present:
                batch.drop_column(column)
    if "pick" in _columns(bind, "captured_match_players"):
        with op.batch_alter_table("captured_match_players") as batch:
            batch.drop_column("pick")
