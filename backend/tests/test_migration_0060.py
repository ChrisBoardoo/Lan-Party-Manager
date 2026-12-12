"""Tests for the 0060 migration (chat_messages.poll_expires_at: optional
countdown / auto-lock for Craving Chat polls). Up twice (guarded), the model
reads and writes it, down; and the whole chain from an empty file through
Alembic itself, down to 0059 and back. conftest builds the schema from the
models, so this is the migration's only coverage (see test_migration_0020's
docstring)."""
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0060_chat_poll_expires.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0060", MIGRATION_PATH)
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
        conn.execute(text(
            "CREATE TABLE chat_messages("
            "id INTEGER PRIMARY KEY, event_id INTEGER, user_id INTEGER, "
            "content TEXT, image_url VARCHAR, created_at DATETIME)"
        ))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice')"))
        conn.execute(text(
            "INSERT INTO chat_messages(id, event_id, user_id, content) VALUES (1, 1, 1, 'Pizza ?')"
        ))
    yield eng
    eng.dispose()
    os.remove(path)


def test_adds_the_column_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded
    insp = inspect(engine)
    assert "poll_expires_at" in {c["name"] for c in insp.get_columns("chat_messages")}
    assert "poll_expires_at" in models.Base.metadata.tables["chat_messages"].columns
    with engine.begin() as conn:
        assert conn.execute(text("SELECT poll_expires_at FROM chat_messages")).all() == [(None,)]
        conn.execute(
            text("UPDATE chat_messages SET poll_expires_at = :ts WHERE id = 1"),
            {"ts": datetime(2026, 12, 9, 22, 0)},
        )
    with Session(engine) as s:
        row = s.execute(text("SELECT poll_expires_at FROM chat_messages WHERE id = 1")).one()
        assert row[0] is not None
    _run(engine, "downgrade")
    insp = inspect(engine)
    assert "poll_expires_at" not in {c["name"] for c in insp.get_columns("chat_messages")}
    with engine.connect() as conn:
        assert conn.execute(text("SELECT content FROM chat_messages")).all() == [("Pizza ?",)]
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0059_and_back(monkeypatch):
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
        assert "poll_expires_at" in {c["name"] for c in inspect(eng).get_columns("chat_messages")}
        command.downgrade(cfg, "0059_bot_games")
        assert "poll_expires_at" not in {c["name"] for c in inspect(eng).get_columns("chat_messages")}
        command.upgrade(cfg, "head")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        assert head == "0060_chat_poll_expires"
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
