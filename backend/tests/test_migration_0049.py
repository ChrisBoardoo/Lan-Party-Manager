"""Tests for the 0049 migration (captured_matches.fingerprint and
source_started_at, their index, captured_match_players.pick).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). This one runs on
a 0048-era database holding a captured match and its lines: they stay as they
are, the model reads them, the new columns take new rows; then up again (a
no-op), down (the columns and the index go, the rows and the unique
constraints stay), and the whole chain from an empty file through Alembic
itself, down to 0048 and back.
"""
import importlib.util
import os
import tempfile
from datetime import datetime
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0049_capture_fingerprint.py"
INDEX = "ix_captured_matches_fingerprint"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0049", MIGRATION_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(mod, step)()
        conn.commit()


@pytest.fixture
def engine():
    """A 0048-era database: the 0044 tables as they were, one match with two lines."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    eng = create_engine(f"sqlite:///{path}")
    with eng.begin() as conn:
        for ddl in (
            "CREATE TABLE users(id INTEGER PRIMARY KEY, username VARCHAR)",
            "CREATE TABLE lan_events(id INTEGER PRIMARY KEY, title VARCHAR)",
            "CREATE TABLE captured_matches(id INTEGER NOT NULL PRIMARY KEY, game_key VARCHAR NOT NULL,"
            " external_id VARCHAR NOT NULL, event_id INTEGER REFERENCES lan_events(id), category VARCHAR,"
            " mode VARCHAR, map VARCHAR, duration_s INTEGER, private BOOLEAN DEFAULT 0 NOT NULL,"
            " submitted_by INTEGER REFERENCES users(id), created_at DATETIME DEFAULT (CURRENT_TIMESTAMP),"
            " CONSTRAINT uq_captured_match UNIQUE (game_key, external_id))",
            "CREATE INDEX ix_captured_matches_id ON captured_matches (id)",
            "CREATE INDEX ix_captured_matches_game_key ON captured_matches (game_key)",
            "CREATE INDEX ix_captured_matches_event_id ON captured_matches (event_id)",
            "CREATE TABLE captured_match_players(id INTEGER NOT NULL PRIMARY KEY,"
            " match_id INTEGER NOT NULL REFERENCES captured_matches(id), user_id INTEGER REFERENCES users(id),"
            " player_key VARCHAR NOT NULL, player_name VARCHAR NOT NULL, team INTEGER, result VARCHAR,"
            " stats JSON NOT NULL, CONSTRAINT uq_captured_match_player UNIQUE (match_id, player_key))",
            "CREATE INDEX ix_captured_match_players_match_id ON captured_match_players (match_id)",
            "CREATE INDEX ix_captured_match_players_player_key ON captured_match_players (player_key)",
        ):
            conn.execute(text(ddl))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice')"))
        conn.execute(text(
            "INSERT INTO captured_matches(id, game_key, external_id, category, private, submitted_by, created_at)"
            " VALUES (1, 'cs2', 'match-1', 'premier', 0, 1, '2026-11-10 20:00:00')"
        ))
        conn.execute(text(
            "INSERT INTO captured_match_players(id, match_id, user_id, player_key, player_name, team, stats) VALUES"
            " (1, 1, 1, '76561198000000001', 'alice', 0, '{\"kills\": 12}'),"
            " (2, 1, NULL, '76561198000000002', 'guest', 1, '{}')"
        ))
    yield eng
    eng.dispose()
    os.remove(path)


def _cols(engine, table):
    return {c["name"] for c in inspect(engine).get_columns(table)}


def _indexes(engine, table="captured_matches"):
    return {i["name"]: tuple(i["column_names"]) for i in inspect(engine).get_indexes(table)}


def _all(engine, sql):
    with engine.connect() as conn:
        return conn.execute(text(sql)).all()


def test_upgrade_adds_the_columns_and_keeps_the_rows(engine):
    _run(engine, "upgrade")
    assert {"fingerprint", "source_started_at"} <= _cols(engine, "captured_matches")
    assert "pick" in _cols(engine, "captured_match_players")
    assert _indexes(engine)[INDEX] == ("game_key", "fingerprint")
    assert _all(engine, "SELECT id, external_id, fingerprint, source_started_at FROM captured_matches") == [
        (1, "match-1", None, None),
    ]
    assert _all(engine, "SELECT id, player_name, pick FROM captured_match_players ORDER BY id") == [
        (1, "alice", None), (2, "guest", None),
    ]

    with Session(engine) as s:  # the model reads what the migration built, and writes the new columns
        old = s.get(models.CapturedMatch, 1)
        assert (old.fingerprint, old.source_started_at, [p.pick for p in old.players]) == (None, None, [None, None])
        new = models.CapturedMatch(
            game_key="wows", external_id="abc:20261111104839", fingerprint="abc",
            source_started_at=datetime(2026, 11, 11, 10, 48, 39), private=False,
        )
        new.players.append(models.CapturedMatchPlayer(player_key="test_bob", player_name="Test_Bob", stats={},
                                                      pick="4100000001"))
        s.add(new)
        s.commit()
        assert s.get(models.CapturedMatch, new.id).players[0].pick == "4100000001"


def test_upgrade_is_idempotent(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")
    assert _indexes(engine)[INDEX] == ("game_key", "fingerprint")


def test_downgrade_drops_the_columns_and_keeps_the_rows(engine):
    _run(engine, "upgrade")
    with engine.begin() as conn:
        conn.execute(text("UPDATE captured_matches SET fingerprint = 'abc', source_started_at = '2026-11-11 10:48:39'"))
        conn.execute(text("UPDATE captured_match_players SET pick = '4100000001'"))
    _run(engine, "downgrade")
    assert not {"fingerprint", "source_started_at"} & _cols(engine, "captured_matches")
    assert "pick" not in _cols(engine, "captured_match_players")
    assert INDEX not in _indexes(engine)
    assert {"ix_captured_matches_game_key", "ix_captured_matches_event_id"} <= set(_indexes(engine))
    assert "ix_captured_match_players_match_id" in _indexes(engine, "captured_match_players")
    assert _all(engine, "SELECT id, external_id, category FROM captured_matches") == [(1, "match-1", "premier")]
    assert _all(engine, "SELECT id, player_name, stats FROM captured_match_players ORDER BY id") == [
        (1, "alice", '{"kills": 12}'), (2, "guest", "{}"),
    ]
    # The unique constraints came through the table copy.
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO captured_matches(game_key, external_id, private) VALUES ('cs2', 'match-1', 0)"))
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text(
                "INSERT INTO captured_match_players(match_id, player_key, player_name, stats)"
                " VALUES (1, '76561198000000001', 'again', '{}')"
            ))
    _run(engine, "downgrade")  # a re-run is a no-op

    _run(engine, "upgrade")
    assert _all(engine, "SELECT fingerprint FROM captured_matches") == [(None,)]


def test_the_whole_chain_from_an_empty_file_down_to_0048_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0049 must step over what's already there."""
    from alembic import command
    from alembic.script import ScriptDirectory

    import db_migrate

    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.remove(path)
    eng = create_engine(f"sqlite:///{path}")
    try:
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
        cfg = db_migrate._alembic_config()
        command.upgrade(cfg, "head")
        assert {"fingerprint", "source_started_at"} <= _cols(eng, "captured_matches")
        assert INDEX in _indexes(eng)

        command.downgrade(cfg, "0048_planning_slots")
        assert not {"fingerprint", "source_started_at"} & _cols(eng, "captured_matches")
        assert "pick" not in _cols(eng, "captured_match_players")

        command.upgrade(cfg, "head")
        assert "pick" in _cols(eng, "captured_match_players") and INDEX in _indexes(eng)
        head = ScriptDirectory.from_config(cfg).get_current_head()
        assert _all(eng, "SELECT version_num FROM alembic_version") == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
