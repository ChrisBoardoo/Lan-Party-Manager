"""Duels (duels.py, router_duels.py; 1.6.0, roadmap piste E).

A game of chess between two members: off by default, one game at a time with
a queue of three challenges, the server as the only referee, a deadline per
move, a closure after two weeks, XP for a win up to a monthly cap, and a move
that counts as the day's action for the daily booster. Every write that a
double click could send twice is raced.
"""
from datetime import datetime, timedelta

import pytest

import cards
import database
import duels
import models
import xp
from conftest import auth_header, login, make_user, run_concurrently
from event_utils import local_today

MEMBERS = ("alice", "bob", "carol", "dave", "erin")
FOOLS_MATE = ("f2f3", "e7e5", "g2g4", "d8h4")  # Black mates on the 4th half-move


def _set(client, admin, key, value):
    client.put(f"/api/settings/{key}", json={"value": value}, headers=auth_header(admin)).raise_for_status()


@pytest.fixture(autouse=True)
def _nobody_watching():
    duels._seen.clear()
    yield
    duels._seen.clear()


@pytest.fixture
def crew(client):
    make_user("founder", role="admin")
    out = {"admin": login(client, "founder")}
    for name in MEMBERS:
        out[f"{name}_id"] = make_user(name)
        out[name] = login(client, name)
    _set(client, out["admin"], "minigames_enabled", "true")
    _set(client, out["admin"], "duels_enabled", "true")
    return out


def _challenge(client, crew, who, whom, move_days=3):
    return client.post(
        "/api/duels/challenges", json={"opponent_id": crew[f"{whom}_id"], "move_days": move_days},
        headers=auth_header(crew[who]),
    )


def _post(client, token, duel_id, action, json=None):
    return client.post(f"/api/duels/{duel_id}/{action}", json=json, headers=auth_header(token))


def _get(client, token, duel_id, **params):
    return client.get(f"/api/duels/{duel_id}", params=params, headers=auth_header(token))


def _overview(client, token):
    resp = client.get("/api/duels/", headers=auth_header(token))
    resp.raise_for_status()
    return resp.json()


def _start(client, crew, a="alice", b="bob", move_days=3):
    """a challenges b, b accepts: (duel id, White's token, Black's token)."""
    duel = _challenge(client, crew, a, b, move_days)
    assert duel.status_code == 201, duel.text
    game = _post(client, crew[b], duel.json()["id"], "accept")
    assert game.status_code == 200, game.text
    game = game.json()
    tokens = {crew[f"{a}_id"]: crew[a], crew[f"{b}_id"]: crew[b]}
    return game["id"], tokens[game["white"]["id"]], tokens[game["black"]["id"]]


def _move(client, token, duel_id, uci, ply):
    return _post(client, token, duel_id, "moves", {"uci": uci, "ply": ply})


def _play(client, duel_id, white, black, moves, start=0):
    resp = None
    for ply, uci in enumerate(moves, start=start):
        resp = _move(client, white if ply % 2 == 0 else black, duel_id, uci, ply)
        assert resp.status_code == 200, f"{uci}: {resp.text}"
    return resp.json()


def _shift(duel_id, **days):
    """Move a duel's timestamps into the past: started_at=4 is four days ago."""
    with database.SessionLocal() as s:
        duel = s.get(models.Duel, duel_id)
        for field, n in days.items():
            setattr(duel, field, getattr(duel, field) - timedelta(days=n))
        s.commit()


def _activities(action):
    with database.SessionLocal() as s:
        return [
            (a.user_id, a.recipient_user_id, a.description)
            for a in s.query(models.ActivityLog).filter(models.ActivityLog.action == action).order_by(models.ActivityLog.id)
        ]


def _whoami(client, token):
    return client.get("/api/auth/me", headers=auth_header(token)).json()["id"]


# ── The switch ───────────────────────────────────────────────────────────────

def test_off_by_default_and_only_with_minigames(client):
    make_user("founder", role="admin")
    make_user("alice")
    admin, alice = login(client, "founder"), login(client, "alice")
    config = lambda: client.get("/api/settings/public-config", headers=auth_header(alice)).json()  # noqa: E731

    assert config()["duels_enabled"] is False
    assert client.get("/api/duels/", headers=auth_header(alice)).status_code == 404
    _set(client, admin, "duels_enabled", "true")  # the page it lives in is still off
    assert config()["duels_enabled"] is False
    assert client.get("/api/duels/", headers=auth_header(alice)).status_code == 404
    _set(client, admin, "minigames_enabled", "true")
    assert config()["duels_enabled"] is True
    overview = _overview(client, alice)
    assert (overview["active"], overview["incoming"], overview["outgoing"], overview["live"]) == (None, [], [], [])
    assert overview["rules"]["max_incoming"] == 3 and overview["rules"]["win_xp_per_month"] == 175


# ── Challenges and the queue ─────────────────────────────────────────────────

def test_a_challenge_accepted_becomes_a_game(client, crew):
    sent = _challenge(client, crew, "alice", "bob", 7)
    assert sent.status_code == 201
    duel = sent.json()
    assert (duel["status"], duel["move_days"], duel["white"], duel["fen"]) == ("pending", 7, None, None)
    assert [d["id"] for d in _overview(client, crew["bob"])["incoming"]] == [duel["id"]]
    assert [d["id"] for d in _overview(client, crew["alice"])["outgoing"]] == [duel["id"]]
    assert _activities("duel_challenge") == [(crew["alice_id"], crew["bob_id"], "challenged you to a game of chess")]
    # A challenge is its two members' business.
    assert _get(client, crew["carol"], duel["id"]).status_code == 404
    assert _post(client, crew["carol"], duel["id"], "accept").status_code == 404
    assert _post(client, crew["alice"], duel["id"], "accept").status_code == 404  # not hers to accept

    game = _post(client, crew["bob"], duel["id"], "accept").json()
    assert (game["status"], game["turn"], game["ply"]) == ("active", "white", 0)
    assert {game["white"]["id"], game["black"]["id"]} == {crew["alice_id"], crew["bob_id"]}
    assert game["fen"].startswith("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w")
    assert game["move_deadline"] is not None and game["closes_at"] is not None
    assert len(_activities("duel_accepted")) == 1

    # The legal moves go to the player to move, and to nobody else.
    white = crew["alice"] if game["white"]["id"] == crew["alice_id"] else crew["bob"]
    black = crew["bob"] if white == crew["alice"] else crew["alice"]
    assert len(_get(client, white, game["id"]).json()["legal_moves"]) == 20
    assert _get(client, black, game["id"]).json()["legal_moves"] == []
    watching = _get(client, crew["carol"], game["id"])
    assert watching.status_code == 200 and watching.json()["legal_moves"] == []
    assert [d["id"] for d in _overview(client, crew["carol"])["live"]] == [game["id"]]
    assert _overview(client, crew["alice"])["active"]["id"] == game["id"]
    assert "email" not in game["white"]  # the public view of a member


def test_what_a_challenge_refuses(client, crew):
    assert _challenge(client, crew, "alice", "alice").status_code == 400
    assert _challenge(client, crew, "alice", "bob", move_days=2).status_code == 400
    missing = client.post("/api/duels/challenges", json={"opponent_id": 999}, headers=auth_header(crew["alice"]))
    assert missing.status_code == 404
    client.put(f"/api/users/{crew['erin_id']}/deactivate", headers=auth_header(crew["admin"])).raise_for_status()
    assert _challenge(client, crew, "alice", "erin").status_code == 404

    assert _challenge(client, crew, "alice", "bob").status_code == 201
    assert _challenge(client, crew, "alice", "carol").status_code == 409  # one sent at a time
    assert _challenge(client, crew, "bob", "alice").status_code == 409  # one already waits between them
    duel_id = _overview(client, crew["alice"])["outgoing"][0]["id"]
    assert _post(client, crew["bob"], duel_id, "cancel").status_code == 404  # only its author withdraws it
    assert _post(client, crew["alice"], duel_id, "cancel").json()["status"] == "cancelled"
    assert _challenge(client, crew, "alice", "carol").status_code == 201


def test_three_challenges_wait_the_fourth_is_refused(client, crew):
    for who in ("alice", "carol", "dave"):
        assert _challenge(client, crew, who, "bob").status_code == 201
    full = _challenge(client, crew, "erin", "bob")
    assert full.status_code == 409 and "3 challenges" in full.json()["detail"]
    members = client.get("/api/duels/members", headers=auth_header(crew["erin"])).json()
    bob = next(m for m in members if m["user"]["username"] == "bob")
    assert (bob["waiting"], bob["can_challenge"], bob["reason"]) == (3, False, "queue_full")

    first = _overview(client, crew["bob"])["incoming"][0]
    assert _post(client, crew["bob"], first["id"], "decline").json()["status"] == "declined"
    assert len(_activities("duel_declined")) == 1
    assert _challenge(client, crew, "erin", "bob").status_code == 201


def test_one_game_at_a_time_the_others_wait(client, crew):
    game_id, white, black = _start(client, crew)
    waiting = _challenge(client, crew, "carol", "bob")
    assert waiting.status_code == 201  # queued while bob plays
    refused = _post(client, crew["bob"], waiting.json()["id"], "accept")
    assert refused.status_code == 409 and "one game at a time" in refused.json()["detail"]
    assert _challenge(client, crew, "alice", "bob").status_code == 409  # they're playing each other

    members = {m["user"]["username"]: m for m in client.get("/api/duels/members", headers=auth_header(crew["dave"])).json()}
    assert members["bob"]["in_game"] and members["bob"]["can_challenge"] and members["bob"]["waiting"] == 1
    mine = {m["user"]["username"]: m for m in client.get("/api/duels/members", headers=auth_header(crew["alice"])).json()}
    assert mine["bob"]["reason"] == "playing_you"

    # The challenger busy: the challenge stays, the accept is refused.
    other = _challenge(client, crew, "alice", "dave")
    assert other.status_code == 201
    busy = _post(client, crew["dave"], other.json()["id"], "accept")
    assert busy.status_code == 409 and "alice is in a game" in busy.json()["detail"]
    assert _get(client, crew["dave"], other.json()["id"]).json()["status"] == "pending"

    assert _post(client, white, game_id, "resign").json()["status"] == "finished"
    assert _post(client, crew["bob"], waiting.json()["id"], "accept").json()["status"] == "active"
    assert _post(client, crew["dave"], other.json()["id"], "accept").json()["status"] == "active"


def test_two_accepts_at_once_start_one_game(client, crew):
    first = _challenge(client, crew, "alice", "bob").json()["id"]
    second = _challenge(client, crew, "carol", "bob").json()["id"]
    codes = run_concurrently(
        lambda: _post(client, crew["bob"], first, "accept").status_code,
        lambda: _post(client, crew["bob"], second, "accept").status_code,
    )
    assert sorted(codes) == [200, 409]
    with database.SessionLocal() as s:
        assert s.query(models.Duel).filter(models.Duel.status == "active").count() == 1

    # The same accept twice (a double click): one game, the second is told so.
    third = _challenge(client, crew, "dave", "erin").json()["id"]
    codes = run_concurrently(*[lambda: _post(client, crew["erin"], third, "accept").status_code] * 2)
    assert sorted(codes) == [200, 409]


def test_a_challenge_nobody_answers_expires(client, crew):
    duel_id = _challenge(client, crew, "alice", "bob").json()["id"]
    _shift(duel_id, expires_at=15)
    assert _get(client, crew["bob"], duel_id).json()["status"] == "expired"
    assert _post(client, crew["bob"], duel_id, "accept").status_code == 409
    assert _overview(client, crew["bob"])["incoming"] == []
    assert _challenge(client, crew, "alice", "carol").status_code == 201  # it no longer counts as sent


# ── Playing ──────────────────────────────────────────────────────────────────

def test_the_server_referees_every_move(client, crew):
    game_id, white, black = _start(client, crew)
    assert _move(client, black, game_id, "e7e5", 0).status_code == 409  # not their turn
    assert _move(client, white, game_id, "e2e5", 0).status_code == 400  # not legal
    assert _move(client, white, game_id, "e2e4", 3).status_code == 409  # a stale board
    assert _move(client, white, game_id, "castle", 0).status_code == 422
    assert _move(client, crew["carol"], game_id, "e2e4", 0).status_code == 403  # a spectator
    assert _post(client, crew["carol"], game_id, "resign").status_code == 403

    played = _move(client, white, game_id, "e2e4", 0)
    assert played.status_code == 200
    game = played.json()
    assert (game["ply"], game["turn"], game["rev"]) == (1, "black", 2)
    assert [(m["ply"], m["uci"], m["san"]) for m in game["moves"]] == [(1, "e2e4", "e4")]
    assert game["fen"].startswith("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b")
    assert game["legal_moves"] == []  # no longer White's turn
    assert len(_get(client, black, game_id).json()["legal_moves"]) == 20


def test_the_same_move_twice_is_played_once(client, crew):
    game_id, white, _black = _start(client, crew)
    codes = run_concurrently(*[lambda: _move(client, white, game_id, "e2e4", 0).status_code] * 2)
    assert sorted(codes) == [200, 409]
    with database.SessionLocal() as s:
        assert s.query(models.DuelMove).count() == 1
        assert s.get(models.Duel, game_id).ply == 1


def test_checkmate_ends_the_game_and_tells_the_crew(client, crew):
    game_id, white, black = _start(client, crew)
    game = _play(client, game_id, white, black, FOOLS_MATE)
    assert (game["status"], game["result"], game["end_reason"], game["turn"]) == ("finished", "black", "checkmate", None)
    assert game["moves"][-1]["san"] == "Qh4#" and game["legal_moves"] == []
    winner, loser = _whoami(client, black), _whoami(client, white)
    (actor, recipient, text), = _activities("duel_finished")
    assert (actor, recipient) == (winner, None)  # one line, for everyone
    assert text.startswith("beat ") and text.endswith("at chess by checkmate in 2 moves")

    assert _move(client, white, game_id, "e2e4", 4).status_code == 409  # over
    record = lambda who: client.get(f"/api/duels/record/{who}", headers=auth_header(crew["carol"])).json()  # noqa: E731
    assert (record(winner)["wins"], record(loser)["losses"], record(winner)["versus_me"]["wins"]) == (1, 1, 0)
    mine = client.get(f"/api/duels/record/{winner}", headers=auth_header(black)).json()
    assert mine["versus_me"] is None
    history = client.get("/api/duels/history", headers=auth_header(crew["carol"])).json()
    assert [d["id"] for d in history] == [game_id] and history[0]["moves"] is None
    assert _overview(client, white)["active"] is None  # both are free again


def test_the_same_position_three_times_is_a_draw(client, crew):
    game_id, white, black = _start(client, crew)
    shuffle = ("g1f3", "g8f6", "f3g1", "f6g8")
    game = _play(client, game_id, white, black, shuffle * 2)
    assert (game["status"], game["result"], game["end_reason"]) == ("finished", "draw", "repetition")
    assert _activities("duel_finished")[0][2].startswith("drew with ")


def test_a_draw_is_offered_then_answered(client, crew):
    game_id, white, black = _start(client, crew)
    white_id = _whoami(client, white)
    assert _post(client, black, game_id, "draw-accept").status_code == 409  # nothing to answer
    assert _post(client, white, game_id, "draw-offer").json()["draw_offered_by"] == white_id
    assert _post(client, white, game_id, "draw-offer").json()["draw_offered_by"] == white_id  # a double click
    assert len(_activities("duel_draw_offer")) == 1
    assert _post(client, white, game_id, "draw-accept").status_code == 409  # not one's own offer
    assert _post(client, black, game_id, "draw-offer").status_code == 409
    assert _post(client, black, game_id, "draw-decline").json()["draw_offered_by"] is None

    assert _post(client, white, game_id, "draw-offer").status_code == 200
    assert _move(client, white, game_id, "e2e4", 0).json()["draw_offered_by"] is None  # a move takes it back
    assert _post(client, black, game_id, "draw-offer").status_code == 200
    game = _post(client, white, game_id, "draw-accept").json()
    assert (game["status"], game["result"], game["end_reason"]) == ("finished", "draw", "agreement")


def test_resigning_gives_the_game_to_the_other(client, crew):
    game_id, white, black = _start(client, crew)
    game = _post(client, black, game_id, "resign").json()
    assert (game["status"], game["result"], game["end_reason"]) == ("finished", "white", "resignation")
    assert _post(client, black, game_id, "resign").status_code == 409


# ── Deadlines ────────────────────────────────────────────────────────────────

def test_past_the_deadline_the_one_waiting_may_claim_the_win(client, crew):
    game_id, white, black = _start(client, crew, move_days=3)
    assert _post(client, black, game_id, "claim-timeout").status_code == 409  # White still has time
    _shift(game_id, started_at=4)
    assert _post(client, white, game_id, "claim-timeout").status_code == 409  # it's their own move
    assert _get(client, black, game_id).json()["can_claim_timeout"] is True
    assert _get(client, white, game_id).json()["can_claim_timeout"] is False
    game = _post(client, black, game_id, "claim-timeout").json()
    assert (game["status"], game["result"], game["end_reason"]) == ("finished", "black", "timeout")
    assert _activities("duel_finished")[0][2].endswith("at chess on time")


def test_two_weeks_without_a_move_close_the_game_on_pieces(client, crew):
    game_id, white, black = _start(client, crew)
    _play(client, game_id, white, black, ("e2e4", "d7d5", "e4d5"))  # White took a pawn
    _shift(game_id, last_move_at=15)
    with database.SessionLocal() as s:
        ran_out = s.get(models.Duel, game_id).last_move_at + timedelta(days=14)

    game = _get(client, crew["carol"], game_id).json()  # reading it is enough to close it
    assert (game["status"], game["result"], game["end_reason"]) == ("finished", "white", "abandoned")
    assert game["pieces_lost"] == {"white": 0, "black": 1}
    assert datetime.fromisoformat(game["finished_at"]) == ran_out  # when it ran out, not when it was read
    assert "on pieces, after 14 days without a move" in _activities("duel_finished")[0][2]

    # Equal losses: a draw. And the scheduled pass closes it without a visit.
    other, _w, _b = _start(client, crew, "carol", "dave")
    _shift(other, started_at=15)
    with database.SessionLocal() as s:
        assert duels.sweep(s) == 1
        assert duels.sweep(s) == 0
    game = _get(client, crew["erin"], other).json()
    assert (game["status"], game["result"], game["end_reason"]) == ("finished", "draw", "abandoned")


def test_a_game_that_ran_out_keeps_nobody_busy(client, crew):
    game_id, _white, _black = _start(client, crew)
    waiting = _challenge(client, crew, "carol", "bob").json()["id"]
    _shift(game_id, started_at=15)
    assert _post(client, crew["bob"], waiting, "accept").json()["status"] == "active"


# ── Polling and notifications ────────────────────────────────────────────────

def test_a_poll_with_the_current_revision_gets_nothing(client, crew):
    game_id, white, black = _start(client, crew)
    rev = _get(client, black, game_id).json()["rev"]
    unchanged = _get(client, black, game_id, rev=rev)
    assert unchanged.status_code == 204 and unchanged.content == b""
    _move(client, white, game_id, "e2e4", 0).raise_for_status()
    changed = _get(client, black, game_id, rev=rev)
    assert changed.status_code == 200 and changed.json()["rev"] == rev + 1


def test_your_move_is_not_announced_to_someone_looking_at_the_board(client, crew):
    game_id, white, black = _start(client, crew)
    white_id, black_id = _whoami(client, white), _whoami(client, black)
    _get(client, black, game_id)  # Black has the board open
    _move(client, white, game_id, "e2e4", 0).raise_for_status()
    assert _activities("duel_your_move") == []

    duels._seen.clear()  # White went away
    _move(client, black, game_id, "e7e5", 1).raise_for_status()
    assert _activities("duel_your_move") == [(black_id, white_id, "played e5: your move")]
    _get(client, crew["carol"], game_id)  # a spectator isn't a player looking
    assert (game_id, crew["carol_id"]) not in duels._seen


def test_the_seen_memory_is_bounded():
    for i in range(duels.SEEN_MAX * 3):
        duels.mark_seen(i, 1)
    assert len(duels._seen) <= duels.SEEN_MAX


# ── XP and the daily booster ─────────────────────────────────────────────────

def _finished(session, white_id, black_id, result, reason, ply, at):
    session.add(models.Duel(
        challenger_id=white_id, opponent_id=black_id, white_id=white_id, black_id=black_id,
        status="finished", result=result, end_reason=reason, ply=ply, move_days=3,
        created_at=at, expires_at=at, started_at=at, finished_at=at,
    ))


def test_a_win_is_worth_xp_up_to_five_a_month(client, crew, db):
    _set(client, crew["admin"], "xp_enabled", "true")
    alice, bob = crew["alice_id"], crew["bob_id"]
    this_month = datetime.utcnow().replace(day=15, hour=12)
    last_month = (this_month.replace(day=1) - timedelta(days=1)).replace(day=15)

    def duel_xp(user_id):
        db.expire_all()
        return {line.code: (line.count, line.xp) for line in xp.user_xp(db, user_id).breakdown}.get("duel_win")

    _finished(db, alice, bob, "white", "resignation", 30, this_month)
    db.commit()
    assert duel_xp(alice) == (1, 35) and duel_xp(bob) is None

    for _ in range(6):  # seven wins this month: five pay
        _finished(db, alice, bob, "white", "resignation", 30, this_month)
    _finished(db, alice, bob, "white", "timeout", 12, last_month)  # another month, its own cap
    _finished(db, alice, bob, "draw", "agreement", 40, this_month)
    db.commit()
    assert duel_xp(alice) == (6, 210) and duel_xp(bob) is None

    _set(client, crew["admin"], "duels_enabled", "false")
    assert duel_xp(alice) is None


def test_a_game_given_up_at_once_pays_nothing_a_quick_mate_does(client, crew, db):
    _set(client, crew["admin"], "xp_enabled", "true")
    game_id, white, black = _start(client, crew)
    _post(client, black, game_id, "resign").raise_for_status()  # no move played
    winner = _whoami(client, white)
    codes = lambda uid: {line.code for line in xp.user_xp(db, uid).breakdown}  # noqa: E731
    assert "duel_win" not in codes(winner)

    game_id, white, black = _start(client, crew, "carol", "dave")
    _play(client, game_id, white, black, FOOLS_MATE)  # four half-moves, but a mate
    db.expire_all()
    assert "duel_win" in codes(_whoami(client, black))
    assert "duel_win" not in codes(_whoami(client, white))


def test_a_challenge_a_move_and_a_line_are_the_days_action_for_the_daily_booster(client, crew, db):
    """Any interaction counts since 2026-11-24 (retention_quotidienne.md §11 (a)):
    sending a challenge, accepting one, a move, a line in the game's chat. Each
    is checked on a day of its own, the others moved out of the way."""
    game_id, white, black = _start(client, crew)
    today = local_today(db)
    yesterday = today - timedelta(days=1)
    white_id, black_id = _whoami(client, white), _whoami(client, black)
    # Sending (challenger) and accepting (opponent) count, for both players.
    assert cards.active_days(db, white_id, today, today) == {today}
    assert cards.active_days(db, black_id, today, today) == {today}

    duel = db.get(models.Duel, game_id)
    duel.created_at = duel.started_at = datetime.utcnow() - timedelta(days=1)
    db.commit()
    assert cards.active_days(db, white_id, yesterday, yesterday) == {yesterday}
    assert cards.active_days(db, white_id, today, today) == set()
    _move(client, white, game_id, "e2e4", 0).raise_for_status()
    db.expire_all()
    assert cards.active_days(db, white_id, today, today) == {today}
    assert cards.active_days(db, black_id, today, today) == set()
    _say(client, black, game_id, "gl hf").raise_for_status()
    db.expire_all()
    assert cards.active_days(db, black_id, today, today) == {today}

    _set(client, crew["admin"], "duels_enabled", "false")
    db.expire_all()
    assert cards.active_days(db, white_id, yesterday, today) == set()
    assert cards.active_days(db, black_id, yesterday, today) == set()


# ── Accounts ─────────────────────────────────────────────────────────────────

def test_a_member_who_leaves_loses_the_game_and_withdraws_the_challenges(client, crew):
    game_id, _white, _black = _start(client, crew)
    sent = _challenge(client, crew, "alice", "carol").json()["id"]
    received = _challenge(client, crew, "dave", "alice").json()["id"]

    client.put(f"/api/users/{crew['alice_id']}/deactivate", headers=auth_header(crew["admin"])).raise_for_status()
    game = _get(client, crew["bob"], game_id).json()
    assert (game["status"], game["end_reason"]) == ("finished", "left")
    winner = game["white"] if game["result"] == "white" else game["black"]
    assert winner["id"] == crew["bob_id"]
    assert "beat alice at chess" in _activities("duel_finished")[0][2]
    assert _get(client, crew["carol"], sent).json()["status"] == "cancelled"
    assert _get(client, crew["dave"], received).json()["status"] == "cancelled"

    # A deleted account too; the finished game stays in the history.
    other, _w, _b = _start(client, crew, "carol", "dave")
    assert client.delete(f"/api/users/{crew['carol_id']}", headers=auth_header(crew["admin"])).status_code == 200
    assert _get(client, crew["dave"], other).json()["end_reason"] == "left"
    assert len(client.get("/api/duels/history", headers=auth_header(crew["bob"])).json()) == 2


# ── The rules, without the HTTP layer ────────────────────────────────────────

def test_pieces_lost_counts_pieces_and_a_promotion_is_listed():
    assert duels.pieces_lost(None) == (0, 0)
    assert duels.pieces_lost("4k3/8/8/8/8/8/8/4K2Q w - - 0 1") == (14, 15)
    promoting = models.Duel(status="active", fen="8/P7/8/8/8/8/8/k6K w - - 0 1", ply=0)
    moves = duels.legal_moves(promoting)
    assert {"a7a8q", "a7a8r", "a7a8b", "a7a8n"} <= set(moves)
    assert duels.legal_moves(models.Duel(status="finished", fen=promoting.fen, ply=0)) == []


# ── The leaderboard ──────────────────────────────────────────────────────────

def test_the_leaderboard_ranks_on_points_then_wins_then_fewer_games(client, crew, db):
    at = datetime.utcnow()
    a, b, c, d = (crew[f"{n}_id"] for n in ("alice", "bob", "carol", "dave"))
    _finished(db, a, b, "white", "checkmate", 30, at)      # alice beats bob
    _finished(db, c, a, "draw", "agreement", 30, at)       # carol draws alice
    _finished(db, d, c, "white", "resignation", 30, at)    # dave beats carol
    _finished(db, b, d, "draw", "stalemate", 30, at)       # bob draws dave
    db.commit()

    resp = client.get("/api/duels/leaderboard", headers=auth_header(crew["erin"]))
    assert resp.status_code == 200
    board = [(e["user"]["username"], e["points"], e["wins"], e["draws"], e["losses"], e["games"]) for e in resp.json()]
    # alice and dave: 1.5 points and 1 win each, in 2 games: by name.
    assert board == [
        ("alice", 1.5, 1, 1, 0, 2),
        ("dave", 1.5, 1, 1, 0, 2),
        ("bob", 0.5, 0, 1, 1, 2),
        ("carol", 0.5, 0, 1, 1, 2),
    ]
    assert "email" not in resp.json()[0]["user"]
    top = client.get("/api/duels/leaderboard", params={"limit": 1}, headers=auth_header(crew["erin"])).json()
    assert [e["user"]["username"] for e in top] == ["alice"]


def test_the_leaderboard_leaves_out_who_left_and_counts_only_finished_games(client, crew, db):
    at = datetime.utcnow()
    _finished(db, crew["alice_id"], crew["bob_id"], "white", "checkmate", 30, at)
    db.commit()
    _start(client, crew, "carol", "dave")  # in progress: not on the board
    client.put(f"/api/users/{crew['alice_id']}/deactivate", headers=auth_header(crew["admin"])).raise_for_status()
    board = client.get("/api/duels/leaderboard", headers=auth_header(crew["bob"])).json()
    assert [(e["user"]["username"], e["points"]) for e in board] == [("bob", 0.0)]
    assert client.get("/api/duels/leaderboard", params={"limit": 0}, headers=auth_header(crew["bob"])).status_code == 422


def test_a_tie_on_points_and_wins_goes_to_fewer_games(client, crew, db):
    at = datetime.utcnow()
    a, b, c = crew["alice_id"], crew["bob_id"], crew["carol_id"]
    _finished(db, a, c, "white", "checkmate", 30, at)   # alice: 1 win in 1 game
    _finished(db, b, c, "white", "checkmate", 30, at)   # bob: 1 win …
    _finished(db, b, c, "black", "checkmate", 30, at)   # … and 1 loss, in 2 games
    db.commit()
    board = client.get("/api/duels/leaderboard", headers=auth_header(crew["dave"])).json()
    assert [e["user"]["username"] for e in board][:2] == ["alice", "bob"]


# ── The reminder ─────────────────────────────────────────────────────────────

def _remind():
    with database.SessionLocal() as s:
        return duels.send_reminders(s)


def test_a_reminder_goes_once_a_day_before_the_deadline(client, crew):
    game_id, white, black = _start(client, crew, move_days=3)
    white_id, black_id = _whoami(client, white), _whoami(client, black)
    assert _remind() == 0  # three days left
    with database.SessionLocal() as s:
        duel = s.get(models.Duel, game_id)
        duel.started_at = datetime.utcnow() - timedelta(days=2, hours=1)  # 23 h left
        s.commit()
    assert _remind() == 1
    assert _activities("duel_reminder") == [(black_id, white_id, "is waiting for your move: 23 h left")]
    assert _remind() == 0  # once per move

    _move(client, white, game_id, "e2e4", 0).raise_for_status()
    assert _remind() == 0  # Black's move: three days again
    with database.SessionLocal() as s:
        duel = s.get(models.Duel, game_id)
        duel.last_move_at = datetime.utcnow() - timedelta(days=2, hours=12)
        s.commit()
    assert _remind() == 1  # a new move, a new reminder
    assert _activities("duel_reminder")[-1][:2] == (white_id, black_id)


def test_one_day_per_move_is_reminded_six_hours_before(client, crew):
    game_id, _white, _black = _start(client, crew, move_days=1)
    with database.SessionLocal() as s:
        duel = s.get(models.Duel, game_id)
        duel.started_at = datetime.utcnow() - timedelta(hours=17)  # 7 h left
        s.commit()
    assert _remind() == 0
    with database.SessionLocal() as s:
        duel = s.get(models.Duel, game_id)
        duel.started_at = datetime.utcnow() - timedelta(hours=19)  # 5 h left
        s.commit()
    assert _remind() == 1


def test_no_reminder_past_the_deadline_nor_while_watching_nor_switched_off(client, crew):
    game_id, white, _black = _start(client, crew, move_days=1)
    _shift(game_id, started_at=2)  # past the deadline: the win can be claimed
    assert _remind() == 0

    other, white2, _ = _start(client, crew, "carol", "dave", move_days=1)
    with database.SessionLocal() as s:
        duel = s.get(models.Duel, other)
        duel.started_at = datetime.utcnow() - timedelta(hours=20)
        s.commit()
    _get(client, white2, other)  # the player to move has the board open
    assert _remind() == 0
    assert _activities("duel_reminder") == []
    with database.SessionLocal() as s:
        assert s.get(models.Duel, other).reminded_ply == 0  # counted as reminded

    _set(client, crew["admin"], "duels_enabled", "false")
    with database.SessionLocal() as s:
        duel = s.get(models.Duel, other)
        duel.reminded_ply = None
        s.commit()
    duels._seen.clear()
    assert _remind() == 0


# ── The players' chat ────────────────────────────────────────────────────────

def _say(client, token, duel_id, content):
    return _post(client, token, duel_id, "messages", {"content": content})


def _lines(game):
    return [(m["user_id"], m["content"]) for m in game["messages"]]


def test_the_two_players_write_and_the_crew_reads(client, crew):
    game_id, white, black = _start(client, crew)
    white_id, black_id = _whoami(client, white), _whoami(client, black)
    rev = _get(client, black, game_id).json()["rev"]

    said = _say(client, white, game_id, "  Bonne\n\tchance  ")
    assert said.status_code == 201, said.text
    assert _lines(said.json()) == [(white_id, "Bonne chance")]  # one line, trimmed
    # The board's poll brings it: a line moves the revision.
    polled = _get(client, black, game_id, rev=rev)
    assert polled.status_code == 200 and _lines(polled.json()) == [(white_id, "Bonne chance")]
    assert polled.json()["can_chat"] is True
    _say(client, black, game_id, "Merci 🤝").raise_for_status()

    spectator = _get(client, crew["carol"], game_id).json()
    assert _lines(spectator) == [(white_id, "Bonne chance"), (black_id, "Merci 🤝")]
    assert spectator["can_chat"] is False
    assert _say(client, crew["carol"], game_id, "Fou en e5 !").status_code == 403
    # The lists of games carry no chat.
    assert _overview(client, white)["active"]["messages"] is None


def test_a_line_is_short_and_not_empty(client, crew):
    game_id, white, _black = _start(client, crew)
    assert _say(client, white, game_id, " \n\t ").status_code == 400
    assert _say(client, white, game_id, "x" * (duels.CHAT_MAX_LEN + 1)).status_code == 400
    assert _say(client, white, game_id, "x" * duels.CHAT_MAX_LEN).status_code == 201
    # Control characters go, an emoji sequence's joiner stays.
    game = _say(client, white, game_id, "a\x00b\x1b[31m 👨‍👩‍👧").json()
    assert game["messages"][-1]["content"] == "a b [31m 👨‍👩‍👧"


def test_no_chat_on_a_challenge_and_a_day_after_the_end(client, crew):
    challenge = _challenge(client, crew, "alice", "bob").json()["id"]
    assert _say(client, crew["alice"], challenge, "Prêt ?").status_code == 403

    game = _post(client, crew["bob"], challenge, "accept").json()
    tokens = {crew["alice_id"]: crew["alice"], crew["bob_id"]: crew["bob"]}
    white, black = tokens[game["white"]["id"]], tokens[game["black"]["id"]]
    _post(client, black, challenge, "resign").raise_for_status()
    assert _say(client, black, challenge, "GG").status_code == 201  # the game is over, the GG still goes
    assert _get(client, white, challenge).json()["can_chat"] is True

    _shift(challenge, finished_at=2)
    assert _get(client, white, challenge).json()["can_chat"] is False
    assert _say(client, white, challenge, "Revanche ?").status_code == 409
    assert _lines(_get(client, crew["carol"], challenge).json()) == [(game["black"]["id"], "GG")]  # kept


def test_a_game_holds_a_bounded_number_of_lines(client, crew, monkeypatch):
    monkeypatch.setattr(duels, "CHAT_MAX_PER_GAME", 3)
    game_id, white, black = _start(client, crew)
    for i, token in enumerate((white, black, white)):
        _say(client, token, game_id, f"line {i}").raise_for_status()
    assert _say(client, black, game_id, "one more").status_code == 409


def test_the_same_line_twice_at_once_is_written_once(client, crew):
    game_id, white, _black = _start(client, crew)
    codes = run_concurrently(*[lambda: _say(client, white, game_id, "Échec !").status_code] * 2)
    assert codes == [201, 201]  # the second one is told it's there
    assert len(_get(client, white, game_id).json()["messages"]) == 1
    _say(client, white, game_id, "Pas échec.").raise_for_status()
    _say(client, white, game_id, "Échec !").raise_for_status()  # again, but not a double click
    assert len(_get(client, white, game_id).json()["messages"]) == 3


def test_a_line_is_taken_back_by_its_author_or_an_admin(client, crew):
    game_id, white, black = _start(client, crew)
    first = _say(client, white, game_id, "Oups").json()["messages"][0]["id"]
    second = _say(client, black, game_id, "Hors sujet").json()["messages"][1]["id"]

    def delete(token, message_id):
        return client.delete(f"/api/duels/{game_id}/messages/{message_id}", headers=auth_header(token))

    assert delete(black, first).status_code == 403  # not theirs
    assert delete(crew["carol"], first).status_code == 403
    assert delete(white, first).status_code == 200
    assert delete(white, first).status_code == 404
    game = delete(crew["admin"], second).json()
    assert game["messages"] == []
    with database.SessionLocal() as s:
        audit = s.query(models.AuditLog).filter(models.AuditLog.action == "duel_message_deleted").one()
        assert f"#{game_id}" in audit.details and "Hors sujet" not in audit.details
    # Another game's line isn't reachable through this one.
    other, w2, _ = _start(client, crew, "carol", "dave")
    elsewhere = _say(client, w2, other, "ailleurs").json()["messages"][0]["id"]
    assert delete(crew["admin"], elsewhere).status_code == 404
