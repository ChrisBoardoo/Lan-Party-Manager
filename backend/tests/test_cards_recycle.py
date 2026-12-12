"""Recycling duplicates into spendable XP — POST /api/cards/recycle
(cards.recycle, since 1.6.0, decided by CrossWax on 2026-11-25,
md/2.features/retention_quotidienne.md §14.3).

The rules pinned here:
- behind `cards_recycling_enabled`, off by default (members get 404);
- commons only, and one copy of each type always stays; never the signature
  card, never an Epic;
- RECYCLE_XP of *spendable* XP per card, the first RECYCLE_PAID_PER_MONTH of
  each calendar month; then recycling still works, for nothing. The level
  never moves;
- the card leaves the collection, the trades and the market; a copy in a
  pending offer goes last;
- a double click never takes the last copy.
"""
import threading
from datetime import datetime, timedelta

import card_trades
import cards
import database
import models
import xp
from cards_rules import RECYCLE_PAID_PER_MONTH, RECYCLE_XP
from conftest import run_concurrently
from test_card_trades import _h, _propose, _set, _trades, crew  # noqa: F401


def _on(client, crew):
    for key in ("cards_recycling_enabled", "xp_enabled"):
        _set(client, crew["tok"]["founder"], key, "true")


def _recycle(client, crew, who, face_of=None, count=1):
    body = {"count": count, "face_id": crew["faces"][face_of] if face_of else None}
    return client.post("/api/cards/recycle", json=body, headers=_h(crew, who))


def _held(crew, who, face_of, rarity="common"):
    s = database.SessionLocal()
    try:
        return s.query(models.Card).filter(
            models.Card.owner_id == crew["ids"][who], models.Card.face_id == crew["faces"][face_of],
            models.Card.rarity == rarity, models.Card.recycled_at.is_(None),
        ).count()
    finally:
        s.close()


def _types(client, crew, who):
    body = client.get(f"/api/cards/collection/{crew['ids'][who]}", headers=_h(crew, who)).json()
    return {(t["face_id"], t["rarity"]): t["count"] for t in body["types"]}


def _level_xp(crew, who):
    s = database.SessionLocal()
    try:
        return xp.user_xp(s, crew["ids"][who]).total
    finally:
        s.close()


def test_off_by_default(client, crew):
    crew["deal"]("alice", "dan", 2)
    assert _recycle(client, crew, "alice", "dan").status_code == 404
    me = client.get("/api/cards/me", headers=_h(crew, "alice")).json()
    assert me["recycle"] is None


def test_one_duplicate_for_spendable_xp_never_the_level(client, crew):
    _on(client, crew)
    crew["deal"]("alice", "dan", 3)
    before = client.get("/api/cards/me", headers=_h(crew, "alice")).json()
    assert before["recycle"] == {"xp_per_card": RECYCLE_XP, "per_month": RECYCLE_PAID_PER_MONTH,
                                 "paid_left": RECYCLE_PAID_PER_MONTH}
    level_before = _level_xp(crew, "alice")

    resp = _recycle(client, crew, "alice", "dan")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["recycled"], body["xp"]) == (1, RECYCLE_XP) and RECYCLE_XP == 25
    assert body["me"]["xp_balance"] == before["xp_balance"] + RECYCLE_XP
    assert body["me"]["recycle"]["paid_left"] == RECYCLE_PAID_PER_MONTH - 1
    assert _level_xp(crew, "alice") == level_before  # spendable only
    assert _types(client, crew, "alice")[(crew["faces"]["dan"], "common")] == 2


def test_the_last_copy_the_signature_and_epics_stay(client, crew):
    _on(client, crew)
    crew["deal"]("alice", "carol")  # a single copy
    crew["deal"]("alice", "dan", 2, rarity="epic")  # a duplicate Epic
    crew["deal"]("alice", "alice", kind="signature")
    crew["deal"]("alice", "alice")  # a pulled copy of her own face, next to the signature
    assert _recycle(client, crew, "alice", "carol").status_code == 409
    assert _recycle(client, crew, "alice", "dan").status_code == 409  # commons only
    assert _recycle(client, crew, "alice", "alice").status_code == 200
    assert _recycle(client, crew, "alice", "alice").status_code == 409
    s = database.SessionLocal()
    try:
        signature = s.query(models.Card).filter(models.Card.owner_id == crew["ids"]["alice"],
                                                models.Card.kind == "signature").one()
        assert signature.recycled_at is None
    finally:
        s.close()
    assert _held(crew, "alice", "dan", "epic") == 2


def test_recycle_everything_keeps_one_of_each_type(client, crew):
    _on(client, crew)
    crew["deal"]("alice", "dan", 3)
    crew["deal"]("alice", "carol", 2)
    crew["deal"]("alice", "bob", 2, rarity="epic")
    body = _recycle(client, crew, "alice").json()
    assert (body["recycled"], body["xp"]) == (3, 3 * RECYCLE_XP)
    assert (_held(crew, "alice", "dan"), _held(crew, "alice", "carol"), _held(crew, "alice", "bob", "epic")) == (1, 1, 2)
    assert _recycle(client, crew, "alice").status_code == 409  # nothing left to recycle


def test_ten_paid_a_month_then_free_tidying(client, crew):
    _on(client, crew)
    crew["deal"]("alice", "dan", RECYCLE_PAID_PER_MONTH + 3)
    body = _recycle(client, crew, "alice").json()
    assert (body["recycled"], body["xp"]) == (RECYCLE_PAID_PER_MONTH + 2, RECYCLE_PAID_PER_MONTH * RECYCLE_XP)
    assert body["me"]["recycle"]["paid_left"] == 0


def test_each_calendar_month_pays_its_own(client, crew):
    _on(client, crew)
    ids = crew["deal"]("alice", "dan", 15)
    s = database.SessionLocal()
    try:
        last_month = datetime.utcnow() - timedelta(days=40)
        for card_id in ids[:12]:  # 12 recycled last month: 10 paid
            s.get(models.Card, card_id).recycled_at = last_month
        s.get(models.Card, ids[12]).recycled_at = datetime.utcnow()  # 1 this month
        s.commit()
        assert cards.recycled_xp(s, crew["ids"]["alice"]) == (RECYCLE_PAID_PER_MONTH + 1) * RECYCLE_XP
    finally:
        s.close()
    me = client.get("/api/cards/me", headers=_h(crew, "alice")).json()
    assert me["recycle"]["paid_left"] == RECYCLE_PAID_PER_MONTH - 1


def test_a_copy_in_a_pending_offer_goes_last(client, crew):
    """alice offers one of her two dans: recycling takes the other one, and the
    offer, which would now take her last dan, closes on its next read."""
    _on(client, crew)
    _set(client, crew["tok"]["founder"], "cards_trading_enabled", "true")
    dans = crew["deal"]("alice", "dan", 2)
    carols = crew["deal"]("bob", "carol", 2)
    offer = _propose(client, crew, "alice", "bob", [dans[1]], [carols[0]]).json()
    assert _recycle(client, crew, "alice", "dan").status_code == 200
    s = database.SessionLocal()
    try:
        assert s.get(models.Card, dans[1]).recycled_at is None  # the offered copy stayed
        assert s.get(models.Card, dans[0]).recycled_at is not None
    finally:
        s.close()
    closed = next(t for t in _trades(client, crew, "alice")["history"] if t["id"] == offer["id"])
    assert (closed["status"], closed["closed_reason"]) == ("cancelled", "unavailable")


def test_a_recycled_card_leaves_the_market(client, crew):
    _on(client, crew)
    crew["deal"]("alice", "dan", 2)
    resp = client.post("/api/cards/listings", json={"face_id": crew["faces"]["dan"], "rarity": "common"},
                       headers=_h(crew, "alice"))
    assert resp.status_code == 200, resp.text
    assert _recycle(client, crew, "alice", "dan").status_code == 200
    assert client.get("/api/cards/listings", headers=_h(crew, "bob")).json() == []
    s = database.SessionLocal()
    try:
        assert s.query(models.CardListing).one().closed_at is not None
    finally:
        s.close()


def test_a_double_click_never_takes_the_last_copy(client, crew, monkeypatch):
    """Two recycles of the one spare dan at the same instant: one goes through,
    the other is 409. Each waits, right after reading the holding, for the other
    to have read too: with the write lock the second can't start reading, the
    gate times out, and it then finds no duplicate left."""
    _on(client, crew)
    crew["deal"]("alice", "dan", 2)
    real_of = card_trades.Holdings.of
    gate = threading.Barrier(2, timeout=2)

    def of_then_wait(self, user_id):
        holding = real_of(self, user_id)
        try:
            gate.wait()
        except threading.BrokenBarrierError:
            pass
        return holding

    monkeypatch.setattr(card_trades.Holdings, "of", of_then_wait)
    results = run_concurrently(
        lambda: _recycle(client, crew, "alice", "dan").status_code,
        lambda: _recycle(client, crew, "alice", "dan").status_code,
    )
    assert sorted(results) == [200, 409]
    assert _held(crew, "alice", "dan") == 1
