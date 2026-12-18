"""Generic game tracking beyond LoL — tracked_games.py + /api/tracking
(1.6.0, roadmap item 1.1).

The registry starts empty in the app, so these tests register two games of
their own: "demo", whose players are recognised by an account typed on the
profile (nickname + region, like World of Warships), and "steamy", recognised
by the member's Steam link (like CS2). The rules pinned are router_lol's:
the sender must be a player, the match is filed under their LAN, kept once,
every sender noted, strangers kept only in a private match, and nothing out
of bounds gets stored.
"""
import os
import sqlite3
import tempfile
from contextlib import contextmanager
from datetime import date, timedelta

import pytest

import models
import tracked_games
from conftest import auth_header, login, make_user
from limiter import limiter
from tracked_games import ParsedMatch, ParsedPlayer, StatField, TrackedGame


def _parse_demo(data):
    if data == "boom":
        raise RuntimeError("a parser choking on garbage")
    return ParsedMatch(
        external_id=data["id"],
        category=data.get("category"),
        mode=data.get("mode"),
        duration_s=data.get("duration"),
        private=data.get("private", False),
        refused="Remakes are not counted" if data.get("remake") else None,
        fingerprint=data.get("fingerprint"),
        players=[
            ParsedPlayer(
                player_key=tracked_games.account_key(p["name"], p.get("region")),
                name=p["name"], team=p.get("team"), result=p.get("result"), stats=p.get("stats", {}),
                pick=p.get("pick"),
            )
            for p in data["players"]
        ],
    )


LABELS = {"7": {"label": "Seven"}, "8": {"label": "Eight", "tier": 8}}
LABEL_CALLS = []


def _demo_labels(kind, values):
    LABEL_CALLS.append((kind, set(values)))
    if "boom" in values:
        raise RuntimeError("a labels hook that fails")
    return {v: LABELS[v] for v in values if v in LABELS}


def _parse_steamy(data):
    return ParsedMatch(
        external_id=data["id"],
        players=[ParsedPlayer(player_key=p["steamid"], name=p["name"], stats={"kills": p["kills"]}) for p in data["players"]],
    )


DEMO = TrackedGame(
    key="demo", name="Demo Ships", identity="account", parse=_parse_demo,
    stats=(
        StatField("damage", max=1_000_000, record=True),
        StatField("frags", max=50, record=True),
        StatField("rating", max=10, kind="float", total=False),
    ),
    categories=("training", "random"), regions=("eu", "na"), max_players=8, sort="damage",
    labels=_demo_labels,
)
STEAMY = TrackedGame(key="steamy", name="Steamy Shooter", identity="steam", parse=_parse_steamy,
                     stats=(StatField("kills", max=200),))


@pytest.fixture(autouse=True)
def _games():
    tracked_games.register(DEMO)
    tracked_games.register(STEAMY)
    yield
    tracked_games.unregister("demo")
    tracked_games.unregister("steamy")


@pytest.fixture
def admin(client):
    make_user("boss", role="admin")
    return auth_header(login(client, "boss"))


def _member(client, name):
    make_user(name)
    return auth_header(login(client, name))


def _enable(client, admin, key="demo"):
    r = client.put(f"/api/settings/tracking_{key}_enabled", json={"value": "true"}, headers=admin)
    assert r.status_code == 200, r.text


def _account(client, headers, name, region="eu"):
    r = client.put("/api/tracking/accounts/demo", json={"name": name, "region": region}, headers=headers)
    assert r.status_code == 200, r.text


def _match(match_id="m1", players=None, **extra):
    return {"data": {"id": match_id, "category": "training", "players": players or [], **extra}}


def _p(name, region="eu", **kw):
    return {"name": name, "region": region, **kw}


def _lan_today(client, admin, db, *usernames):
    """A LAN running today with these members "in". The RSVPs go straight to
    the database: attendance is locked from an event's first day."""
    from event_utils import local_today

    start = local_today(db)
    event_id = client.post(
        "/api/events/",
        json={"title": "LAN", "start_date": start.isoformat(), "end_date": (start + timedelta(days=1)).isoformat()},
        headers=admin,
    ).json()["id"]
    for name in usernames:
        user_id = db.query(models.User.id).filter(models.User.username == name).scalar()
        db.add(models.EventRSVP(event_id=event_id, user_id=user_id, status="in",
                                arrival_date=start, departure_date=start + timedelta(days=1)))
    db.commit()
    return event_id


# ── The registry ─────────────────────────────────────────────────────────────

def test_the_registry_refuses_a_bad_entry():
    with pytest.raises(ValueError):
        tracked_games.register(TrackedGame(key="Bad Key", name="x", identity="steam", parse=_parse_steamy))
    with pytest.raises(ValueError):
        tracked_games.register(TrackedGame(key="games", name="x", identity="steam", parse=_parse_steamy))
    with pytest.raises(ValueError):
        tracked_games.register(TrackedGame(key="okay", name="x", identity="email", parse=_parse_steamy))
    with pytest.raises(ValueError):
        tracked_games.register(TrackedGame(key="okay", name="x", identity="steam", parse=_parse_steamy, sort="nope"))
    with pytest.raises(ValueError):  # a route word of router_tracking
        tracked_games.register(TrackedGame(key="wargaming", name="x", identity="steam", parse=_parse_steamy))
    for window in (-1, 3601, True):
        with pytest.raises(ValueError):
            tracked_games.register(TrackedGame(
                key="okay", name="x", identity="steam", parse=_parse_steamy, same_match_within_s=window,
            ))
    assert "okay" not in tracked_games.REGISTRY


def test_a_game_without_match_ids_needs_a_fingerprint_and_a_start_time():
    from datetime import datetime, timezone

    windowed = TrackedGame(key="okay", name="x", identity="steam", parse=_parse_steamy, same_match_within_s=60)
    bare = ParsedMatch(external_id="m", players=[ParsedPlayer(player_key="1", name="a")])
    with pytest.raises(tracked_games.CaptureError, match="fingerprint"):
        tracked_games.validate(windowed, bare)
    bare.fingerprint = "abc"
    with pytest.raises(tracked_games.CaptureError, match="start time"):
        tracked_games.validate(windowed, bare)
    bare.source_started_at = "11.11.2026 10:48:39"  # a parser must hand a datetime
    with pytest.raises(tracked_games.CaptureError, match="date and time"):
        tracked_games.validate(windowed, bare)
    # An aware time is brought to UTC, naive, to the second.
    bare.source_started_at = datetime(2026, 11, 11, 10, 48, 39, 512, tzinfo=timezone.utc)
    assert tracked_games.validate(windowed, bare).source_started_at == datetime(2026, 11, 11, 10, 48, 39)
    bare.fingerprint = "f" * 65
    with pytest.raises(tracked_games.CaptureError, match="too long"):
        tracked_games.validate(windowed, bare)
    assert tracked_games.windowed_external_id("abc", datetime(2026, 11, 11, 10, 48, 39)) == "abc:20261111104839"


def test_games_and_capture_status_list_the_registry_off_by_default(client, admin):
    games = {g["key"]: g for g in client.get("/api/tracking/games", headers=admin).json()}
    assert games["demo"]["enabled"] is False and games["demo"]["regions"] == ["eu", "na"]
    assert [s["key"] for s in games["demo"]["stats"]] == ["damage", "frags", "rating"]
    status = client.get("/api/tracking/capture-status", headers=admin).json()
    # The app's own games (World of Warships…) are listed too, off as well.
    assert status["lan_in_progress"] is False and not any(status["games"].values())
    assert {"demo", "steamy"} <= set(status["games"])
    _enable(client, admin)
    assert client.get("/api/tracking/capture-status", headers=admin).json()["games"]["demo"] is True


def test_public_config_says_whether_any_tracked_game_is_on(client, admin):
    """`tracking_enabled` opens the Games page to members when only a tracked
    game is on (App.tsx's GamesOnly, the navbar's Games link)."""
    bob = _member(client, "bob")

    def config():
        return client.get("/api/settings/public-config", headers=bob).json()["tracking_enabled"]

    assert config() is False
    _enable(client, admin, "steamy")
    assert config() is True
    r = client.put("/api/settings/tracking_steamy_enabled", json={"value": "false"}, headers=admin)
    assert r.status_code == 200
    assert config() is False


def test_public_config_has_no_tracking_while_the_registry_is_empty(client, admin, db):
    """The production registry is empty until roadmap 2.2: a leftover flag of
    a game that is no longer registered doesn't open anything."""
    _enable(client, admin)
    tracked_games.unregister("demo")
    tracked_games.unregister("steamy")
    try:
        assert client.get("/api/settings/public-config", headers=admin).json()["tracking_enabled"] is False
    finally:
        tracked_games.register(DEMO)
        tracked_games.register(STEAMY)


def test_only_registered_games_get_a_settable_flag(client, admin):
    assert client.put("/api/settings/tracking_nope_enabled", json={"value": "true"}, headers=admin).status_code == 400
    listed = {s["key"] for s in client.get("/api/settings/", headers=admin).json()}
    assert {"tracking_demo_enabled", "tracking_steamy_enabled"} <= listed


# ── Capture ──────────────────────────────────────────────────────────────────

def test_a_member_cannot_capture_while_the_game_is_off(client, admin):
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    r = client.post("/api/tracking/demo/matches", json=_match(players=[_p("Bob")]), headers=bob)
    assert r.status_code == 404
    assert client.post("/api/tracking/nope/matches", json=_match(), headers=bob).status_code == 404


def test_the_sender_needs_an_account_and_to_be_a_player(client, admin):
    _enable(client, admin)
    bob = _member(client, "bob")
    r = client.post("/api/tracking/demo/matches", json=_match(players=[_p("Bob")]), headers=bob)
    assert r.status_code == 400 and "account" in r.json()["detail"]
    _account(client, bob, "Bob")
    r = client.post("/api/tracking/demo/matches", json=_match(players=[_p("Alice")]), headers=bob)
    assert r.status_code == 403


def test_a_match_is_filed_under_the_lan_kept_once_and_every_sender_noted(client, admin, db):
    _enable(client, admin)
    bob, alice = _member(client, "bob"), _member(client, "alice")
    _account(client, bob, "Bob")
    _account(client, alice, "Alice")
    event_id = _lan_today(client, admin, db, "bob", "alice")
    players = [
        _p("Bob", team=0, result="win", stats={"damage": 85000, "frags": 2, "rating": 7.5, "unknown": 3}),
        _p("Alice", team=0, result="win", stats={"damage": 40000, "frags": 1}),
        _p("Stranger", team=1, result="loss", stats={"damage": 99999}),
    ]
    r = client.post("/api/tracking/demo/matches", json=_match(players=players, duration=1140), headers=bob)
    assert r.status_code == 201 and r.json()["created"] is True
    match_id = r.json()["match_id"]
    again = client.post("/api/tracking/demo/matches", json=_match(players=players), headers=alice)
    assert again.status_code == 200 and again.json() == {"match_id": match_id, "created": False}

    match = db.get(models.CapturedMatch, match_id)
    assert (match.event_id, match.category, match.duration_s, match.private) == (event_id, "training", 1140, False)
    assert sorted(p.player_name for p in match.players) == ["Alice", "Bob"]  # the stranger isn't stored
    bob_line = next(p for p in match.players if p.player_name == "Bob")
    alice_line = next(p for p in match.players if p.player_name == "Alice")
    assert bob_line.stats == {"damage": 85000, "frags": 2, "rating": 7.5}  # unknown stat dropped
    assert bob_line.player_key == "eu:bob"
    assert {s.user_id for s in match.submitters} == {bob_line.user_id, alice_line.user_id}


def test_outside_a_lan_a_match_counts_for_the_global_stats_only(client, admin, db):
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    r = client.post("/api/tracking/demo/matches", json=_match(players=[_p("Bob")]), headers=bob)
    assert db.get(models.CapturedMatch, r.json()["match_id"]).event_id is None


@pytest.mark.parametrize("bad, fragment", [
    ({"players": [_p("Bob", stats={"frags": 51})]}, "out of range"),
    ({"players": [_p("Bob", stats={"frags": -1})]}, "out of range"),
    ({"players": [_p("Bob", stats={"frags": 1.5})]}, "whole number"),
    ({"players": [_p("Bob", stats={"frags": True})]}, "number"),
    ({"players": [_p("Bob", stats={"damage": "lots"})]}, "number"),
    ({"players": [_p("Bob", result="victory")]}, "win, loss or draw"),
    ({"players": [_p("Bob", team=100)]}, "team"),
    ({"players": [_p("Bob"), _p("Bob")]}, "twice"),
    ({"players": [_p(f"P{i}") for i in range(9)]}, "at most 8"),
    ({"players": []}, "players"),
    ({"players": [_p("Bob")], "category": "ranked"}, "category"),
    ({"players": [_p("Bob")], "duration": 7 * 3600}, "duration"),
    ({"players": [_p("Bob")], "remake": True}, "Remakes"),
    ({"players": [_p("Bob")], "id": "x" * 129}, "too long"),
    ({"players": [_p("Bob", pick="x" * 65)]}, "pick is too long"),
    ({"players": [_p("Bob", pick=["x"])]}, "pick must be text"),
])
def test_a_payload_out_of_bounds_is_refused(client, admin, db, bad, fragment):
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    bad = dict(bad)
    body = _match(players=bad.pop("players"))
    body["data"].update(bad)
    r = client.post("/api/tracking/demo/matches", json=body, headers=bob)
    assert r.status_code == 422 and fragment in r.json()["detail"], r.text
    assert db.query(models.CapturedMatch).count() == 0


def test_a_parser_choking_on_garbage_is_a_422_not_a_500(client, admin):
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    assert client.post("/api/tracking/demo/matches", json={"data": "boom"}, headers=bob).status_code == 422
    assert client.post("/api/tracking/demo/matches", json={"data": {"nope": 1}}, headers=bob).status_code == 422


# ── Accounts and linking ─────────────────────────────────────────────────────

def test_an_account_is_checked_and_belongs_to_one_member(client, admin):
    bob, alice = _member(client, "bob"), _member(client, "alice")
    assert client.put("/api/tracking/accounts/demo", json={"name": "B", "region": "eu"}, headers=bob).status_code == 400
    assert client.put("/api/tracking/accounts/demo", json={"name": "Bob", "region": "asia"}, headers=bob).status_code == 400
    assert client.put("/api/tracking/accounts/steamy", json={"name": "Bob"}, headers=bob).status_code == 400
    _account(client, bob, "Bob")
    r = client.put("/api/tracking/accounts/demo", json={"name": "BOB", "region": "eu"}, headers=alice)
    assert r.status_code == 409  # case doesn't make it another account
    _account(client, alice, "Bob", region="na")  # the same name on another server is another account
    assert client.get("/api/tracking/accounts", headers=bob).json() == [
        {"game_key": "demo", "account_name": "Bob", "region": "eu"}
    ]


def test_a_private_match_keeps_unlinked_players_until_they_link(client, admin, db):
    _enable(client, admin)
    bob, carol = _member(client, "bob"), _member(client, "carol")
    _account(client, bob, "Bob")
    r = client.post(
        "/api/tracking/demo/matches",
        json=_match(players=[_p("Bob", result="win"), _p("Carol", result="loss")], private=True),
        headers=bob,
    )
    match = db.get(models.CapturedMatch, r.json()["match_id"])
    carol_line = next(p for p in match.players if p.player_name == "Carol")
    assert carol_line.user_id is None
    _account(client, carol, "carol")  # set later, in another case
    db.expire_all()
    carol_id = db.query(models.User.id).filter(models.User.username == "carol").scalar()
    assert db.get(models.CapturedMatchPlayer, carol_line.id).user_id == carol_id


def test_a_steam_game_recognises_the_steam_link(client, admin, db):
    _enable(client, admin, "steamy")
    bob = _member(client, "bob")
    body = {"data": {"id": "s1", "players": [{"steamid": "76561198000000001", "name": "bob", "kills": 12}]}}
    assert client.post("/api/tracking/steamy/matches", json=body, headers=bob).status_code == 400
    user = db.query(models.User).filter(models.User.username == "bob").one()
    user.steam_id = "76561198000000001"
    db.commit()
    r = client.post("/api/tracking/steamy/matches", json=body, headers=bob)
    assert r.status_code == 201
    assert db.get(models.CapturedMatch, r.json()["match_id"]).players[0].user_id == user.id


def test_linking_steam_hands_over_unclaimed_lines(client, admin, db):
    from router_tracking import link_players

    match = models.CapturedMatch(game_key="steamy", external_id="old", private=True)
    match.players.append(models.CapturedMatchPlayer(player_key="76561198000000002", player_name="dan", stats={}))
    db.add(match)
    make_user("dan")
    dan = db.query(models.User).filter(models.User.username == "dan").one()
    dan.steam_id = "76561198000000002"
    db.commit()
    link_players(db, dan)
    db.commit()
    db.expire_all()
    assert db.query(models.CapturedMatchPlayer).one().user_id == dan.id


# ── Stats and history ────────────────────────────────────────────────────────

def test_boards_records_and_win_rates(client, admin):
    _enable(client, admin)
    bob, alice = _member(client, "bob"), _member(client, "alice")
    _account(client, bob, "Bob")
    _account(client, alice, "Alice")
    games = [
        ("m1", "win", "loss", {"damage": 50000, "frags": 3, "rating": 8.0}, {"damage": 90000, "frags": 1}),
        ("m2", "win", "loss", {"damage": 20000, "frags": 1, "rating": 6.0}, {"damage": 80000, "frags": 0}),
        ("m3", "draw", "draw", {"damage": 10000, "frags": 0}, {"damage": 70000, "frags": 4}),
    ]
    for match_id, bob_result, alice_result, bob_stats, alice_stats in games:
        players = [_p("Bob", team=0, result=bob_result, stats=bob_stats),
                   _p("Alice", team=1, result=alice_result, stats=alice_stats)]
        assert client.post("/api/tracking/demo/matches", json=_match(match_id, players), headers=bob).status_code == 201

    stats = client.get("/api/tracking/demo/stats", headers=bob).json()
    assert stats["matches"] == 3
    boards = {p["username"]: p for p in stats["players"]}
    assert [p["username"] for p in stats["players"]] == ["alice", "bob"]  # sorted by total damage
    assert (boards["bob"]["wins"], boards["bob"]["losses"], boards["bob"]["draws"]) == (2, 0, 1)
    assert boards["bob"]["win_rate"] == pytest.approx(2 / 3)
    assert boards["bob"]["totals"] == {"damage": 80000, "frags": 4}  # rating isn't summed
    assert boards["bob"]["averages"]["rating"] == pytest.approx(7.0)  # over the 2 games that reported it
    records = {r["stat"]: (r["username"], r["value"]) for r in stats["records"]}
    assert records == {"damage": ("alice", 90000), "frags": ("alice", 4)}

    history = client.get("/api/tracking/demo/matches", headers=bob).json()
    assert [m["id"] for m in history] == sorted((m["id"] for m in history), reverse=True)
    assert {p["player_name"] for p in history[0]["players"]} == {"Bob", "Alice"}


def test_a_win_rate_needs_a_few_decided_games(client, admin):
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    client.post("/api/tracking/demo/matches", json=_match("m1", [_p("Bob", result="win")]), headers=bob)
    client.post("/api/tracking/demo/matches", json=_match("m2", [_p("Bob")]), headers=bob)  # result unknown
    board = client.get("/api/tracking/demo/stats", headers=bob).json()["players"][0]
    assert (board["games"], board["wins"], board["win_rate"]) == (2, 1, None)


def test_picks_are_stored_labelled_on_read_and_the_top_three_go_on_the_board(client, admin, db):
    """A member's most played picks, the more recent first on a tie; the
    game's labels hook names the ones it knows, once per request."""
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    # Bob plays 8 twice, then 7, 9, 6 once each: 6 is the latest of the singles.
    for i, pick in enumerate(["8", "7", "8", "9", "6"]):
        body = _match(f"m{i}", [_p("Bob", pick=pick), _p("Alice", pick="7")], private=True)
        assert client.post("/api/tracking/demo/matches", json=body, headers=bob).status_code == 201
    assert {p.pick for p in db.query(models.CapturedMatchPlayer).all()} == {"6", "7", "8", "9"}

    LABEL_CALLS.clear()
    board = client.get("/api/tracking/demo/stats", headers=bob).json()["players"][0]
    assert board["top_picks"] == [
        {"pick": "8", "games": 2, "info": {"label": "Eight", "tier": 8}},
        {"pick": "6", "games": 1, "info": None},
        {"pick": "9", "games": 1, "info": None},
    ]
    assert LABEL_CALLS == [("pick", {"8", "6", "9"})]

    LABEL_CALLS.clear()
    newest = client.get("/api/tracking/demo/matches", params={"limit": 1}, headers=bob).json()[0]
    lines = {p["player_name"]: (p["pick"], p["pick_info"]) for p in newest["players"]}
    assert lines == {"Bob": ("6", None), "Alice": ("7", {"label": "Seven"})}
    assert LABEL_CALLS == [("pick", {"6", "7"})]


def test_a_labels_hook_that_fails_costs_the_labels_not_the_page(client, admin):
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    body = _match("m1", [_p("Bob", pick="boom")])
    assert client.post("/api/tracking/demo/matches", json=body, headers=bob).status_code == 201
    stats = client.get("/api/tracking/demo/stats", headers=bob)
    assert stats.status_code == 200 and stats.json()["players"][0]["top_picks"] == [
        {"pick": "boom", "games": 1, "info": None}
    ]
    history = client.get("/api/tracking/demo/matches", headers=bob)
    assert history.status_code == 200 and history.json()[0]["players"][0]["pick_info"] is None


def test_only_an_admin_deletes_a_match_and_it_takes_its_lines(client, admin, db):
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    match_id = client.post("/api/tracking/demo/matches", json=_match(players=[_p("Bob")]), headers=bob).json()["match_id"]
    assert client.delete(f"/api/tracking/matches/{match_id}", headers=bob).status_code == 403
    assert client.delete(f"/api/tracking/matches/{match_id}", headers=admin).status_code == 200
    assert db.query(models.CapturedMatchPlayer).count() == 0
    assert db.query(models.CapturedMatchSubmitter).count() == 0


def test_the_match_list_comes_in_pages_newest_first(client, admin):
    _enable(client, admin)
    bob = _member(client, "bob")
    _account(client, bob, "Bob")
    for i in range(3):
        client.post("/api/tracking/demo/matches", json=_match(f"m{i}", [_p("Bob")]), headers=bob).raise_for_status()

    def ids(**params):
        r = client.get("/api/tracking/demo/matches", params=params, headers=bob)
        assert r.status_code == 200, r.text
        return [m["id"] for m in r.json()]

    everything = ids()
    assert len(everything) == 3
    assert ids(limit=2) == everything[:2]
    assert ids(limit=2, offset=2) == everything[2:]
    assert client.get("/api/tracking/demo/matches", params={"limit": 101}, headers=bob).status_code == 422
    assert client.get("/api/tracking/demo/matches", params={"limit": 0}, headers=bob).status_code == 422


# ── Rate limit ───────────────────────────────────────────────────────────────

@contextmanager
def _rate_limited():
    """The limiter is off for the suite (conftest); on here, from empty buckets."""
    limiter.reset()
    limiter.enabled = True
    try:
        yield
    finally:
        limiter.enabled = False
        limiter.reset()


def test_captures_are_limited_per_member_not_per_ip(client, admin):
    """Every test request comes from the same client address, like a LAN
    behind one public IP: one member over the limit leaves the others alone.
    The budget is one for all games."""
    _enable(client, admin)
    _enable(client, admin, "steamy")
    bob, alice = _member(client, "bob"), _member(client, "alice")
    _account(client, bob, "Bob")
    _account(client, alice, "Alice")
    players = [_p("Bob"), _p("Alice")]
    with _rate_limited():
        for _ in range(30):
            assert client.post("/api/tracking/demo/matches", json=_match(players=players), headers=bob).status_code in (200, 201)
        assert client.post("/api/tracking/demo/matches", json=_match(players=players), headers=bob).status_code == 429
        assert client.post("/api/tracking/steamy/matches", json=_match(players=[]), headers=bob).status_code == 429
        assert client.post("/api/tracking/demo/matches", json=_match(players=players), headers=alice).status_code == 200


# ── The migration matches the models ─────────────────────────────────────────

def test_migration_0044_creates_what_the_models_declare(monkeypatch):
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.remove(path)
    try:
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path}")
        monkeypatch.delenv("SKIP_MIGRATIONS", raising=False)
        from sqlalchemy import create_engine

        import db_migrate

        engine = create_engine(f"sqlite:///{path}")
        monkeypatch.setattr(db_migrate, "engine", engine)
        db_migrate.run_migrations()
        engine.dispose()  # Windows won't delete a file a pooled connection holds
        conn = sqlite3.connect(path)
        try:
            for table in ("captured_matches", "captured_match_players", "captured_match_submitters", "game_accounts"):
                migrated = {row[1] for row in conn.execute(f"PRAGMA table_info('{table}')")}
                declared = {c.name for c in models.Base.metadata.tables[table].columns}
                assert migrated == declared, table
        finally:
            conn.close()
    finally:
        if os.path.exists(path):
            os.remove(path)


# ── Second review of November 2026 (1.6.0-rc6): a game account can be freed ──

def test_a_deleted_member_frees_their_account(client, admin, db):
    bob, alice = _member(client, "bob"), _member(client, "alice")
    _account(client, bob, "Bob")
    bob_id = db.query(models.User).filter_by(username="bob").one().id
    assert client.delete(f"/api/users/{bob_id}", headers=admin).status_code == 200
    assert db.query(models.GameAccount).count() == 0
    _account(client, alice, "Bob")  # the name is free again


def test_an_admin_lists_and_frees_a_declared_account(client, admin, db):
    bob, alice = _member(client, "bob"), _member(client, "alice")
    _account(client, bob, "Alice")  # taken by mistake, or by someone else
    blocked = client.put("/api/tracking/accounts/demo", json={"name": "Alice", "region": "eu"}, headers=alice)
    assert blocked.status_code == 409
    assert client.get("/api/tracking/member-accounts", headers=alice).status_code == 403
    bob_id = db.query(models.User).filter_by(username="bob").one().id
    assert client.delete(f"/api/tracking/member-accounts/{bob_id}/demo", headers=alice).status_code == 403

    listed = client.get("/api/tracking/member-accounts", params={"game_key": "demo"}, headers=admin)
    assert listed.status_code == 200 and listed.json() == [
        {"user_id": bob_id, "username": "bob", "game_key": "demo", "account_name": "Alice", "region": "eu"}
    ]
    assert client.get("/api/tracking/member-accounts", params={"game_key": "steamy"}, headers=admin).json() == []

    assert client.delete(f"/api/tracking/member-accounts/{bob_id}/demo", headers=admin).status_code == 200
    assert client.delete(f"/api/tracking/member-accounts/{bob_id}/demo", headers=admin).status_code == 404
    audit = db.query(models.AuditLog).filter_by(action="game_account_removed").one()
    assert "Alice" in audit.details and "bob" in audit.details
    _account(client, alice, "Alice")
