"""Tests for the 0048 migration (block_votes.available, block_votes.hour_vote).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). This one runs on
a 0047-era database holding what production holds: a proposal without a time
and the heatmap's hour votes on it. They become hour votes (counted for
nothing), and the model reads them; then up again (a no-op), down (the "can't
make it" answers go, the rest stays), and the whole chain from an empty file
through Alembic itself, down to 0047 and back.
"""
import importlib.util
import os
import tempfile
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session

import models

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0048_planning_slots.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0048", MIGRATION_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(mod, step)()
        conn.commit()


@pytest.fixture
def engine():
    """A 0047-era database: block_votes as it was, with October's hour votes."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    eng = create_engine(f"sqlite:///{path}")
    with eng.begin() as conn:
        for ddl in (
            "CREATE TABLE users(id INTEGER PRIMARY KEY, username VARCHAR)",
            "CREATE TABLE lan_events(id INTEGER PRIMARY KEY, title VARCHAR)",
            "CREATE TABLE schedule_blocks(id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES lan_events(id),"
            " game VARCHAR NOT NULL, proposed_start DATETIME, proposed_end DATETIME, status VARCHAR NOT NULL,"
            " locked_start DATETIME, locked_end DATETIME, color VARCHAR,"
            " created_by INTEGER NOT NULL REFERENCES users(id), created_at DATETIME)",
            "CREATE TABLE block_votes(id INTEGER PRIMARY KEY, block_id INTEGER NOT NULL REFERENCES schedule_blocks(id),"
            " user_id INTEGER NOT NULL REFERENCES users(id), slot_start DATETIME NOT NULL, created_at DATETIME,"
            " UNIQUE (block_id, user_id, slot_start))",
            "CREATE INDEX ix_block_votes_block_id ON block_votes (block_id)",
        ):
            conn.execute(text(ddl))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice'), (2, 'bob')"))
        conn.execute(text("INSERT INTO lan_events(id, title) VALUES (1, 'October LAN')"))
        conn.execute(text(
            "INSERT INTO schedule_blocks(id, event_id, game, status, created_by) VALUES (1, 1, 'CS2', 'proposed', 1)"
        ))
        conn.execute(text(
            "INSERT INTO block_votes(id, block_id, user_id, slot_start, created_at) VALUES"
            " (1, 1, 1, '2026-10-16 20:00:00.000000', '2026-10-10 12:00:00'),"
            " (2, 1, 1, '2026-10-16 21:00:00.000000', '2026-10-10 12:00:00'),"
            " (3, 1, 2, '2026-10-16 20:00:00.000000', '2026-10-11 09:00:00')"
        ))
    yield eng
    eng.dispose()
    os.remove(path)


def _cols(engine):
    return {c["name"] for c in inspect(engine).get_columns("block_votes")}


def _all(engine, sql):
    with engine.connect() as conn:
        return conn.execute(text(sql)).all()


def test_upgrade_marks_the_hour_votes_and_keeps_them(engine):
    _run(engine, "upgrade")
    assert {"available", "hour_vote"} <= _cols(engine)
    assert _all(engine, "SELECT id, user_id, available, hour_vote, created_at FROM block_votes ORDER BY id") == [
        (1, 1, 1, 1, "2026-10-10 12:00:00"), (2, 1, 1, 1, "2026-10-10 12:00:00"), (3, 2, 1, 1, "2026-10-11 09:00:00"),
    ]
    # A row written after the migration is an answer, "I'm in" unless it says.
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO block_votes(block_id, user_id, slot_start) VALUES (1, 2, '2026-10-16 22:00:00.000000')"
        ))
    assert _all(engine, "SELECT available, hour_vote FROM block_votes WHERE id = 4") == [(1, 0)]

    with Session(engine) as s:  # the model reads what the migration built
        old = s.get(models.BlockVote, 1)
        assert (old.available, old.hour_vote) == (True, True)
        s.add(models.BlockVote(block_id=1, user_id=1, slot_start=old.slot_start.replace(hour=23), available=False))
        s.commit()
        new = s.query(models.BlockVote).filter_by(user_id=1, available=False).one()
        assert new.hour_vote is False


def test_upgrade_is_idempotent(engine):
    _run(engine, "upgrade")
    with engine.begin() as conn:  # a member answers on an old hour: no longer an hour vote
        conn.execute(text("UPDATE block_votes SET hour_vote = 0, available = 0 WHERE id = 1"))
    _run(engine, "upgrade")
    assert _all(engine, "SELECT id, available, hour_vote FROM block_votes ORDER BY id") == [
        (1, 0, 0), (2, 1, 1), (3, 1, 1),
    ]


def test_downgrade_drops_the_no_answers_then_the_columns(engine):
    _run(engine, "upgrade")
    with engine.begin() as conn:
        conn.execute(text("UPDATE block_votes SET hour_vote = 0, available = 0 WHERE id = 1"))
    _run(engine, "downgrade")
    assert not {"available", "hour_vote"} & _cols(engine)
    # The "can't make it" is gone (it would read as "I'd play this hour"); the rest stays.
    assert _all(engine, "SELECT id FROM block_votes ORDER BY id") == [(2,), (3,)]
    assert ("block_id",) in {tuple(i["column_names"]) for i in inspect(engine).get_indexes("block_votes")}
    _run(engine, "downgrade")  # a re-run is a no-op

    _run(engine, "upgrade")
    assert _all(engine, "SELECT id, available, hour_vote FROM block_votes ORDER BY id") == [(2, 1, 1), (3, 1, 1)]


def test_the_whole_chain_from_an_empty_file_down_to_0047_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0048 must step over what's already there."""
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
        assert {"available", "hour_vote"} <= _cols(eng)

        command.downgrade(cfg, "0047_push_subscriptions")
        assert not {"available", "hour_vote"} & _cols(eng)

        command.upgrade(cfg, "head")
        assert {"available", "hour_vote"} <= _cols(eng)
        # The chain's head, not 0048 by name: a later revision moves it.
        head = ScriptDirectory.from_config(cfg).get_current_head()
        assert _all(eng, "SELECT version_num FROM alembic_version") == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
