"""Tests for the 0047 migration (push_subscriptions).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). A new table: run
against real SQLite, twice to check the guard, then down; and the whole chain
from an empty file through Alembic itself, down to 0046 and back.
"""
import importlib.util
import os
import tempfile
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0047_push_subscriptions.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0047", MIGRATION_PATH)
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


def test_creates_the_table_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded: no error the second time
    insp = inspect(engine)
    assert {c["name"] for c in insp.get_columns("push_subscriptions")} == {
        "id", "user_id", "kind", "endpoint", "p256dh", "auth", "announcements", "user_agent",
        "created_at", "last_used_at",
    }
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("push_subscriptions")} == {"users"}
    assert ("user_id",) in {tuple(i["column_names"]) for i in insp.get_indexes("push_subscriptions")}

    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth)"
            " VALUES (1, 'https://fcm.googleapis.com/fcm/send/a', 'p', 'a')"
        ))
        row = conn.execute(text("SELECT kind, announcements, created_at FROM push_subscriptions")).one()
        assert row[0] == "webpush" and row[1] == 0 and row[2] is not None
    with pytest.raises(IntegrityError):  # one endpoint, one row
        with engine.begin() as conn:
            conn.execute(text(
                "INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth)"
                " VALUES (2, 'https://fcm.googleapis.com/fcm/send/a', 'p', 'a')"
            ))

    with Session(engine) as s:  # the model reads what the migration built
        sub = s.query(models.PushSubscription).one()
        assert (sub.user_id, sub.kind, sub.announcements, sub.last_used_at) == (1, "webpush", False, None)

    _run(engine, "downgrade")
    assert "push_subscriptions" not in inspect(engine).get_table_names()
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0046_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0047 must step over what's already there."""
    from alembic import command

    import db_migrate

    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.remove(path)
    eng = create_engine(f"sqlite:///{path}")
    try:
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
        cfg = db_migrate._alembic_config()
        command.upgrade(cfg, "head")
        assert "push_subscriptions" in inspect(eng).get_table_names()

        command.downgrade(cfg, "0046_tournament_best_of")
        assert "push_subscriptions" not in inspect(eng).get_table_names()

        command.upgrade(cfg, "head")
        assert "push_subscriptions" in inspect(eng).get_table_names()
        from alembic.script import ScriptDirectory

        head = ScriptDirectory.from_config(cfg).get_current_head()  # 0047 until a later revision
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
