"""Tests for the 0058 migration (chat lot 3: chat_messages.image_url, the poll
choices and votes). Up twice (guarded), the models read and write it, down;
and the whole chain from an empty file through Alembic itself, down to 0057
and back. conftest builds the schema from the models, so this is the
migration's only coverage (see test_migration_0020's docstring)."""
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0058_chat_media_polls.py"
TABLES = ("chat_poll_options", "chat_poll_votes")


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0058", MIGRATION_PATH)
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
            "CREATE TABLE chat_messages(id INTEGER PRIMARY KEY, event_id INTEGER, user_id INTEGER, content TEXT)"
        ))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice')"))
        conn.execute(text("INSERT INTO chat_messages(id, event_id, user_id, content) VALUES (1, 1, 1, 'ARAM ?')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_adds_the_column_and_tables_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded
    insp = inspect(engine)
    assert "image_url" in {c["name"] for c in insp.get_columns("chat_messages")}
    for table in TABLES:
        assert {c["name"] for c in insp.get_columns(table)} == set(models.Base.metadata.tables[table].columns.keys())
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO chat_poll_options(id, message_id, position, label) VALUES (1, 1, 0, 'Oui')"))
        conn.execute(text("INSERT INTO chat_poll_votes(message_id, option_id, user_id) VALUES (1, 1, 1)"))
        with pytest.raises(Exception):  # one vote per member per poll
            with conn.begin_nested():
                conn.execute(text("INSERT INTO chat_poll_votes(message_id, option_id, user_id) VALUES (1, 1, 1)"))
        assert conn.execute(text("SELECT image_url FROM chat_messages")).all() == [(None,)]
    with Session(engine) as s:
        vote = s.query(models.ChatPollVote).one()
        assert (vote.option.label, vote.user_id) == ("Oui", 1)
    _run(engine, "downgrade")
    insp = inspect(engine)
    assert not set(TABLES) & set(insp.get_table_names())
    assert "image_url" not in {c["name"] for c in insp.get_columns("chat_messages")}
    with engine.connect() as conn:
        assert conn.execute(text("SELECT content FROM chat_messages")).all() == [("ARAM ?",)]
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0057_and_back(monkeypatch):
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
        assert set(TABLES) <= set(inspect(eng).get_table_names())
        command.downgrade(cfg, "0057_chat_reads")
        assert not set(TABLES) & set(inspect(eng).get_table_names())
        command.upgrade(cfg, "head")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
