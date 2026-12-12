"""tournament best-of — best_of/final_best_of/allow_draws, matches.best_of/reported_games, match_games

At the October 2026 LAN a League of Legends match went to the side with 10
kills against 11: the score typed in was the kills, and the score decided the
winner. "Score" mixed what decides a match (games won) and a statistic of the
game (kills). From 1.6.0 a result is recorded game by game — who won each
game, with an optional free score per game — and the match score is the games
won (md/2.features/tournois_bo3_vainqueur.md § 6; D-6 of the 2026-10-20
review for the checks that go with it).

- tournaments.best_of (1, 3 or 5), final_best_of (knockout final, NULL = same)
  and allow_draws (round robin best-of-1 only). Existing round robins accepted
  draws, so they get allow_draws = 1; every other tournament 0.
- matches.best_of, copied from the tournament when the brackets are generated:
  existing matches are best-of-1, their scores left as they are (often kills —
  a match without games is shown as before). matches.reported_games: a
  player's declaration as JSON. A report still pending is carried over: what
  the player typed claimed the higher score won (that was the rule), so it
  becomes one game won by that side with the typed numbers as its free score,
  and reported_score_a/b the games it gives (1-0, 0-1, 0-0 for an even score).
  An organizer still confirms or rejects it.
- match_games: one row per game, unique per (match, game number).

Every step is guarded (column or table already there), so a re-run after a
partial failure is safe and a database built from the models (0001 on an empty
file) goes through untouched. The downgrade drops the table and the columns;
the scores stay the games won of the matches recorded since.

Revision ID: 0046_tournament_best_of
Revises: 0045_contract_results
Create Date: 2026-11-10
"""
import json

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "0046_tournament_best_of"
down_revision = "0045_contract_results"
branch_labels = None
depends_on = None

POINTS_MAX = 9999  # schemas.GAME_POINTS_MAX


def _columns(bind, table: str) -> set:
    return {c["name"] for c in sa.inspect(bind).get_columns(table)}


def _carry_over_pending_reports(bind) -> None:
    rows = bind.execute(sa.text(
        "SELECT id, reported_score_a, reported_score_b FROM matches"
        " WHERE reported_at IS NOT NULL AND reported_score_a IS NOT NULL AND reported_score_b IS NOT NULL"
    )).all()
    for match_id, ra, rb in rows:
        winner = "a" if ra > rb else "b" if rb > ra else "draw"
        game = {"winner": winner, "points_a": min(max(ra, 0), POINTS_MAX), "points_b": min(max(rb, 0), POINTS_MAX)}
        bind.execute(
            sa.text("UPDATE matches SET reported_games = :games, reported_score_a = :a, reported_score_b = :b"
                    " WHERE id = :id"),
            {"games": json.dumps([game]), "a": int(winner == "a"), "b": int(winner == "b"), "id": match_id},
        )


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())

    tournaments = _columns(bind, "tournaments")
    if "best_of" not in tournaments:
        op.add_column("tournaments", sa.Column("best_of", sa.Integer(), nullable=False, server_default="1"))
    if "final_best_of" not in tournaments:
        op.add_column("tournaments", sa.Column("final_best_of", sa.Integer(), nullable=True))
    if "allow_draws" not in tournaments:
        op.add_column("tournaments", sa.Column("allow_draws", sa.Boolean(), nullable=False, server_default="0"))
        # Inside the guard: on a re-run an organizer may have changed it since.
        bind.execute(sa.text("UPDATE tournaments SET allow_draws = 1 WHERE bracket_type = 'round_robin'"))

    matches = _columns(bind, "matches")
    if "best_of" not in matches:
        op.add_column("matches", sa.Column("best_of", sa.Integer(), nullable=False, server_default="1"))
    if "reported_games" not in matches:
        op.add_column("matches", sa.Column("reported_games", sa.Text(), nullable=True))
        _carry_over_pending_reports(bind)

    if "match_games" not in tables:
        op.create_table(
            "match_games",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("match_id", sa.Integer(), sa.ForeignKey("matches.id"), nullable=False),
            sa.Column("game_number", sa.Integer(), nullable=False),
            sa.Column("winner_team_id", sa.Integer(), sa.ForeignKey("teams.id"), nullable=True),
            sa.Column("points_a", sa.Integer(), nullable=True),
            sa.Column("points_b", sa.Integer(), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("match_id", "game_number", name="uq_match_game"),
        )
        op.create_index("ix_match_games_id", "match_games", ["id"])
        op.create_index("ix_match_games_match_id", "match_games", ["match_id"])


def downgrade() -> None:
    bind = op.get_bind()
    if "match_games" in set(sa.inspect(bind).get_table_names()):
        op.drop_table("match_games")
    matches = _columns(bind, "matches")
    for column in ("reported_games", "best_of"):
        if column in matches:
            op.drop_column("matches", column)
    tournaments = _columns(bind, "tournaments")
    for column in ("allow_draws", "final_best_of", "best_of"):
        if column in tournaments:
            op.drop_column("tournaments", column)
