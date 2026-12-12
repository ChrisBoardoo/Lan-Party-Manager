"""Tests for the 0056 migration (the Craving Chat's continuous thread).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). Against real
SQLite: the index for the WebSocket poll, the latest LAN pin carried over to
the thread, a second run, the downgrade; and the whole chain from an empty file
through Alembic itself, down to 0055 and back.
"""
import importlib.util
import os
import tempfile
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0056_chat_thread.py"
PIN_KEY = "craving_chat_pinned_message_id"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0056", MIGRATION_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.op = Operations(ctx)
            getattr(mod, step)()


@pytest.fixture
def engine():
    """Two LANs with a pin each (the newer one wins) and their messages."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    eng = create_engine(f"sqlite:///{path}")
    with eng.begin() as conn:
        conn.execute(text("CREATE TABLE lan_events (id INTEGER PRIMARY KEY, start_date DATE, pinned_message_id INTEGER)"))
        conn.execute(text(
            "CREATE TABLE chat_messages (id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL, content TEXT, updated_at DATETIME)"
        ))
        conn.execute(text("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, key VARCHAR UNIQUE NOT NULL, value TEXT)"))
        conn.execute(text("INSERT INTO chat_messages(id, event_id, content) VALUES (1, 1, 'old'), (2, 2, 'new')"))
        conn.execute(text(
            "INSERT INTO lan_events(id, start_date, pinned_message_id) VALUES (1, '2026-03-01', 1), (2, '2026-10-14', 2)"
        ))
    yield eng
    eng.dispose()
    os.remove(path)


def _pin(engine):
    with engine.begin() as conn:
        return conn.execute(text("SELECT value FROM app_settings WHERE key = :k"), {"k": PIN_KEY}).scalar()


def test_indexes_the_poll_and_carries_the_latest_pin_over(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded: no error, no second setting
    assert "ix_chat_messages_updated_at" in {i["name"] for i in inspect(engine).get_indexes("chat_messages")}
    assert _pin(engine) == "2"  # the October LAN's pin, the newer one
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM app_settings WHERE key = :k"), {"k": PIN_KEY}).scalar() == 1
        # The LAN pins stay where they were.
        assert conn.execute(text("SELECT pinned_message_id FROM lan_events ORDER BY id")).all() == [(1,), (2,)]

    _run(engine, "downgrade")
    assert "ix_chat_messages_updated_at" not in {i["name"] for i in inspect(engine).get_indexes("chat_messages")}
    assert _pin(engine) is None
    _run(engine, "downgrade")  # a re-run is a no-op


def test_no_pin_anywhere_writes_no_setting(engine):
    with engine.begin() as conn:
        conn.execute(text("UPDATE lan_events SET pinned_message_id = NULL"))
    _run(engine, "upgrade")
    assert _pin(engine) is None


def test_the_whole_chain_from_an_empty_file_down_to_0055_and_back(monkeypatch):
    from alembic import command
    from alembic.script import ScriptDirectory

    import db_migrate

    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.remove(path)
    eng = create_engine(f"sqlite:///{path}")

    def indexed():
        return "ix_chat_messages_updated_at" in {i["name"] for i in inspect(eng).get_indexes("chat_messages")}

    try:
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
        cfg = db_migrate._alembic_config()
        command.upgrade(cfg, "head")
        assert indexed()
        command.downgrade(cfg, "0055_avatar_frames")
        assert not indexed()
        command.upgrade(cfg, "head")
        assert indexed()
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
