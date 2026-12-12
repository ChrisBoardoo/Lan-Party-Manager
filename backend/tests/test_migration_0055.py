"""Tests for the 0055 migration (user_cosmetics, users.avatar_frame / name_effect).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). Against real
SQLite with a user already there: up twice to check the guards, then down
(the columns go in place, `users` keeps its rows); and the whole chain from an
empty file through Alembic itself, down to 0054 and back.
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0055_avatar_frames.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0055", MIGRATION_PATH)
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
        conn.execute(text("CREATE TABLE users(id INTEGER PRIMARY KEY, username VARCHAR NOT NULL)"))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice'), (2, 'bob')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_creates_the_table_and_columns_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded: no error the second time
    insp = inspect(engine)
    assert "user_cosmetics" in insp.get_table_names()
    columns = {c["name"] for c in insp.get_columns("user_cosmetics")}
    assert columns == set(models.Base.metadata.tables["user_cosmetics"].columns.keys())
    assert {"avatar_frame", "name_effect"} <= {c["name"] for c in insp.get_columns("users")}

    with engine.begin() as conn:
        assert conn.execute(text("SELECT avatar_frame, name_effect FROM users")).all() == [(None, None), (None, None)]
        conn.execute(text("INSERT INTO user_cosmetics(user_id, item, cost_xp) VALUES (1, 'frame_holo', 200)"))
        conn.execute(text("UPDATE users SET avatar_frame = 'holo' WHERE id = 1"))
    with Session(engine) as s:  # the model reads what the migration built
        bought = s.query(models.UserCosmetic).one()
        assert (bought.user_id, bought.item, bought.cost_xp) == (1, "frame_holo", 200)
        assert bought.created_at is not None
        assert s.query(models.User.avatar_frame).filter(models.User.id == 1).scalar() == "holo"
    with pytest.raises(Exception):  # one row per member and item
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO user_cosmetics(user_id, item, cost_xp) VALUES (1, 'frame_holo', 200)"))

    _run(engine, "downgrade")
    insp = inspect(engine)
    assert "user_cosmetics" not in insp.get_table_names()
    assert not {"avatar_frame", "name_effect"} & {c["name"] for c in insp.get_columns("users")}
    with engine.begin() as conn:
        assert conn.execute(text("SELECT id, username FROM users ORDER BY id")).all() == [(1, "alice"), (2, "bob")]
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0054_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0055 must step over what's already there."""
    from alembic import command
    from alembic.script import ScriptDirectory

    import db_migrate

    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.remove(path)
    eng = create_engine(f"sqlite:///{path}")

    def state():
        insp = inspect(eng)
        return "user_cosmetics" in insp.get_table_names(), {"avatar_frame", "name_effect"} <= {
            c["name"] for c in insp.get_columns("users")
        }

    try:
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
        cfg = db_migrate._alembic_config()
        command.upgrade(cfg, "head")
        assert state() == (True, True)
        command.downgrade(cfg, "0054_trade_xp_recycling")
        assert state() == (False, False)
        command.upgrade(cfg, "head")
        assert state() == (True, True)
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
