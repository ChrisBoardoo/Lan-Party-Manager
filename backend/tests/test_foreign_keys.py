"""Foreign keys are enforced (database.py; 1.6.0 item 1.2, Q-3 of the
2026-10-20 review).

The schema has no ON DELETE action: each delete clears or detaches its
children itself, and the database refuses one that doesn't. The event test
walks the schema instead of a hand-kept list, so a new table pointing at
lan_events that delete_event forgets fails here rather than in prod.
"""
import datetime as dt
import decimal
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

import models
from conftest import auth_header, login, make_user

# Rows meaning cards were handed out at the event: delete_event refuses (409)
# while any exists, so the walk leaves them out and a test of their own covers them.
HANDED_OUT = {"card_boosters", "cards", "card_listings", "souvenir_withdrawal_requests"}
# Payments recorded for the event: refused the same way (test_treasury_integrity.py).
PAID = {"transfers", "settlement_payments"}
REFUSED = HANDED_OUT | PAID
# Kept with event_id set to NULL: the players' history outlives the event.
DETACHED = {"expenses", "media_items", "tournaments", "lol_matches", "game_sessions", "captured_matches", "warmup_sessions"}

_MODELS = {m.class_.__tablename__: m.class_ for m in models.Base.registry.mappers}


def _dummy(col):
    try:
        kind = col.type.python_type
    except NotImplementedError:  # JSON and the like
        return {}
    if kind is bool:
        return False
    if kind is int:
        return 1
    if kind is float:
        return 1.0
    if kind is decimal.Decimal:
        return decimal.Decimal("1")
    if kind is dt.datetime:
        return dt.datetime(2026, 11, 8, 12, 0)
    if kind is dt.date:
        return dt.date(2026, 11, 8)
    if kind in (dict, list):
        return kind()
    return "x"


def _row(db, table_name, parents, **overrides):
    """One row of `table_name` with every required column filled: foreign keys
    from `parents` (table name -> id), the rest with a value of the right type."""
    model = _MODELS[table_name]
    pk = list(model.__table__.primary_key.columns)
    values = {}
    for col in model.__table__.columns:
        if col.name in overrides or (len(pk) == 1 and col is pk[0] and not col.foreign_keys):
            continue
        fk = next(iter(col.foreign_keys), None)
        if fk is not None:
            target = fk.column.table.name
            if target in parents:
                values[col.name] = parents[target]
            else:
                assert col.nullable, f"{table_name}.{col.name} needs a {target} row"
            continue
        if col.nullable or col.default is not None or col.server_default is not None:
            continue
        values[col.name] = _dummy(col)
    values.update(overrides)
    obj = model(**values)
    db.add(obj)
    db.flush()
    return obj


def _points_at(table, targets):
    return any(fk.column.table.name in targets for fk in table.foreign_keys)


@pytest.fixture
def admin(client):
    make_user("boss", role="admin")
    return auth_header(login(client, "boss"))


def _base(db):
    parents = {"users": db.query(models.User.id).filter(models.User.username == "boss").scalar()}
    parents["trophies"] = _row(db, "trophies", parents).id
    parents["games"] = _row(db, "games", parents).id
    event = _row(db, "lan_events", parents)
    parents["lan_events"] = event.id
    return parents, event


def test_foreign_keys_are_on_and_refuse_an_orphan(client, admin, db):
    assert db.execute(text("PRAGMA foreign_keys")).scalar() == 1
    parents, _event = _base(db)
    with pytest.raises(IntegrityError):
        _row(db, "gear_items", {**parents, "lan_events": 999_999})
    db.rollback()


def test_deleting_an_event_clears_or_detaches_every_row_pointing_at_it(client, admin, db):
    parents, event = _base(db)
    tables = models.Base.metadata.sorted_tables
    # Level 1: a row in every table pointing at lan_events (dependency order,
    # so a card face gets this event's trophy edition, a vote its block…).
    level1 = {}
    for table in tables:
        if table.name in REFUSED or table.name == "lan_events" or not _points_at(table, {"lan_events"}):
            continue
        level1[table.name] = _row(db, table.name, parents)
        parents[table.name] = level1[table.name].id
    # Level 2: a row in every table pointing at those (mentions, reactions,
    # checklist fields, block votes, trophy winners and votes, LoL players…).
    # Each one is a parent for the tables after it (dependency order): a chat
    # poll's vote points at its message and at one of its choices.
    for table in tables:
        if table.name in REFUSED or table.name in level1 or table.name == "lan_events":
            continue
        if _points_at(table, set(level1)):
            row = _row(db, table.name, parents)
            if hasattr(row, "id"):  # a composite key (submitters…) is nobody's parent
                parents.setdefault(table.name, row.id)
    # The two links inside the chat room: a reply and the pin.
    _row(db, "chat_messages", parents, reply_to_id=level1["chat_messages"].id)
    event.pinned_message_id = level1["chat_messages"].id
    db.commit()
    assert len(level1) >= 20  # the walk found the tables, not an empty schema
    event_id = event.id

    r = client.delete(f"/api/events/{event_id}", headers=admin)
    assert r.status_code == 200, r.text

    db.expire_all()
    assert db.execute(text("PRAGMA foreign_key_check")).fetchall() == []
    assert db.get(models.LanEvent, event_id) is None
    for table in tables:
        for col in table.columns:
            if any(fk.column.table.name == "lan_events" for fk in col.foreign_keys):
                left = db.execute(select(func.count()).select_from(table).where(col == event_id)).scalar()
                assert left == 0, f"{table.name}.{col.name} still points at the deleted event"
    for name in DETACHED:
        model = _MODELS[name]
        assert db.query(model).filter(model.event_id.is_(None)).count() == 1, f"{name} wasn't kept"


@pytest.mark.parametrize("handed_out", ["booster", "card", "locked_deck"])
def test_an_event_whose_cards_were_handed_out_is_not_deleted(client, admin, db, handed_out):
    parents, event = _base(db)
    if handed_out == "booster":
        _row(db, "card_boosters", parents)
    elif handed_out == "card":
        parents["card_faces"] = _row(db, "card_faces", parents).id
        _row(db, "cards", parents)
    else:
        _row(db, "souvenir_decks", parents, status="locked")
    db.commit()

    r = client.delete(f"/api/events/{event.id}", headers=admin)
    assert r.status_code == 409, r.text
    db.expire_all()
    assert db.get(models.LanEvent, event.id) is not None


def test_an_event_with_a_draft_souvenir_deck_takes_it_along(client, admin, db):
    parents, event = _base(db)
    parents["souvenir_decks"] = _row(db, "souvenir_decks", parents).id  # draft by default
    _row(db, "card_faces", parents, kind="souvenir")
    db.commit()

    assert client.delete(f"/api/events/{event.id}", headers=admin).status_code == 200
    db.expire_all()
    assert db.query(models.CardFace).count() == 0
    assert db.query(models.SouvenirDeck).count() == 0


def test_deleting_a_pinned_message_with_replies(client, admin, db):
    client.put("/api/settings/craving_chat_enabled", json={"value": "true"}, headers=admin).raise_for_status()
    start = date.today() + timedelta(days=10)
    event_id = client.post(
        "/api/events/",
        json={"title": "LAN", "start_date": start.isoformat(), "end_date": (start + timedelta(days=2)).isoformat()},
        headers=admin,
    ).json()["id"]
    client.post(
        f"/api/events/{event_id}/rsvp",
        json={"arrival_date": start.isoformat(), "departure_date": (start + timedelta(days=2)).isoformat()},
        headers=admin,
    ).raise_for_status()
    first = client.post("/api/chat/messages", json={"content": "who brings snacks"}, headers=admin).json()
    reply = client.post(
        "/api/chat/messages", json={"content": "me", "reply_to_id": first["id"]}, headers=admin
    ).json()
    assert client.post(f"/api/chat/pin/{first['id']}", headers=admin).status_code == 200

    assert client.delete(f"/api/chat/messages/{first['id']}", headers=admin).status_code == 200

    messages = client.get("/api/chat/messages", headers=admin).json()["messages"]
    assert [(m["id"], m["reply_to"]) for m in messages] == [(reply["id"], None)]  # kept, without the quote
    assert client.get("/api/chat/pinned", headers=admin).json() is None


def test_rows_left_by_an_older_version_are_reported_at_startup(client, admin, caplog):
    import database
    import db_migrate
    from sqlalchemy.orm import Session

    with database.engine.connect() as conn:
        conn.exec_driver_sql("PRAGMA foreign_keys=OFF")  # as every version before 1.6.0
        session = Session(bind=conn)
        user_id = session.query(models.User.id).filter(models.User.username == "boss").scalar()
        _row(session, "gear_items", {"users": user_id, "lan_events": 999_999})
        session.commit()
        conn.exec_driver_sql("PRAGMA foreign_keys=ON")
        conn.commit()

    db_migrate.report_orphans()
    assert "gear_items -> lan_events: 1" in caplog.text


def test_tournament_games_never_block_a_delete(client, admin, db):
    """match_games points at matches and teams (0046): everything that deletes
    matches or teams in bulk deletes the games first — regenerating, deleting a
    team or redrawing them in a tournament set back to pending by hand, and
    deleting the tournament."""
    tid = client.post(
        "/api/tournaments/", json={"game_name": "CS2", "max_team_size": 1, "best_of": 3}, headers=admin,
    ).json()["id"]
    for i in range(1, 5):
        client.post(f"/api/tournaments/{tid}/teams", json={"team_name": f"T{i}", "seed": i}, headers=admin
                    ).raise_for_status()

    def play():
        client.post(f"/api/tournaments/{tid}/generate-brackets", headers=admin).raise_for_status()
        semi = min((m for m in client.get(f"/api/tournaments/{tid}", headers=admin).json()["matches"]
                    if m["team_a_id"] and m["team_b_id"]), key=lambda m: m["id"])  # not a bye
        client.put(f"/api/tournaments/{tid}/matches/{semi['id']}/result",
                   json={"games": [{"winner": "a"}, {"winner": "b"}, {"winner": "b"}]}, headers=admin
                   ).raise_for_status()
        assert db.query(models.MatchGame).count() == 3
        # The status set back by hand: the one way a pending tournament still has matches.
        client.put(f"/api/tournaments/{tid}", json={"status": "pending"}, headers=admin).raise_for_status()

    def no_orphan():
        db.expire_all()
        assert db.execute(text("PRAGMA foreign_key_check")).fetchall() == []

    play()
    assert client.post(f"/api/tournaments/{tid}/generate-brackets", headers=admin).status_code == 200
    no_orphan()
    assert db.query(models.MatchGame).count() == 0

    client.put(f"/api/tournaments/{tid}", json={"status": "pending"}, headers=admin).raise_for_status()
    play()
    team_id = client.get(f"/api/tournaments/{tid}", headers=admin).json()["teams"][0]["id"]
    assert client.delete(f"/api/tournaments/{tid}/teams/{team_id}", headers=admin).status_code == 200
    no_orphan()

    play()
    teams = {"teams": [{"team_name": f"N{i}"} for i in range(1, 5)]}
    assert client.put(f"/api/tournaments/{tid}/teams", json=teams, headers=admin).status_code == 200
    no_orphan()

    play()
    assert client.delete(f"/api/tournaments/{tid}", headers=admin).status_code == 200
    no_orphan()
    for model in (models.MatchGame, models.Match, models.Team, models.Tournament):
        assert db.query(model).count() == 0, model.__tablename__


def test_a_trophy_on_a_souvenir_card_is_not_deleted(client, admin, db):
    parents, _event = _base(db)
    edition = _row(db, "event_trophies", parents)
    parents["event_trophies"] = edition.id
    _row(db, "card_faces", parents, kind="souvenir")
    db.commit()

    r = client.delete(f"/api/trophies/editions/{edition.id}", headers=admin)
    assert r.status_code == 409 and "Souvenir" in r.json()["detail"]
    r = client.delete(f"/api/trophies/{parents['trophies']}", headers=admin)
    assert r.status_code == 409
    db.expire_all()
    assert db.get(models.EventTrophy, edition.id) is not None
