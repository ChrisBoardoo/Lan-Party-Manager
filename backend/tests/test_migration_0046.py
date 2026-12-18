"""Tests for the 0046 migration (best-of matches, match_games).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). This one runs on
a 0045-era database holding what production holds: a round robin with a draw
(it accepted draws, so it gets allow_draws = 1), a knockout final whose score
is kills (left as it is), and pending reports in the old score shape (carried
over as one game). Then up again (a no-op), down, and up once more — and the
whole chain from an empty file through Alembic itself, down to 0045 and back.
"""
import importlib.util
import json
import os
import tempfile
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models

VERSIONS = Path(__file__).resolve().parent.parent / "alembic" / "versions"
MIGRATION = "0046_tournament_best_of.py"


def _run(engine, step, filename=MIGRATION):
    spec = importlib.util.spec_from_file_location(filename[:-3], VERSIONS / filename)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(mod, step)()
        conn.commit()


@pytest.fixture
def engine():
    """A 0045-era database: the tables as they were, and October's data."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    eng = create_engine(f"sqlite:///{path}")
    with eng.begin() as conn:
        for ddl in (
            "CREATE TABLE users(id INTEGER PRIMARY KEY, username VARCHAR)",
            "CREATE TABLE tournaments(id INTEGER PRIMARY KEY, game_name VARCHAR NOT NULL, game_id INTEGER,"
            " bracket_type VARCHAR, event_type VARCHAR, organizer_id INTEGER NOT NULL REFERENCES users(id),"
            " event_id INTEGER, status VARCHAR, max_team_size INTEGER, created_at DATETIME)",
            "CREATE TABLE teams(id INTEGER PRIMARY KEY, tournament_id INTEGER NOT NULL REFERENCES tournaments(id),"
            " team_name VARCHAR NOT NULL, score INTEGER, color VARCHAR, seed INTEGER, created_at DATETIME)",
            "CREATE TABLE matches(id INTEGER PRIMARY KEY, tournament_id INTEGER NOT NULL REFERENCES tournaments(id),"
            " round VARCHAR NOT NULL, round_number INTEGER, match_number INTEGER,"
            " team_a_id INTEGER REFERENCES teams(id), team_b_id INTEGER REFERENCES teams(id),"
            " score_a INTEGER, score_b INTEGER, winner_id INTEGER REFERENCES teams(id), status VARCHAR,"
            " played_at DATETIME, reported_score_a INTEGER, reported_score_b INTEGER,"
            " reported_by INTEGER REFERENCES users(id), reported_at DATETIME, created_at DATETIME)",
        ):
            conn.execute(text(ddl))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice')"))
        conn.execute(text(
            "INSERT INTO tournaments(id, game_name, bracket_type, organizer_id, status, max_team_size) VALUES"
            " (1, 'FIFA', 'round_robin', 1, 'completed', 1),"
            " (2, 'League of Legends', 'single_elimination', 1, 'completed', 5),"
            " (3, 'Smash', 'single_elimination', 1, 'final', 1)"
        ))
        conn.execute(text(
            "INSERT INTO teams(id, tournament_id, team_name) VALUES"
            " (1, 1, 'A'), (2, 1, 'B'), (3, 2, 'C'), (4, 2, 'D'), (5, 3, 'E'), (6, 3, 'F')"
        ))
        conn.execute(text(
            "INSERT INTO matches(id, tournament_id, round, round_number, match_number, team_a_id, team_b_id,"
            " score_a, score_b, winner_id, status, played_at, reported_score_a, reported_score_b,"
            " reported_by, reported_at) VALUES"
            # The round robin's draw, and a second leg reported as a draw.
            " (1, 1, 'round_1', 1, 1, 1, 2, 1, 1, NULL, 'completed', '2026-10-16 20:00:00', NULL, NULL, NULL, NULL),"
            " (4, 1, 'round_2', 2, 1, 2, 1, 0, 0, NULL, 'pending', NULL, 2, 2, 1, '2026-10-17 21:00:00'),"
            # October's final: 10 kills against 11, C declared the winner.
            " (2, 2, 'final', 1, 1, 3, 4, 10, 11, 3, 'completed', '2026-10-17 22:00:00', NULL, NULL, NULL, NULL),"
            # A report waiting for the organizer, in the old score shape.
            " (3, 3, 'final', 1, 1, 5, 6, 0, 0, NULL, 'pending', NULL, 3, 1, 1, '2026-10-17 23:00:00')"
        ))
    yield eng
    eng.dispose()
    os.remove(path)


def _cols(engine, table):
    return {c["name"] for c in inspect(engine).get_columns(table)}


def _all(engine, sql):
    with engine.connect() as conn:
        return conn.execute(text(sql)).all()


def test_upgrade_keeps_the_results_and_turns_reports_into_games(engine):
    _run(engine, "upgrade")
    assert {"best_of", "final_best_of", "allow_draws"} <= _cols(engine, "tournaments")
    assert {"best_of", "reported_games"} <= _cols(engine, "matches")

    # Round robins accepted draws: they keep them; nothing else does.
    assert _all(engine, "SELECT id, best_of, final_best_of, allow_draws FROM tournaments ORDER BY id") == [
        (1, 1, None, 1), (2, 1, None, 0), (3, 1, None, 0),
    ]
    # Best-of-1, scores and winners untouched (the kills stay kills).
    assert _all(engine, "SELECT id, best_of, score_a, score_b, winner_id, status FROM matches ORDER BY id") == [
        (1, 1, 1, 1, None, "completed"), (2, 1, 10, 11, 3, "completed"),
        (3, 1, 0, 0, None, "pending"), (4, 1, 0, 0, None, "pending"),
    ]
    reports = {
        mid: (json.loads(games) if games else None, ra, rb)
        for mid, games, ra, rb in _all(engine, "SELECT id, reported_games, reported_score_a, reported_score_b"
                                               " FROM matches")
    }
    assert reports[3] == ([{"winner": "a", "points_a": 3, "points_b": 1}], 1, 0)
    assert reports[4] == ([{"winner": "draw", "points_a": 2, "points_b": 2}], 0, 0)
    assert reports[1] == (None, None, None) and reports[2] == (None, None, None)

    insp = inspect(engine)
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("match_games")} == {"matches", "teams"}
    assert "ix_match_games_match_id" in {i["name"] for i in insp.get_indexes("match_games")}
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO match_games(match_id, game_number, winner_team_id, points_a)"
                          " VALUES (2, 1, 3, 10)"))
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO match_games(match_id, game_number) VALUES (2, 1)"))


def test_the_models_read_the_upgraded_tables(engine):
    _run(engine, "upgrade")
    # Later migrations (0067, 0069) added columns to Tournament and Match; apply
    # them on top of 0046 so the current ORM models read the migrated 0045 rows.
    _run(engine, "upgrade", "0067_match_ready_notified.py")
    _run(engine, "upgrade", "0069_tournament_formats.py")
    with Session(engine) as s:
        t = s.get(models.Tournament, 1)
        assert (t.best_of, t.final_best_of, t.allow_draws) == (1, None, True)
        m = s.get(models.Match, 2)
        assert (m.best_of, m.games, m.reported_games) == (1, [], None)


def test_upgrade_is_idempotent(engine):
    _run(engine, "upgrade")
    with engine.begin() as conn:  # an organizer turns draws off afterwards
        conn.execute(text("UPDATE tournaments SET allow_draws = 0 WHERE id = 1"))
    _run(engine, "upgrade")
    assert _all(engine, "SELECT allow_draws FROM tournaments WHERE id = 1") == [(0,)]


def test_downgrade_then_upgrade_again(engine):
    _run(engine, "upgrade")
    _run(engine, "downgrade")
    assert not {"best_of", "final_best_of", "allow_draws"} & _cols(engine, "tournaments")
    assert not {"best_of", "reported_games"} & _cols(engine, "matches")
    assert "match_games" not in inspect(engine).get_table_names()
    assert _all(engine, "SELECT id, score_a, score_b, winner_id FROM matches ORDER BY id") == [
        (1, 1, 1, None), (2, 10, 11, 3), (3, 0, 0, None), (4, 0, 0, None),
    ]
    _run(engine, "downgrade")  # a re-run is a no-op

    _run(engine, "upgrade")
    assert _all(engine, "SELECT id, allow_draws FROM tournaments ORDER BY id") == [(1, 1), (2, 0), (3, 0)]
    assert "match_games" in inspect(engine).get_table_names()


def test_the_whole_chain_from_an_empty_file_down_to_0045_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0046 must step over what's already there."""
    from alembic import command

    import db_migrate

    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.remove(path)
    eng = create_engine(f"sqlite:///{path}")
    try:
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
        cfg = db_migrate._alembic_config()
        command.upgrade(cfg, "head")
        assert "match_games" in inspect(eng).get_table_names()
        assert "allow_draws" in _cols(eng, "tournaments")

        command.downgrade(cfg, "0045_contract_results")
        assert "match_games" not in inspect(eng).get_table_names()
        assert "best_of" not in _cols(eng, "matches")

        command.upgrade(cfg, "head")
        assert {"best_of", "reported_games"} <= _cols(eng, "matches")
        # The chain's head, not 0046 by name: a later revision moves it.
        from alembic.script import ScriptDirectory

        head = ScriptDirectory.from_config(cfg).get_current_head()
        assert _all(eng, "SELECT version_num FROM alembic_version") == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
