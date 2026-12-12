"""Tests for the 0052 migration (duels, duel_moves).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). New tables: run
against real SQLite, twice to check the guard, then down; and the whole chain
from an empty file through Alembic itself, down to 0051 and back.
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0052_duels.py"
TABLES = {"duels", "duel_moves"}


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0052", MIGRATION_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.op = Operations(ctx)
            getattr(mod, step)()


@pytest.fixture
def engine():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    eng = create_engine(f"sqlite:///{path}")
    with eng.begin() as conn:
        conn.execute(text("CREATE TABLE users(id INTEGER PRIMARY KEY, username VARCHAR)"))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice'), (2, 'bob')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_creates_the_tables_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded: no error the second time
    insp = inspect(engine)
    assert TABLES <= set(insp.get_table_names())
    # The migration builds exactly what the models describe.
    for table in TABLES:
        assert {c["name"] for c in insp.get_columns(table)} == set(models.Base.metadata.tables[table].columns.keys())
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("duels")} == {"users"}
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("duel_moves")} == {"duels", "users"}

    now = datetime(2026, 11, 23, 12, 0, 0)
    with engine.begin() as conn:
        conn.execute(
            text("INSERT INTO duels(challenger_id, opponent_id, expires_at) VALUES (1, 2, :at)"), {"at": now},
        )
        row = conn.execute(text("SELECT game, status, move_days, ply, rev, created_at FROM duels")).one()
        assert row[:5] == ("chess", "pending", 3, 0, 0) and row[5] is not None
        conn.execute(text("INSERT INTO duel_moves(duel_id, ply, user_id, uci, san) VALUES (1, 1, 1, 'e2e4', 'e4')"))
    with pytest.raises(IntegrityError):  # one move per half-move of a game
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO duel_moves(duel_id, ply, user_id, uci, san) VALUES (1, 1, 2, 'd2d4', 'd4')"))

    with Session(engine) as s:  # the models read what the migration built
        duel = s.query(models.Duel).one()
        assert (duel.status, duel.white_id, [m.san for m in duel.moves]) == ("pending", None, ["e4"])

    _run(engine, "downgrade")
    assert not TABLES & set(inspect(engine).get_table_names())
    _run(engine, "downgrade")  # a re-run is a no-op


def test_a_database_that_ran_the_first_version_gets_the_reminder_column(engine):
    """The first 0052 (commit 83aefec) had no `reminded_ply`: a database it
    already ran on gets the column, its rows kept."""
    with engine.begin() as conn:
        conn.execute(text(
            "CREATE TABLE duels (id INTEGER PRIMARY KEY, game VARCHAR NOT NULL DEFAULT 'chess', "
            "challenger_id INTEGER NOT NULL, opponent_id INTEGER NOT NULL, status VARCHAR NOT NULL, "
            "move_days INTEGER NOT NULL DEFAULT 3, ply INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, "
            "expires_at DATETIME NOT NULL)"
        ))
        conn.execute(text(
            "INSERT INTO duels(challenger_id, opponent_id, status, expires_at) VALUES (1, 2, 'pending', '2026-12-01')"
        ))
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # and again: nothing more to add
    assert "reminded_ply" in {c["name"] for c in inspect(engine).get_columns("duels")}
    with engine.begin() as conn:
        assert conn.execute(text("SELECT status, reminded_ply FROM duels")).one() == ("pending", None)


def test_the_whole_chain_from_an_empty_file_down_to_0051_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0052 must step over what's already there."""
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
        assert TABLES <= set(inspect(eng).get_table_names())

        command.downgrade(cfg, "0051_merch")
        assert not TABLES & set(inspect(eng).get_table_names())

        command.upgrade(cfg, "head")
        assert TABLES <= set(inspect(eng).get_table_names())
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
