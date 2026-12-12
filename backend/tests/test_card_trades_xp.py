"""XP for card trades (since 1.6.0, decided by CrossWax on 2026-11-25,
md/2.features/retention_quotidienne.md §14.2).

The rules pinned here:
- an accepted trade that brings a card type new to at least one of the two
  members (one its receiver held no seen copy of) pays both xp.TRADE_XP, and
  counts for the level;
- a round trip brings nobody anything: no XP, and since 1.6.0 it no longer
  counts for the monthly contract's `trade` objective either;
- five paying trades per calendar month, per member;
- the trades accepted before the rule (pays_xp NULL): no XP, no catch-up, but
  they still count for the contract, as they did;
- nothing while trading is off.
"""
from datetime import datetime, timedelta

import card_trades
import database
import models
import xp
from test_card_trades import _answer, _propose, _set, crew, swap  # noqa: F401


def _trade_xp(crew, who):
    s = database.SessionLocal()
    try:
        lines = {line.code: (line.count, line.xp) for line in xp.user_xp(s, crew["ids"][who]).breakdown}
        return lines.get("trade")
    finally:
        s.close()


def _trade_row(crew, a, b, *, pays_xp, decided_at=None):
    s = database.SessionLocal()
    try:
        at = decided_at or datetime.utcnow()
        s.add(models.CardTrade(proposer_id=crew["ids"][a], recipient_id=crew["ids"][b], status="accepted",
                               pays_xp=pays_xp, decided_at=at, expires_at=at + timedelta(days=7)))
        s.commit()
    finally:
        s.close()


def _xp_on(client, crew):
    _set(client, crew["tok"]["founder"], "xp_enabled", "true")


def test_a_trade_that_brings_a_new_card_pays_both_sides(client, crew, swap):
    _xp_on(client, crew)
    # alice has no carol, bob has no dan: new for both (new for one would do).
    trade = _propose(client, crew, "alice", "bob", swap["alice_dan"][:1], swap["bob_carol"][:1]).json()
    assert _answer(client, crew, "bob", trade["id"]).status_code == 200
    s = database.SessionLocal()
    try:
        assert s.get(models.CardTrade, trade["id"]).pays_xp is True
    finally:
        s.close()
    assert xp.TRADE_XP == 50
    assert _trade_xp(crew, "alice") == (1, 50) and _trade_xp(crew, "bob") == (1, 50)


def test_a_card_new_to_one_side_is_enough(client, crew, swap):
    _xp_on(client, crew)
    crew["deal"]("alice", "carol")  # alice already holds a carol: only bob gets something new
    trade = _propose(client, crew, "alice", "bob", swap["alice_dan"][:1], swap["bob_carol"][:1]).json()
    _answer(client, crew, "bob", trade["id"])
    assert _trade_xp(crew, "alice") == (1, 50) and _trade_xp(crew, "bob") == (1, 50)


def test_a_round_trip_pays_nothing_and_no_longer_counts_for_the_contract(client, crew, swap):
    """Each already holds what they receive: nothing new for anyone. It's the
    loop that kept trades without XP until 1.6.0 (two clicks, both ways)."""
    _xp_on(client, crew)
    crew["deal"]("alice", "carol")
    crew["deal"]("bob", "dan")
    trade = _propose(client, crew, "alice", "bob", swap["alice_dan"][:1], swap["bob_carol"][:1]).json()
    assert _answer(client, crew, "bob", trade["id"]).status_code == 200  # the trade itself goes through
    s = database.SessionLocal()
    try:
        assert s.get(models.CardTrade, trade["id"]).pays_xp is False
        counted = card_trades.accepted_by_member(s, datetime.utcnow() - timedelta(days=1),
                                                 datetime.utcnow() + timedelta(days=1))
    finally:
        s.close()
    assert _trade_xp(crew, "alice") is None and _trade_xp(crew, "bob") is None
    assert counted == {}


def test_five_paying_trades_a_month(client, crew):
    _xp_on(client, crew)
    this_month = datetime.utcnow()
    for _ in range(6):
        _trade_row(crew, "alice", "bob", pays_xp=True, decided_at=this_month)
    # A month earlier: a month of its own.
    _trade_row(crew, "alice", "carol", pays_xp=True, decided_at=this_month - timedelta(days=40))
    assert _trade_xp(crew, "bob") == (5, 250)
    assert _trade_xp(crew, "alice") == (6, 300)
    assert _trade_xp(crew, "carol") == (1, 50)
    assert xp.TRADE_XP_PER_MONTH == 5 * xp.TRADE_XP


def test_trades_before_the_rule_pay_nothing_but_still_count_for_the_contract(client, crew):
    _xp_on(client, crew)
    _trade_row(crew, "alice", "bob", pays_xp=None)
    assert _trade_xp(crew, "alice") is None
    s = database.SessionLocal()
    try:
        counted = card_trades.accepted_by_member(s, datetime.utcnow() - timedelta(days=1),
                                                 datetime.utcnow() + timedelta(days=1))
    finally:
        s.close()
    assert counted == {crew["ids"]["alice"]: 1, crew["ids"]["bob"]: 1}


def test_no_trade_xp_while_trading_is_off(client, crew):
    _xp_on(client, crew)
    _trade_row(crew, "alice", "bob", pays_xp=True)
    assert _trade_xp(crew, "alice") == (1, 50)
    _set(client, crew["tok"]["founder"], "cards_trading_enabled", "false")
    assert _trade_xp(crew, "alice") is None
