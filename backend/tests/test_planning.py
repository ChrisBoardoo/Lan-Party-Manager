"""Tests for the Planning calendar — /api/planning (1.6.0 model).

A block is a concrete slot, proposed to the crew or locked. Covers: feature
gating and the two toggles, the slot rules (half hour, a day of the planning
from 10:00 to 04:00 the next morning, inside the event's days), create /
change / lock / unlock / delete with Friends vs Professional LAN rights, the
"I'm in" / "can't make it" answers (honest slots on the slot's planning day,
stale answers after a move, the old hour votes ignored), and double clicks.
"""
from datetime import date, datetime

import pytest

import database
import models
import quests
import router_planning
from conftest import auth_header, count_queries, login, make_user, register, run_concurrently
from limiter import limiter
from router_planning import PLANNING_DAY_END_HOUR, PLANNING_DAY_START_HOUR, planning_day

EVENT_START = "2099-08-15"
EVENT_END = "2099-08-17"
SLOT = ("2099-08-16T20:00:00", "2099-08-16T22:00:00")


@pytest.fixture
def admin(client):
    register(client, "founder", "founder@example.com")
    return login(client, "founder")


def _set(client, token, key, value):
    resp = client.put(f"/api/settings/{key}", json={"value": value}, headers=auth_header(token))
    resp.raise_for_status()


def _member(client, username="member"):
    make_user(username, role="user")
    return login(client, username)


def _create_event(client, admin_token, **extra):
    payload = {"title": "Summer LAN", "start_date": EVENT_START, "end_date": EVENT_END}
    payload.update(extra)
    resp = client.post("/api/events/", json=payload, headers=auth_header(admin_token))
    resp.raise_for_status()
    return resp.json()["id"]


def _rsvp(client, token, event_id, arrival=EVENT_START, departure=EVENT_END):
    resp = client.post(
        f"/api/events/{event_id}/rsvp",
        json={"arrival_date": arrival, "departure_date": departure},
        headers=auth_header(token),
    )
    resp.raise_for_status()


def _create(client, token, event_id, game="Valorant", slot=SLOT, lock=False, **extra):
    body = {"game": game, "start": slot[0], "end": slot[1], "lock": lock, **extra}
    return client.post(f"/api/planning/events/{event_id}/blocks", json=body, headers=auth_header(token))


def _ok(resp, status=200):
    assert resp.status_code == status, resp.text
    return resp.json()


def _patch(client, token, block_id, **body):
    return client.patch(f"/api/planning/blocks/{block_id}", json=body, headers=auth_header(token))


def _lock(client, token, block_id, **body):
    kwargs = {"json": body} if body else {}
    return client.post(f"/api/planning/blocks/{block_id}/lock", headers=auth_header(token), **kwargs)


def _unlock(client, token, block_id):
    return client.post(f"/api/planning/blocks/{block_id}/unlock", headers=auth_header(token))


def _answer(client, token, block_id, available):
    return client.put(
        f"/api/planning/blocks/{block_id}/response", json={"available": available}, headers=auth_header(token)
    )


def _board(client, token, event_id):
    return _ok(client.get(f"/api/planning/events/{event_id}", headers=auth_header(token)))


def _block(client, token, event_id, block_id):
    return next(b for b in _board(client, token, event_id)["blocks"] if b["id"] == block_id)


def _rows(**filters):
    s = database.SessionLocal()
    try:
        return s.query(models.BlockVote).filter_by(**filters).order_by(models.BlockVote.id).all()
    finally:
        s.close()


def _add(*rows):
    s = database.SessionLocal()
    try:
        s.add_all(rows)
        s.commit()
    finally:
        s.close()


def _activities(action):
    s = database.SessionLocal()
    try:
        return s.query(models.ActivityLog).filter_by(action=action).count()
    finally:
        s.close()


def _uid(username):
    s = database.SessionLocal()
    try:
        return s.query(models.User.id).filter_by(username=username).scalar()
    finally:
        s.close()


def _contract_count(user_id):
    """What the monthly contract's "Vote dans le planning" sees."""
    s = database.SessionLocal()
    try:
        return quests._planning_vote(s, (datetime(2000, 1, 1), datetime(2200, 1, 1)), {}).get(user_id, 0)
    finally:
        s.close()


@pytest.fixture
def board(client, admin):
    """Planning on, one event, the admin and two members all "in"."""
    _set(client, admin, "planning_enabled", "true")
    event_id = _create_event(client, admin)
    tok = {"founder": admin, "alice": _member(client, "alice"), "bob": _member(client, "bob")}
    for t in tok.values():
        _rsvp(client, t, event_id)
    return {"event_id": event_id, "tok": tok}


def _pro(client, admin):
    """Professional LAN: proposals and votes both off."""
    _set(client, admin, "planning_default_can_propose", "false")
    _set(client, admin, "planning_default_can_vote", "false")


# ── Feature flag gating ─────────────────────────────────────────────────────────

def test_public_config_planning_defaults(client, admin):
    cfg = client.get("/api/settings/public-config", headers=auth_header(admin)).json()
    assert cfg["planning_enabled"] is False           # opt-in, default OFF
    assert cfg["planning_default_can_propose"] is True   # both toggles default ON
    assert cfg["planning_default_can_vote"] is True


def test_planning_gated_for_members_when_off(client, admin):
    event_id = _create_event(client, admin)
    member = _member(client)
    # Off by default: member gets 404, admin passes through to configure it.
    assert client.get(f"/api/planning/events/{event_id}", headers=auth_header(member)).status_code == 404
    assert client.get(f"/api/planning/events/{event_id}", headers=auth_header(admin)).status_code == 200
    # Once enabled, the member can read it too.
    _set(client, admin, "planning_enabled", "true")
    assert client.get(f"/api/planning/events/{event_id}", headers=auth_header(member)).status_code == 200


def test_the_board_carries_the_planning_day(client, board):
    body = _board(client, board["tok"]["alice"], board["event_id"])
    assert (body["planning_day_start_hour"], body["planning_day_end_hour"]) == (10, 4)
    assert (PLANNING_DAY_START_HOUR, PLANNING_DAY_END_HOUR) == (10, 4)
    assert body["is_attending"] is True and body["blocks"] == []


# ── The planning day ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("at, day", [
    (datetime(2099, 8, 16, 10, 0), date(2099, 8, 16)),
    (datetime(2099, 8, 16, 23, 30), date(2099, 8, 16)),
    (datetime(2099, 8, 17, 0, 0), date(2099, 8, 16)),    # past midnight: still the 16th's night
    (datetime(2099, 8, 17, 3, 30), date(2099, 8, 16)),
    (datetime(2099, 8, 17, 4, 0), None),                 # 04:00 to 10:00: no day runs
    (datetime(2099, 8, 17, 9, 30), None),
])
def test_planning_day(at, day):
    assert planning_day(at) == day


@pytest.mark.parametrize("start, end", [
    ("2099-08-15T20:30:00", "2099-08-15T21:00:00"),   # on the half hour, 30 min exactly
    ("2099-08-15T23:00:00", "2099-08-16T02:00:00"),   # a LAN night: one block across midnight
    ("2099-08-16T00:30:00", "2099-08-16T01:30:00"),   # after midnight, the 15th's night
    ("2099-08-15T10:00:00", "2099-08-16T04:00:00"),   # a whole day of the planning
    ("2099-08-18T02:00:00", "2099-08-18T04:00:00"),   # the last night ends at end_date + 1 04:00
])
def test_slots_accepted(client, board, start, end):
    body = _ok(_create(client, board["tok"]["alice"], board["event_id"], slot=(start, end)), 201)
    assert (body["proposed_start"], body["proposed_end"]) == (start, end)


@pytest.mark.parametrize("start, end", [
    ("2099-08-15T20:15:00", "2099-08-15T21:00:00"),   # not on the half hour
    ("2099-08-15T20:00:30", "2099-08-15T21:00:00"),   # seconds
    ("2099-08-15T20:00:00", "2099-08-15T20:00:00"),   # no length
    ("2099-08-15T21:00:00", "2099-08-15T20:00:00"),   # backwards
    ("2099-08-16T03:00:00", "2099-08-16T11:00:00"),   # across 04:00: two days of the planning
    ("2099-08-16T05:00:00", "2099-08-16T06:00:00"),   # starts when no day runs
    ("2099-08-15T02:00:00", "2099-08-15T03:00:00"),   # the 14th's night: before start_date
    ("2099-08-14T22:00:00", "2099-08-14T23:00:00"),   # before start_date
    ("2099-08-18T03:30:00", "2099-08-18T04:30:00"),   # past end_date + 1 04:00
    ("2099-08-18T10:00:00", "2099-08-18T11:00:00"),   # after end_date
    ("2099-08-16T20:00:00Z", "2099-08-16T21:00:00Z"),  # an instant, not a local time
])
def test_slots_refused(client, board, start, end):
    resp = _create(client, board["tok"]["alice"], board["event_id"], slot=(start, end))
    assert resp.status_code == 400, resp.text
    assert isinstance(resp.json()["detail"], str)  # a sentence the page shows as is


def test_the_old_body_without_a_time_is_refused(client, board):
    resp = client.post(
        f"/api/planning/events/{board['event_id']}/blocks", json={"game": "CS2"},
        headers=auth_header(board["tok"]["alice"]),
    )
    assert resp.status_code == 422
    assert _create(client, board["tok"]["alice"], board["event_id"], game="   ").status_code == 422


# ── Create ──────────────────────────────────────────────────────────────────────

def test_create_proposed_or_locked(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    proposed = _ok(_create(client, alice, eid, game=" CS2 ", color="peacock"), 201)
    assert proposed["game"] == "CS2" and proposed["status"] == "proposed"
    assert (proposed["proposed_start"], proposed["proposed_end"]) == SLOT
    assert proposed["locked_start"] is None and proposed["color"] == "peacock"
    assert proposed["created_by_username"] == "alice"
    assert (proposed["yes_count"], proposed["no_count"], proposed["my_response"], proposed["yes_users"]) == (
        0, 0, None, [])
    assert proposed["can_edit"] is True and proposed["can_lock"] is True
    assert "tallies" not in proposed and "my_slots" not in proposed

    locked = _ok(_create(client, alice, eid, game="Valorant", lock=True), 201)
    assert locked["status"] == "locked"
    assert (locked["locked_start"], locked["locked_end"]) == SLOT
    assert (locked["proposed_start"], locked["proposed_end"]) == SLOT  # unlocking puts it back here
    assert _activities("block_proposed") == 1 and _activities("block_locked") == 1

    # Another member sees them, without the rights.
    seen = _block(client, board["tok"]["bob"], eid, proposed["id"])
    assert seen["can_edit"] is False and seen["can_lock"] is False


def test_propose_respects_toggle_and_override(client, admin):
    _set(client, admin, "planning_enabled", "true")
    event_id = _create_event(client, admin)
    member = _member(client)
    _rsvp(client, member, event_id)

    # Default can_propose ON → member may propose.
    assert _create(client, member, event_id, "CS2").status_code == 201

    # Turn the global default OFF → member blocked, admin still allowed.
    _set(client, admin, "planning_default_can_propose", "false")
    assert _create(client, member, event_id, "Dota").status_code == 403
    assert _create(client, member, event_id, "Dota", lock=True).status_code == 403
    assert _create(client, admin, event_id, "Dota").status_code == 201

    # Per-event override turns it back ON for this event only.
    client.put(
        f"/api/events/{event_id}",
        json={"planning_can_propose": True},
        headers=auth_header(admin),
    ).raise_for_status()
    assert _create(client, member, event_id, "Rocket League").status_code == 201


def test_a_member_who_isnt_coming_adds_nothing(client, board, admin):
    """The calendar feeds the kiosk and "coming up": it belongs to those who
    are "in", like the answers. An admin sets it up before anyone has replied."""
    eid = board["event_id"]
    outsider = _member(client, "outsider")
    refused = _create(client, outsider, eid, "CS2")
    assert refused.status_code == 403 and "RSVP" in refused.json()["detail"]
    assert _create(client, outsider, eid, "CS2", lock=True).status_code == 403
    assert _board(client, outsider, eid)["blocks"] == []
    _rsvp(client, outsider, eid)
    assert _create(client, outsider, eid, "CS2").status_code == 201
    # Leaving the event closes it again; what they proposed stays theirs to manage.
    client.delete(f"/api/events/{eid}/rsvp", headers=auth_header(outsider)).raise_for_status()
    assert _create(client, outsider, eid, "Dota").status_code == 403

    other = _create_event(client, admin, title="Winter LAN")
    assert _create(client, admin, other, "CS2").status_code == 201  # the admin, without an RSVP


def test_slots_are_capped_per_member_and_per_event(client, board, admin, monkeypatch):
    eid, tok = board["event_id"], board["tok"]
    monkeypatch.setattr(router_planning, "MAX_BLOCKS_PER_MEMBER", 2)
    monkeypatch.setattr(router_planning, "MAX_BLOCKS_PER_EVENT", 4)
    assert _create(client, tok["alice"], eid, "A").status_code == 201
    assert _create(client, tok["alice"], eid, "B").status_code == 201
    full = _create(client, tok["alice"], eid, "C")
    assert full.status_code == 409 and "2 slots" in full.json()["detail"]
    # The others still have theirs, and an admin is not held to the member's cap…
    assert _create(client, tok["bob"], eid, "C").status_code == 201
    assert _create(client, admin, eid, "D").status_code == 201
    # …but the event's cap holds for everyone.
    assert _create(client, admin, eid, "E").status_code == 409
    assert len(_board(client, admin, eid)["blocks"]) == 4


def test_creating_slots_is_rate_limited_per_account(client, board):
    eid, tok = board["event_id"], board["tok"]
    limit = int(router_planning.CREATE_RATE.split("/")[0])
    limiter.reset()
    limiter.enabled = True
    try:
        for i in range(limit):
            assert _create(client, tok["alice"], eid, f"Game {i}").status_code == 201
        assert _create(client, tok["alice"], eid, "One too many").status_code == 429
        assert _create(client, tok["bob"], eid, "Another member").status_code == 201
    finally:
        limiter.enabled = False
        limiter.reset()


def test_direct_lock_friends_vs_pro(client, board, admin):
    eid, alice = board["event_id"], board["tok"]["alice"]
    # Friends LAN: the author locks straight away.
    assert _create(client, alice, eid, "CS2", lock=True).status_code == 201
    # Professional LAN: admins only, for a proposal as for a lock.
    _pro(client, admin)
    assert _create(client, alice, eid, "Dota", lock=True).status_code == 403
    assert _create(client, alice, eid, "Dota").status_code == 403
    assert _create(client, admin, eid, "Dota", lock=True).status_code == 201


def test_same_game_same_slot_is_a_conflict(client, board):
    eid = board["event_id"]
    assert _create(client, board["tok"]["alice"], eid, "CS2").status_code == 201
    assert _create(client, board["tok"]["bob"], eid, "cs2", lock=True).status_code == 409
    # Another game, or the same game on another slot, is fine.
    assert _create(client, board["tok"]["bob"], eid, "Dota").status_code == 201
    assert _create(client, board["tok"]["bob"], eid, "CS2", slot=("2099-08-16T22:00:00", "2099-08-16T23:00:00")
                   ).status_code == 201


# ── Change / delete ────────────────────────────────────────────────────────────

def test_patch_moves_resizes_renames_and_recolors(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    bid = _ok(_create(client, alice, eid, "CS2", color="peacock"), 201)["id"]

    moved = _ok(_patch(client, alice, bid, start="2099-08-16T23:00:00", end="2099-08-17T01:30:00"))
    assert (moved["proposed_start"], moved["proposed_end"]) == ("2099-08-16T23:00:00", "2099-08-17T01:30:00")
    # A field left out keeps its value: the end alone resizes.
    resized = _ok(_patch(client, alice, bid, end="2099-08-17T02:00:00"))
    assert (resized["proposed_start"], resized["proposed_end"]) == ("2099-08-16T23:00:00", "2099-08-17T02:00:00")
    renamed = _ok(_patch(client, alice, bid, game="Counter-Strike 2"))
    assert renamed["game"] == "Counter-Strike 2" and renamed["color"] == "peacock"
    assert _ok(_patch(client, alice, bid, color="tomato"))["color"] == "tomato"
    assert _ok(_patch(client, alice, bid, color=None))["color"] is None  # derived from the game again

    # The same rules as a creation.
    assert _patch(client, alice, bid, end="2099-08-17T04:30:00").status_code == 400
    assert _patch(client, alice, bid, start="2099-08-17T02:00:00").status_code == 400  # end not after start
    assert _patch(client, alice, bid, game="  ").status_code == 422


def test_patch_rights_friends_and_pro(client, board, admin):
    eid = board["event_id"]
    bid = _ok(_create(client, board["tok"]["alice"], eid, "CS2"), 201)["id"]
    later = {"start": "2099-08-16T21:00:00", "end": "2099-08-16T23:00:00"}
    assert _patch(client, board["tok"]["bob"], bid, **later).status_code == 403
    assert _patch(client, board["tok"]["alice"], bid, **later).status_code == 200
    assert _patch(client, admin, bid, game="Dota").status_code == 200
    assert client.delete(f"/api/planning/blocks/{bid}", headers=auth_header(board["tok"]["bob"])).status_code == 403

    _pro(client, admin)
    assert _patch(client, board["tok"]["alice"], bid, game="CS2").status_code == 403
    assert _block(client, board["tok"]["alice"], eid, bid)["can_edit"] is False
    assert client.delete(f"/api/planning/blocks/{bid}", headers=auth_header(board["tok"]["alice"])).status_code == 403
    assert _patch(client, admin, bid, game="CS2").status_code == 200
    assert client.delete(f"/api/planning/blocks/{bid}", headers=auth_header(admin)).status_code == 200
    assert _board(client, admin, eid)["blocks"] == []


def test_patch_a_locked_block_moves_the_locked_slot(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    bid = _ok(_create(client, alice, eid, "CS2", lock=True), 201)["id"]
    body = _ok(_patch(client, alice, bid, start="2099-08-17T00:30:00", end="2099-08-17T02:30:00"))
    assert body["status"] == "locked"
    assert (body["locked_start"], body["locked_end"]) == ("2099-08-17T00:30:00", "2099-08-17T02:30:00")
    assert (body["proposed_start"], body["proposed_end"]) == ("2099-08-17T00:30:00", "2099-08-17T02:30:00")


def _unplaced(event_id, username="alice", game="Among Us"):
    """A proposal from before 1.6.0: a game name, no time."""
    block = models.ScheduleBlock(event_id=event_id, game=game, status="proposed", created_by=_uid(username))
    _add(block)
    s = database.SessionLocal()
    try:
        return s.query(models.ScheduleBlock.id).filter_by(game=game).scalar()
    finally:
        s.close()


def test_placing_an_old_proposal(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    bid = _unplaced(eid)
    assert _patch(client, alice, bid, start=SLOT[0]).status_code == 400  # both needed to place it
    placed = _ok(_patch(client, alice, bid, start=SLOT[0], end=SLOT[1]))
    assert (placed["proposed_start"], placed["proposed_end"]) == SLOT and placed["status"] == "proposed"


# ── Lock / unlock ───────────────────────────────────────────────────────────────

def test_lock_on_the_proposed_slot_by_default(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    bid = _ok(_create(client, alice, eid, "CS2", color="peacock"), 201)["id"]
    _ok(_answer(client, board["tok"]["bob"], bid, True))
    locked = _ok(_lock(client, alice, bid))  # no body at all
    assert locked["status"] == "locked" and (locked["locked_start"], locked["locked_end"]) == SLOT
    assert locked["color"] == "peacock"  # kept when the lock doesn't say
    assert locked["yes_count"] == 1 and locked["yes_users"] == ["bob"]  # still the slot they answered
    assert _activities("block_locked") == 1
    assert _lock(client, alice, bid).status_code == 409  # already locked
    # A locked slot takes no more answers.
    assert _answer(client, board["tok"]["founder"], bid, True).status_code == 409


def test_lock_on_an_explicit_slot(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    bid = _ok(_create(client, alice, eid, "CS2", color="peacock"), 201)["id"]
    _ok(_answer(client, board["tok"]["bob"], bid, True))
    locked = _ok(_lock(client, alice, bid, start="2099-08-16T23:30:00", end="2099-08-17T01:00:00", color=None))
    assert (locked["locked_start"], locked["locked_end"]) == ("2099-08-16T23:30:00", "2099-08-17T01:00:00")
    assert (locked["proposed_start"], locked["proposed_end"]) == ("2099-08-16T23:30:00", "2099-08-17T01:00:00")
    assert locked["color"] is None
    assert locked["yes_count"] == 0  # bob answered another slot: stale
    assert len(_rows(block_id=bid)) == 1  # but his answer is still there

    other = _ok(_create(client, alice, eid, "Dota"), 201)["id"]
    assert _lock(client, alice, other, start="2099-08-16T05:00:00", end="2099-08-16T06:00:00").status_code == 400
    # A missing end is taken from the proposed slot.
    body = _ok(_lock(client, alice, other, start="2099-08-16T21:00:00"))
    assert (body["locked_start"], body["locked_end"]) == ("2099-08-16T21:00:00", SLOT[1])


def test_lock_an_unplaced_proposal(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    bid = _unplaced(eid)
    assert _lock(client, alice, bid).status_code == 409
    assert _lock(client, alice, bid, color="peacock").status_code == 409
    assert _lock(client, alice, bid, start=SLOT[0]).status_code == 400
    assert _ok(_lock(client, alice, bid, start=SLOT[0], end=SLOT[1]))["locked_start"] == SLOT[0]


def test_lock_rights_friends_and_pro(client, board, admin):
    eid = board["event_id"]
    bid = _ok(_create(client, board["tok"]["alice"], eid, "CS2"), 201)["id"]
    assert _lock(client, board["tok"]["bob"], bid).status_code == 403
    _pro(client, admin)
    assert _lock(client, board["tok"]["alice"], bid).status_code == 403  # her own, but a pro LAN
    assert _block(client, board["tok"]["alice"], eid, bid)["can_lock"] is False
    assert _ok(_lock(client, admin, bid))["status"] == "locked"
    assert _unlock(client, board["tok"]["alice"], bid).status_code == 403
    assert _ok(_unlock(client, admin, bid))["status"] == "proposed"


def test_unlock_puts_the_proposal_back_on_its_locked_slot(client, board):
    eid, alice, bob = board["event_id"], board["tok"]["alice"], board["tok"]["bob"]
    bid = _ok(_create(client, alice, eid, "CS2", slot=("2099-08-16T23:00:00", "2099-08-17T02:00:00"),
                      lock=True), 201)["id"]
    assert _answer(client, bob, bid, True).status_code == 409
    unlocked = _ok(_unlock(client, alice, bid))
    assert unlocked["status"] == "proposed"
    assert (unlocked["proposed_start"], unlocked["proposed_end"]) == ("2099-08-16T23:00:00", "2099-08-17T02:00:00")
    assert unlocked["locked_start"] is None and unlocked["locked_end"] is None
    assert _unlock(client, alice, bid).status_code == 409  # not locked any more
    assert _ok(_answer(client, bob, bid, True))["yes_count"] == 1

    # A block locked before 1.6.0, its proposed slot unset: unlocking gives it one.
    old = models.ScheduleBlock(event_id=eid, game="Old", status="locked", created_by=_uid("alice"),
                               locked_start=datetime(2099, 8, 15, 20), locked_end=datetime(2099, 8, 15, 22))
    _add(old)
    old_id = next(b["id"] for b in _board(client, alice, eid)["blocks"] if b["game"] == "Old")
    back = _ok(_unlock(client, alice, old_id))
    assert (back["proposed_start"], back["proposed_end"]) == ("2099-08-15T20:00:00", "2099-08-15T22:00:00")


# ── Answers ─────────────────────────────────────────────────────────────────────

def test_answers_yes_no_and_taken_back(client, board):
    eid, tok = board["event_id"], board["tok"]
    bid = _ok(_create(client, tok["founder"], eid, "CS2"), 201)["id"]

    assert _ok(_answer(client, tok["bob"], bid, True))["my_response"] is True
    body = _ok(_answer(client, tok["alice"], bid, True))
    assert body["yes_users"] == ["alice", "bob"] and body["yes_count"] == 2 and body["my_response"] is True
    body = _ok(_answer(client, tok["founder"], bid, False))
    assert (body["yes_count"], body["no_count"], body["my_response"]) == (2, 1, False)

    # Changing one's mind updates the one row.
    body = _ok(_answer(client, tok["alice"], bid, False))
    assert (body["yes_count"], body["no_count"], body["yes_users"]) == (1, 2, ["bob"])
    assert len(_rows(block_id=bid, user_id=_uid("alice"))) == 1

    # null takes it back.
    body = _ok(_answer(client, tok["alice"], bid, None))
    assert (body["yes_count"], body["no_count"], body["my_response"]) == (1, 1, None)
    assert _rows(block_id=bid, user_id=_uid("alice")) == []
    assert _ok(_answer(client, tok["alice"], bid, None))["my_response"] is None  # nothing to take back: fine

    # The board shows the same, per caller.
    seen = _block(client, tok["bob"], eid, bid)
    assert (seen["yes_count"], seen["no_count"], seen["my_response"]) == (1, 1, True)
    # An empty body is not a silent "take it back".
    assert client.put(f"/api/planning/blocks/{bid}/response", json={},
                      headers=auth_header(tok["bob"])).status_code == 422


def test_answers_need_a_placed_proposal(client, board):
    eid = board["event_id"]
    bid = _unplaced(eid)
    assert _answer(client, board["tok"]["bob"], bid, True).status_code == 409
    assert _answer(client, board["tok"]["bob"], 9999, True).status_code == 404


def test_answers_need_an_rsvp_and_the_vote_toggle(client, board, admin):
    eid = board["event_id"]
    bid = _ok(_create(client, admin, eid, "CS2"), 201)["id"]
    stranger = _member(client, "stranger")  # no RSVP
    assert _answer(client, stranger, bid, True).status_code == 400
    assert _answer(client, stranger, bid, None).status_code == 200  # taking back needs none

    _set(client, admin, "planning_default_can_vote", "false")
    assert _answer(client, board["tok"]["alice"], bid, True).status_code == 403
    assert _answer(client, admin, bid, True).status_code == 200  # admins bypass the toggle, not the RSVP


def test_answers_are_bounded_by_the_slots_planning_day(client, admin):
    """Honest slots: the member's arrival/departure dates against the slot's
    day of the planning, not its calendar date."""
    _set(client, admin, "planning_enabled", "true")
    eid = _create_event(client, admin)
    member = _member(client)
    _rsvp(client, member, eid, "2099-08-15", "2099-08-16")  # leaves on the 16th

    def answer(start, end):
        bid = _ok(_create(client, admin, eid, f"Game {start}", slot=(start, end)), 201)["id"]
        return _answer(client, member, bid, True).status_code

    assert answer("2099-08-16T20:00:00", "2099-08-16T22:00:00") == 200
    # 01:00 on the 17th is still the 16th's night.
    assert answer("2099-08-17T01:00:00", "2099-08-17T03:00:00") == 200
    assert answer("2099-08-17T20:00:00", "2099-08-17T22:00:00") == 400
    assert answer("2099-08-18T01:00:00", "2099-08-18T02:00:00") == 400


def test_yes_users_only_count_members_still_in(client, board):
    eid, tok = board["event_id"], board["tok"]
    bid = _ok(_create(client, tok["founder"], eid, "CS2"), 201)["id"]
    _ok(_answer(client, tok["alice"], bid, True))
    _ok(_answer(client, tok["bob"], bid, True))
    client.delete(f"/api/events/{eid}/rsvp", headers=auth_header(tok["bob"])).raise_for_status()
    body = _block(client, tok["founder"], eid, bid)
    assert body["yes_users"] == ["alice"] and body["yes_count"] == 1
    assert len(_rows(block_id=bid)) == 2  # bob's row stays; he can take it back
    assert _answer(client, tok["bob"], bid, None).status_code == 200


def test_a_move_leaves_the_answers_stale_but_kept(client, board):
    eid, tok = board["event_id"], board["tok"]
    alice, bob = _uid("alice"), _uid("bob")
    bid = _ok(_create(client, tok["founder"], eid, "CS2"), 201)["id"]
    _ok(_answer(client, tok["alice"], bid, True))
    _ok(_answer(client, tok["bob"], bid, False))
    before = (_contract_count(alice), _contract_count(bob))
    assert before == (1, 1)

    moved = _ok(_patch(client, tok["founder"], bid, start="2099-08-16T21:00:00", end="2099-08-16T23:00:00"))
    assert (moved["yes_count"], moved["no_count"], moved["yes_users"]) == (0, 0, [])
    assert _block(client, tok["alice"], eid, bid)["my_response"] is None  # to answer again
    assert len(_rows(block_id=bid)) == 2  # nothing deleted
    assert (_contract_count(alice), _contract_count(bob)) == before  # the contract still counts them

    # Answering the new slot is a new row; the old one stays.
    assert _ok(_answer(client, tok["alice"], bid, True))["yes_count"] == 1
    assert len(_rows(block_id=bid, user_id=alice)) == 2

    # Back on the first slot, the answers given to it count again.
    back = _ok(_patch(client, tok["founder"], bid, start=SLOT[0], end=SLOT[1]))
    assert (back["yes_count"], back["no_count"]) == (1, 1)


def test_old_hour_votes_count_for_nothing(client, board):
    eid, tok = board["event_id"], board["tok"]
    alice = _uid("alice")
    bid = _unplaced(eid)
    # The heatmap's votes, as migration 0048 leaves them.
    _add(*[models.BlockVote(block_id=bid, user_id=alice, slot_start=datetime(2099, 8, 16, h), hour_vote=True)
           for h in (20, 21)])
    assert _contract_count(alice) == 2

    placed = _ok(_patch(client, tok["founder"], bid, start=SLOT[0], end=SLOT[1]))  # on the 20:00 one
    assert (placed["yes_count"], placed["no_count"]) == (0, 0)
    assert _block(client, tok["alice"], eid, bid)["my_response"] is None

    # Taking back an answer never given leaves the old vote alone.
    assert _ok(_answer(client, tok["alice"], bid, None))["my_response"] is None
    assert len(_rows(block_id=bid, user_id=alice)) == 2
    # Answering on that hour turns the old row into the answer (one row per slot).
    body = _ok(_answer(client, tok["alice"], bid, False))
    assert (body["yes_count"], body["no_count"], body["my_response"]) == (0, 1, False)
    rows = _rows(block_id=bid, user_id=alice)
    assert [(r.slot_start.hour, r.available, r.hour_vote) for r in rows] == [(20, False, False), (21, True, True)]
    assert _contract_count(alice) == 2


def test_deleting_a_block_takes_its_answers(client, board):
    eid, tok = board["event_id"], board["tok"]
    bid = _ok(_create(client, tok["alice"], eid, "CS2"), 201)["id"]
    _ok(_answer(client, tok["bob"], bid, True))
    assert _ok(client.delete(f"/api/planning/blocks/{bid}", headers=auth_header(tok["alice"]))) == {"ok": True}
    assert _rows(block_id=bid) == []
    assert client.delete(f"/api/planning/blocks/{bid}", headers=auth_header(tok["alice"])).status_code == 404


# ── Double clicks ───────────────────────────────────────────────────────────────

def test_two_creates_at_once_make_one_block(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    statuses = sorted(r.status_code for r in run_concurrently(
        lambda: _create(client, alice, eid, "CS2"), lambda: _create(client, alice, eid, "CS2")))
    assert statuses == [201, 409], statuses
    assert len(_board(client, alice, eid)["blocks"]) == 1
    assert _activities("block_proposed") == 1


def test_two_locks_at_once_lock_once(client, board):
    eid, alice = board["event_id"], board["tok"]["alice"]
    bid = _ok(_create(client, alice, eid, "CS2"), 201)["id"]
    statuses = sorted(r.status_code for r in run_concurrently(
        lambda: _lock(client, alice, bid), lambda: _lock(client, alice, bid)))
    assert statuses == [200, 409], statuses
    assert _activities("block_locked") == 1


def test_two_answers_at_once_make_one_row(client, board):
    eid, tok = board["event_id"], board["tok"]
    bid = _ok(_create(client, tok["founder"], eid, "CS2"), 201)["id"]
    statuses = [r.status_code for r in run_concurrently(
        lambda: _answer(client, tok["bob"], bid, True), lambda: _answer(client, tok["bob"], bid, True))]
    assert statuses == [200, 200], statuses
    assert len(_rows(block_id=bid)) == 1


# ── The board in a few queries ─────────────────────────────────────────────────

def test_the_board_doesnt_query_per_block(client, board):
    eid, tok = board["event_id"], board["tok"]

    def fill(n, offset):
        for i in range(n):
            bid = _ok(_create(client, tok["founder"], eid, f"Game {offset + i}"), 201)["id"]
            _ok(_answer(client, tok["alice"], bid, True))

    fill(2, 0)
    with count_queries() as two:
        _board(client, tok["bob"], eid)
    fill(6, 2)
    with count_queries() as eight:
        _board(client, tok["bob"], eid)
    assert eight.n == two.n, (two.n, eight.n)


# ── Saved view preference ───────────────────────────────────────────────────────

def test_view_preference_round_trip_and_validation(client, admin):
    _set(client, admin, "planning_enabled", "true")
    event_id = _create_event(client, admin)
    member = _member(client)

    # No preference saved yet.
    initial = client.get(f"/api/planning/events/{event_id}", headers=auth_header(member))
    assert initial.json()["my_schedule_view"] is None

    saved = client.patch(
        "/api/planning/view-preference", json={"view": "calendar"}, headers=auth_header(member)
    )
    assert saved.status_code == 200

    after = client.get(f"/api/planning/events/{event_id}", headers=auth_header(member))
    assert after.json()["my_schedule_view"] == "calendar"

    rejected = client.patch(
        "/api/planning/view-preference", json={"view": "weekly"}, headers=auth_header(member)
    )
    assert rejected.status_code == 422
