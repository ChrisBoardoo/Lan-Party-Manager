"""Tests for the 0051 migration (merch_items, merch_item_photos, merch_owned).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). New tables: run
against real SQLite, twice to check the guard, then down; and the whole chain
from an empty file through Alembic itself, down to 0050 and back.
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0051_merch.py"
TABLES = {"merch_items", "merch_item_photos", "merch_owned"}


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0051", MIGRATION_PATH)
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
    _run(engine, "upgrade")  # guarded: no error the second time
    insp = inspect(engine)
    assert TABLES <= set(insp.get_table_names())
    assert {c["name"] for c in insp.get_columns("merch_items")} == {
        "id", "name", "description", "price_cents", "link_url", "sort_order", "featured", "created_at",
    }
    assert {c["name"] for c in insp.get_columns("merch_item_photos")} == {"id", "item_id", "url", "sort_order", "created_at"}
    assert {c["name"] for c in insp.get_columns("merch_owned")} == {"id", "item_id", "user_id", "size", "color", "created_at"}
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("merch_owned")} == {"merch_items", "users"}
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("merch_item_photos")} == {"merch_items"}

    with engine.begin() as conn:
        conn.execute(text("INSERT INTO merch_items(name, link_url) VALUES ('Crew hoodie', 'https://shop.example/hoodie')"))
        row = conn.execute(text("SELECT sort_order, featured, price_cents, created_at FROM merch_items")).one()
        assert row[0] == 0 and row[1] == 0 and row[2] is None and row[3] is not None
        conn.execute(text("INSERT INTO merch_owned(item_id, user_id, size) VALUES (1, 1, 'L')"))
    with pytest.raises(IntegrityError):  # one "I own one" per member and item
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO merch_owned(item_id, user_id) VALUES (1, 1)"))

    with Session(engine) as s:  # the models read what the migration built
        item = s.query(models.MerchItem).one()
        assert (item.name, item.featured, item.photos) == ("Crew hoodie", False, [])
        assert s.query(models.MerchOwned).one().size == "L"

    _run(engine, "downgrade")
    assert not TABLES & set(inspect(engine).get_table_names())
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0050_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0051 must step over what's already there."""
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
        assert TABLES <= set(inspect(eng).get_table_names())

        command.downgrade(cfg, "0050_game_servers")
        assert not TABLES & set(inspect(eng).get_table_names())

        command.upgrade(cfg, "head")
        assert TABLES <= set(inspect(eng).get_table_names())
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
