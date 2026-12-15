"""Tests for migration 0061 (match_predictions, event_meals, event_meal_likes).

Up twice (guarded), models read/write them, down twice; and the full Alembic
chain from an empty SQLite file down to 0060_chat_poll_expires and back to head.
"""
import importlib.util
import os
import tempfile
from datetime import date
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session

import models

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0061_predictions_and_meals.py"
TABLES = ("match_predictions", "event_meals", "event_meal_likes")


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0061", MIGRATION_PATH)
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
        conn.execute(text("CREATE TABLE lan_events(id INTEGER PRIMARY KEY, title VARCHAR)"))
        conn.execute(text("CREATE TABLE teams(id INTEGER PRIMARY KEY, team_name VARCHAR)"))
        conn.execute(text("CREATE TABLE matches(id INTEGER PRIMARY KEY, status VARCHAR)"))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice'), (2, 'bob')"))
        conn.execute(text("INSERT INTO lan_events(id, title) VALUES (1, 'LAN 2027')"))
        conn.execute(text("INSERT INTO teams(id, team_name) VALUES (1, 'Alpha'), (2, 'Beta')"))
        conn.execute(text("INSERT INTO matches(id, status) VALUES (1, 'pending')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_creates_tables_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded
    insp = inspect(engine)
    assert set(TABLES) <= set(insp.get_table_names())
    for tbl in TABLES:
        assert tbl in models.Base.metadata.tables

    with Session(engine) as s:
        s.add(models.MatchPrediction(match_id=1, user_id=1, predicted_team_id=1, wager_xp=25))
        meal = models.EventMeal(
            event_id=1,
            meal_date=date(2027, 3, 12),
            slot="dinner",
            title="Tartiflette",
            chef_user_id=1,
            created_by=1,
        )
        s.add(meal)
        s.flush()
        s.add(models.EventMealLike(meal_id=meal.id, user_id=2))
        s.commit()

        assert s.query(models.MatchPrediction).one().wager_xp == 25
        assert s.query(models.EventMeal).one().title == "Tartiflette"
        assert s.query(models.EventMealLike).count() == 1

    _run(engine, "downgrade")
    assert not (set(TABLES) & set(inspect(engine).get_table_names()))
    _run(engine, "downgrade")  # idempotent


def test_full_chain_from_empty_file_down_to_0060_and_back(monkeypatch):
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
        command.downgrade(cfg, "0060_chat_poll_expires")
        assert not (set(TABLES) & set(inspect(eng).get_table_names()))
        command.upgrade(cfg, "head")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
