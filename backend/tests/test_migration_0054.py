"""Tests for the 0054 migration (card_trades.pays_xp, cards.recycled_at).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). Two new columns:
run against real SQLite with rows already there, twice to check the guards,
then down (batch mode) without losing a row; and the whole chain from an empty
file through Alembic itself, down to 0053 and back.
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

MIGRATION_PATH = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "0054_trade_xp_recycling.py"


def _run(engine, step):
    spec = importlib.util.spec_from_file_location("m0054", MIGRATION_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.op = Operations(ctx)
            getattr(mod, step)()


@pytest.fixture
def engine():
    """The two tables as 0053 leaves them, as far as this migration needs, with
    a trade item pointing at a card: the batch downgrade copies `cards` and
    must keep it."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    eng = create_engine(f"sqlite:///{path}")
    with eng.begin() as conn:
        conn.execute(text(
            "CREATE TABLE cards (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, face_id INTEGER NOT NULL, "
            "slot INTEGER NOT NULL, rarity VARCHAR NOT NULL, kind VARCHAR NOT NULL, acquired_at DATETIME)"
        ))
        conn.execute(text(
            "CREATE TABLE card_trades (id INTEGER PRIMARY KEY, proposer_id INTEGER NOT NULL, "
            "recipient_id INTEGER NOT NULL, status VARCHAR NOT NULL, decided_at DATETIME, "
            "expires_at DATETIME NOT NULL)"
        ))
        conn.execute(text(
            "CREATE TABLE card_trade_items (id INTEGER PRIMARY KEY, trade_id INTEGER NOT NULL "
            "REFERENCES card_trades(id), card_id INTEGER NOT NULL REFERENCES cards(id), from_user_id INTEGER NOT NULL)"
        ))
        conn.execute(text(
            "INSERT INTO cards(id, owner_id, face_id, slot, rarity, kind) VALUES "
            "(1, 1, 10, 1, 'common', 'pulled'), (2, 2, 11, 1, 'common', 'pulled')"
        ))
        conn.execute(text(
            "INSERT INTO card_trades(id, proposer_id, recipient_id, status, decided_at, expires_at) "
            "VALUES (1, 1, 2, 'accepted', '2026-11-20 20:00:00', '2026-11-27')"
        ))
        conn.execute(text(
            "INSERT INTO card_trade_items(trade_id, card_id, from_user_id) VALUES (1, 1, 1), (1, 2, 2)"
        ))
    yield eng
    eng.dispose()
    os.remove(path)


def test_adds_both_columns_reruns_cleanly_and_downgrades_keeping_every_row(engine):
    _run(engine, "upgrade")
    _run(engine, "upgrade")  # guarded: no error the second time
    insp = inspect(engine)
    assert "pays_xp" in {c["name"] for c in insp.get_columns("card_trades")}
    assert "recycled_at" in {c["name"] for c in insp.get_columns("cards")}

    with engine.begin() as conn:
        # Nothing backfilled: an old trade has no answer (no XP, still counted
        # for the contract), no card is recycled.
        assert conn.execute(text("SELECT pays_xp FROM card_trades")).all() == [(None,)]
        assert conn.execute(text("SELECT recycled_at FROM cards")).all() == [(None,), (None,)]
        conn.execute(text("UPDATE card_trades SET pays_xp = 1"))
        conn.execute(text("UPDATE cards SET recycled_at = '2026-11-25 21:00:00' WHERE id = 2"))
    with Session(engine) as s:  # the model's columns read what the migration built
        assert s.query(models.CardTrade.pays_xp).scalar() is True
        assert s.query(models.Card.recycled_at).filter(models.Card.id == 2).scalar() is not None

    _run(engine, "downgrade")
    insp = inspect(engine)
    assert "pays_xp" not in {c["name"] for c in insp.get_columns("card_trades")}
    assert "recycled_at" not in {c["name"] for c in insp.get_columns("cards")}
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM cards")).scalar() == 2
        assert conn.execute(text("SELECT count(*) FROM card_trades")).scalar() == 1
        assert conn.execute(text("SELECT card_id FROM card_trade_items ORDER BY card_id")).all() == [(1,), (2,)]
    _run(engine, "downgrade")  # a re-run is a no-op


def test_the_whole_chain_from_an_empty_file_down_to_0053_and_back(monkeypatch):
    """Through Alembic itself, as the app runs it: 0001 builds today's schema
    from the models, so 0054 must step over what's already there."""
    from alembic import command
    from alembic.script import ScriptDirectory

    import db_migrate

    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.remove(path)
    eng = create_engine(f"sqlite:///{path}")

    def columns(table):
        return {c["name"] for c in inspect(eng).get_columns(table)}

    try:
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
        cfg = db_migrate._alembic_config()
        command.upgrade(cfg, "head")
        assert "pays_xp" in columns("card_trades") and "recycled_at" in columns("cards")

        command.downgrade(cfg, "0053_duel_messages")
        assert "pays_xp" not in columns("card_trades") and "recycled_at" not in columns("cards")

        command.upgrade(cfg, "head")
        assert "pays_xp" in columns("card_trades") and "recycled_at" in columns("cards")
        head = ScriptDirectory.from_config(cfg).get_current_head()
        with eng.connect() as conn:
            assert conn.execute(text("SELECT version_num FROM alembic_version")).all() == [(head,)]
    finally:
        eng.dispose()
        os.remove(path)
