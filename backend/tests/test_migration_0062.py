"""Tests for migration 0062 (event_floorplans, event_floorplan_seats)."""
import importlib.util
import os
import tempfile
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text

import models

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0062_event_floorplan.py"
TABLES = ("event_floorplans", "event_floorplan_seats")


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0062", MIGRATION_PATH)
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
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice')"))
        conn.execute(text("INSERT INTO lan_events(id, title) VALUES (1, 'LAN 2027')"))
    yield eng
    eng.dispose()
    os.remove(path)


def test_creates_tables_reruns_cleanly_and_downgrades(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # idempotent
    assert set(TABLES) <= set(inspect(engine).get_table_names())
    for tbl in TABLES:
        assert tbl in models.Base.metadata.tables

    # Insert via SQL against the 0062 schema itself (not the HEAD ORM model,
    # which may add columns in later migrations such as 0071_floorplan_v2).
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO event_floorplans (event_id, room_width_m, room_depth_m, updated_by) "
                "VALUES (1, 9.5, 6.0, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO event_floorplan_seats (event_id, seat_key, seat_number, user_id) "
                "VALUES (1, 't1:F1', 1, 1)"
            )
        )
        assert conn.execute(text("SELECT room_width_m FROM event_floorplans")).scalar_one() == 9.5
        assert conn.execute(text("SELECT seat_key FROM event_floorplan_seats")).scalar_one() == "t1:F1"

    _run(engine, "downgrade")
    assert not (set(TABLES) & set(inspect(engine).get_table_names()))
    _run(engine, "downgrade")


def test_full_chain_from_empty_file_down_to_0061_and_back(monkeypatch):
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
        command.downgrade(cfg, "0061_predictions_and_meals")
        assert not (set(TABLES) & set(inspect(eng).get_table_names()))
        command.upgrade(cfg, "head")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
