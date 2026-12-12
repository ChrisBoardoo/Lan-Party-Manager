"""Tests for the 0057 migration (chat_reads: unread counts, "seen by", opt-in
notifications). A new table: up twice (guarded), the model reads it, down; and
the whole chain from an empty file through Alembic itself, down to 0056 and
back. conftest builds the schema from the models, so this is the migration's
only coverage (see test_migration_0020's docstring)."""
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0057_chat_reads.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0057", MIGRATION_PATH)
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
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_creates_the_table_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded
    insp = inspect(engine)
    assert {c["name"] for c in insp.get_columns("chat_reads")} == set(models.Base.metadata.tables["chat_reads"].columns.keys())
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO chat_reads(user_id) VALUES (1)"))
    with Session(engine) as s:
        row = s.get(models.ChatRead, 1)
        assert (row.last_read_message_id, row.notify_all, row.last_notified_at) == (0, False, None)
    _run(engine, "downgrade")
    assert "chat_reads" not in inspect(engine).get_table_names()
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0056_and_back(monkeypatch):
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
        assert "chat_reads" in inspect(eng).get_table_names()
        command.downgrade(cfg, "0056_chat_thread")
        assert "chat_reads" not in inspect(eng).get_table_names()
        command.upgrade(cfg, "head")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
