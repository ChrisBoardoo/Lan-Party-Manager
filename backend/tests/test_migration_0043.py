"""Tests for the 0043 migration (Souvenir decks).

conftest builds the schema from Base.metadata, so migrations get no coverage
from the normal suite (see test_migration_0020's docstring). This one rebuilds
card_faces (batch mode, to make user_id nullable) on a table that already holds
cards in production: run it on top of real 0035 + 0042 schemas holding a face,
a booster and a card, and check the rows, the indexes and uq_card_face all
survive — then that it re-runs cleanly and goes back down.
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

VERSIONS = Path(__file__).resolve().parent.parent / "alembic" / "versions"


def _run(engine, filename, step):
    spec = importlib.util.spec_from_file_location(filename[:-3], VERSIONS / filename)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(mod, step)()
        conn.commit()


@pytest.fixture
def engine():
    """A 0042-era database: alice holds a card of bob from LAN 1."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    eng = create_engine(f"sqlite:///{path}")
    with eng.begin() as conn:
        conn.execute(text("CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT)"))
        conn.execute(text("CREATE TABLE lan_events(id INTEGER PRIMARY KEY, title TEXT)"))
        conn.execute(text("CREATE TABLE event_trophies(id INTEGER PRIMARY KEY)"))
        conn.execute(text("INSERT INTO users(id, username) VALUES (1, 'alice'), (2, 'bob')"))
        conn.execute(text("INSERT INTO lan_events(id, title) VALUES (1, 'LAN')"))
    _run(eng, "0035_cards.py", "upgrade")
    _run(eng, "0042_card_trades.py", "upgrade")
    with eng.begin() as conn:
        conn.execute(text("INSERT INTO card_faces(id, event_id, user_id, username) VALUES (7, 1, 2, 'bob')"))
        conn.execute(text(
            "INSERT INTO card_boosters(id, owner_id, source_type, source_id, event_id, size, epic_rate)"
            " VALUES (3, 1, 'attendance', 1, 1, 1, 0.08)"
        ))
        conn.execute(text("INSERT INTO cards(id, booster_id, owner_id, face_id) VALUES (5, 3, 1, 7)"))
    yield eng
    eng.dispose()
    os.remove(path)


def _faces(engine):
    return {c["name"]: c for c in inspect(engine).get_columns("card_faces")}


def test_upgrade_keeps_the_cards_and_adds_the_souvenirs(engine):
    _run(engine, "0043_souvenir_decks.py", "upgrade")
    cols = _faces(engine)
    assert cols["user_id"]["nullable"] is True and cols["username"]["nullable"] is True
    assert {"kind", "caption", "emoji", "position", "media_id", "event_trophy_id", "focus_x", "focus_y",
            "withdrawn_at", "design"} <= set(cols)

    with engine.begin() as conn:
        # The existing face is a member's, its id unchanged; the card still points at it.
        assert conn.execute(text("SELECT id, kind, user_id FROM card_faces")).all() == [(7, "member", 2)]
        assert conn.execute(text("SELECT face_id FROM cards WHERE id = 5")).scalar() == 7
        assert conn.execute(text("SELECT kind FROM card_boosters WHERE id = 3")).scalar() == "members"
        # Souvenirs: no member, several per LAN.
        conn.execute(text(
            "INSERT INTO card_faces(event_id, kind, position) VALUES (1, 'souvenir', 1), (1, 'souvenir', 2)"
        ))

    insp = inspect(engine)
    assert {"ix_card_faces_event_id", "ix_card_faces_user_id", "ix_card_faces_media_id"} <= {
        i["name"] for i in insp.get_indexes("card_faces")}
    assert {fk["referred_table"] for fk in insp.get_foreign_keys("card_faces")} == {
        "lan_events", "users", "event_trophies"}
    assert {"souvenir_decks", "souvenir_withdrawal_requests"} <= set(insp.get_table_names())
    # Still one face per member and LAN after the rebuild.
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO card_faces(event_id, user_id, username) VALUES (1, 2, 'bob')"))


def test_one_pending_request_per_member_and_card(engine):
    _run(engine, "0043_souvenir_decks.py", "upgrade")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO souvenir_withdrawal_requests(face_id, user_id, resolved_at, outcome)"
                          " VALUES (7, 1, '2026-10-30 12:00:00', 'kept')"))
        conn.execute(text("INSERT INTO souvenir_withdrawal_requests(face_id, user_id) VALUES (7, 1)"))
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO souvenir_withdrawal_requests(face_id, user_id) VALUES (7, 1)"))


def test_upgrade_is_idempotent(engine):
    _run(engine, "0043_souvenir_decks.py", "upgrade")
    _run(engine, "0043_souvenir_decks.py", "upgrade")
    assert _faces(engine)["user_id"]["nullable"] is True


def test_downgrade_drops_the_souvenirs_and_restores_not_null(engine):
    _run(engine, "0043_souvenir_decks.py", "upgrade")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO card_faces(id, event_id, kind, position) VALUES (8, 1, 'souvenir', 1)"))
        conn.execute(text(
            "INSERT INTO card_boosters(id, owner_id, source_type, source_id, event_id, size, epic_rate, kind)"
            " VALUES (4, 1, 'souvenir', 1, 1, 1, 0.08, 'souvenirs')"
        ))
        conn.execute(text("INSERT INTO cards(id, booster_id, owner_id, face_id) VALUES (6, 4, 1, 8)"))

    _run(engine, "0043_souvenir_decks.py", "downgrade")
    cols = _faces(engine)
    assert cols["user_id"]["nullable"] is False and "kind" not in cols
    with engine.begin() as conn:
        assert conn.execute(text("SELECT id FROM card_faces")).scalars().all() == [7]
        assert conn.execute(text("SELECT id FROM cards")).scalars().all() == [5]
        assert conn.execute(text("SELECT id FROM card_boosters")).scalars().all() == [3]
    assert "souvenir_decks" not in inspect(engine).get_table_names()
    _run(engine, "0043_souvenir_decks.py", "downgrade")  # a re-run is a no-op
