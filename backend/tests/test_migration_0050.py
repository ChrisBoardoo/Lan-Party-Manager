"""Tests for the 0050 migration (game_servers).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). A new table: run
against real SQLite, twice to check the guard, then down; and the whole chain
from an empty file through Alembic itself, down to 0049 and back.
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0050_game_servers.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0050", MIGRATION_PATH)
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
        conn.execute(text("CREATE TABLE games(id INTEGER PRIMARY KEY, name VARCHAR)"))
        conn.execute(text("CREATE TABLE lan_events(id INTEGER PRIMARY KEY, title VARCHAR)"))
        conn.execute(text("INSERT INTO games(id, name) VALUES (1, 'Counter-Strike 2')"))
        conn.execute(text("INSERT INTO lan_events(id, title) VALUES (1, 'October LAN')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_creates_the_table_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded: no error the second time
    insp = inspect(engine)
    assert {c["name"] for c in insp.get_columns("game_servers")} == {
        "id", "game_id", "name", "address", "port", "password", "steam_join", "event_id", "created_at",
    }
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("game_servers")} == {"games", "lan_events"}
    indexed = {tuple(i["column_names"]) for i in insp.get_indexes("game_servers")}
    assert {("game_id",), ("event_id",)} <= indexed

    with engine.begin() as conn:
        conn.execute(text("INSERT INTO game_servers(game_id, address, port) VALUES (1, '192.168.1.20', 27015)"))
        row = conn.execute(text("SELECT steam_join, event_id, created_at FROM game_servers")).one()
        assert row[0] == 0 and row[1] is None and row[2] is not None

    with Session(engine) as s:  # the model reads what the migration built
        server = s.query(models.GameServer).one()
        assert (server.game_id, server.address, server.port, server.steam_join) == (1, "192.168.1.20", 27015, False)

    _run(engine, "downgrade")
    assert "game_servers" not in inspect(engine).get_table_names()
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0049_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0050 must step over what's already there."""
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
        assert "game_servers" in inspect(eng).get_table_names()

        command.downgrade(cfg, "0049_capture_fingerprint")
        assert "game_servers" not in inspect(eng).get_table_names()

        command.upgrade(cfg, "head")
        assert "game_servers" in inspect(eng).get_table_names()
        head = ScriptDirectory.from_config(cfg).get_current_head()  # 0050 until a later revision
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
