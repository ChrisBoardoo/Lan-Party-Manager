"""Tests for the 0053 migration (duel_messages, the players' chat).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). A new table: run
against real SQLite, twice to check the guard, then down; and the whole chain
from an empty file through Alembic itself, down to 0052 and back.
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
from sqlalchemy.orm import Session

import models

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0053_duel_messages.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0053", MIGRATION_PATH)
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
        # 0052's table, as far as this migration needs it.
        conn.execute(text(
            "CREATE TABLE duels (id INTEGER PRIMARY KEY, challenger_id INTEGER NOT NULL, "
            "opponent_id INTEGER NOT NULL, status VARCHAR NOT NULL, expires_at DATETIME NOT NULL)"
        ))
        conn.execute(text(
            "INSERT INTO duels(challenger_id, opponent_id, status, expires_at) VALUES (1, 2, 'active', '2026-12-01')"
        ))
    yield eng
    eng.dispose()
    os.remove(path)


def test_creates_the_table_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded: no error the second time
    insp = inspect(engine)
    assert "duel_messages" in insp.get_table_names()
    # The migration builds exactly what the model describes.
    columns = {c["name"] for c in insp.get_columns("duel_messages")}
    assert columns == set(models.Base.metadata.tables["duel_messages"].columns.keys())
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("duel_messages")} == {"duels", "users"}

    with engine.begin() as conn:
        conn.execute(text("INSERT INTO duel_messages(duel_id, user_id, content) VALUES (1, 1, 'GG')"))
        assert conn.execute(text("SELECT created_at FROM duel_messages")).scalar() is not None
    with Session(engine) as s:  # the model reads what the migration built
        message = s.query(models.DuelMessage).one()
        assert (message.duel_id, message.user_id, message.content) == (1, 1, "GG")
        assert isinstance(message.created_at, datetime)

    _run(engine, "downgrade")
    assert "duel_messages" not in inspect(engine).get_table_names()
    assert "duels" in inspect(engine).get_table_names()  # 0052's table stays
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0052_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0053 must step over what's already there."""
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
        assert "duel_messages" in inspect(eng).get_table_names()

        command.downgrade(cfg, "0052_duels")
        tables = set(inspect(eng).get_table_names())
        assert "duel_messages" not in tables and {"duels", "duel_moves"} <= tables

        command.upgrade(cfg, "head")
        assert "duel_messages" in inspect(eng).get_table_names()
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
