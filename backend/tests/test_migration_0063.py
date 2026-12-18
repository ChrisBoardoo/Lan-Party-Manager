"""Tests for migration 0063 (users.is_architect)."""
import importlib.util
import os
import tempfile
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0063_user_architect.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0063", MIGRATION_PATH)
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
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'architect')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_adds_is_architect_column_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # idempotent
    cols = {c["name"] for c in inspect(engine).get_columns("users")}
    assert "is_architect" in cols
    with engine.connect() as conn:
        assert conn.execute(text("SELECT is_architect FROM users WHERE id = 1")).scalar() == 0

    _run(engine, "downgrade")
    cols_after = {c["name"] for c in inspect(engine).get_columns("users")}
    assert "is_architect" not in cols_after
    _run(engine, "downgrade")


def test_full_chain_to_0063_head_and_back(monkeypatch):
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
        cols = {c["name"] for c in inspect(eng).get_columns("users")}
        assert "is_architect" in cols
        command.downgrade(cfg, "0062_event_floorplan")
        cols_down = {c["name"] for c in inspect(eng).get_columns("users")}
        assert "is_architect" not in cols_down
        command.upgrade(cfg, "head")
        script = ScriptDirectory.from_config(cfg)
        head = script.get_current_head()
        revisions = {rev.revision for rev in script.walk_revisions()}
        assert "0063_user_architect" in revisions
        assert head is not None
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
