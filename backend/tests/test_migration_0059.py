"""Tests for the 0059 migration (bot_games, bot_ratings: chess against the
computer). Up twice (guarded), the models read and write it, down; and the
whole chain from an empty file through Alembic itself, down to 0058 and back.
conftest builds the schema from the models, so this is the migration's only
coverage (see test_migration_0020's docstring)."""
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0059_bot_games.py"
TABLES = ("bot_games", "bot_ratings")


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0059", MIGRATION_PATH)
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


def test_creates_the_tables_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded
    insp = inspect(engine)
    for table in TABLES:
        assert {c["name"] for c in insp.get_columns(table)} == set(models.Base.metadata.tables[table].columns.keys())
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO bot_ratings(user_id) VALUES (1)"))
        assert conn.execute(text("SELECT rating, games, best_win FROM bot_ratings")).all() == [(600, 0, None)]
    with Session(engine) as s:
        s.add(models.BotGame(user_id=1, bot_elo=600, color="white", started_at=datetime(2026, 12, 4, 18)))
        s.commit()
        game = s.query(models.BotGame).one()
        assert (game.status, game.plies, game.result) == ("playing", 0, None)
        assert s.get(models.BotRating, 1).rating == 600
    with engine.connect() as conn:  # the users table here is a stub: join in SQL
        assert conn.execute(text(
            "SELECT u.username FROM bot_ratings r JOIN users u ON u.id = r.user_id"
        )).all() == [("alice",)]
    _run(engine, "downgrade")
    assert not set(TABLES) & set(inspect(engine).get_table_names())
    with engine.connect() as conn:
        assert conn.execute(text("SELECT username FROM users")).all() == [("alice",)]
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0058_and_back(monkeypatch):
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
        command.downgrade(cfg, "0058_chat_media_polls")
        assert not set(TABLES) & set(inspect(eng).get_table_names())
        command.upgrade(cfg, "head")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
