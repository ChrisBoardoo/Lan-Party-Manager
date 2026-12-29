"""World of Warships tracking, level 1 (tracked_wows.py, roadmap 2.2).

Every battle file here is synthetic: invented nicknames and vehicle ids, in
the shape of a real tempArenaInfo.json (client 15.10: a random battle on
2026-11-11, a training room on 2026-11-14). Never paste a real capture in: it
holds strangers' nicknames and ids.
"""
from datetime import datetime

import pytest

import models
import tracked_games
import tracked_wows
import wargaming
from conftest import auth_header, login, make_user, run_concurrently
from tracked_games import CaptureError

BOB, ALICE, CAROL = (101, "Test_Bob"), (102, "Test_Alice"), (103, "Test_Carol")
STRANGER, FOE = (9001, "Rando_Unknown"), (9002, "Rando_Enemy")
SHIP_A, SHIP_B, SHIP_C = 4100000001, 4100000002, 4100000003
WHEN = "11.11.2026 10:48:39"


def _v(player, relation, ship=SHIP_A):
    return {"id": player[0], "name": player[1], "relation": relation, "shipId": ship}


def battle(*vehicles, group="pvp", game_type="RandomBattle", map_id=12, map_name="19_OC_prey",
           scenario="domination_3point", when=WHEN, **extra):
    """A tempArenaInfo.json, as the game writes it at battle start."""
    sender = next((v for v in vehicles if v.get("relation") == 0), {})
    data = {
        "matchGroup": group, "gameMode": 7, "clientVersionFromExe": "15,10,0,1", "mapDisplayName": map_name,
        "mapId": map_id, "mapName": f"spaces/{map_name}", "playersPerTeam": 12, "duration": 1200,
        "battleDuration": 1200, "name": "12x12", "scenario": scenario, "scenarioConfigId": 1, "playerID": 0,
        "vehicles": list(vehicles), "gameType": game_type, "dateTime": when, "playerName": sender.get("name"),
        "playerVehicle": "PXSD000-Testship", "teamsCount": 2, "weatherParams": {}, "mapBorder": None,
        "eventType": "", "filtersByShipConfigName": {}, "disabledShipClasses": [], "battleItemTrees": {},
        "gameTypeGameParamId": 1, "scenarioUiCategoryId": 0,
    }
    data.update(extra)
    return data


def bobs_random(when=WHEN):
    """Bob's file of a random battle: Bob and Alice in a division, a stranger
    on their side, one enemy."""
    return battle(_v(BOB, 0, SHIP_A), _v(ALICE, 1, SHIP_B), _v(STRANGER, 1, SHIP_C), _v(FOE, 2, SHIP_C), when=when)


def alices_random(when=WHEN):
    """The same battle in Alice's file: relations are hers."""
    return battle(_v(ALICE, 0, SHIP_B), _v(BOB, 1, SHIP_A), _v(STRANGER, 1, SHIP_C), _v(FOE, 2, SHIP_C), when=when)


def training_room(*vehicles, **extra):
    """A training room as the game wrote it on 2026-11-14: "pvp" and
    "RandomBattle" like a random battle, but no scenario config and a
    tournament scenario."""
    fields = {"map_id": 0, "map_name": "00_CO_ocean", "scenario": "domination_tournament_3point", "scenarioConfigId": 0}
    fields.update(extra)
    return battle(*vehicles, **fields)


BOT = (268369920, ":Riccardi:")


# ── The parser ───────────────────────────────────────────────────────────────

def test_a_random_battle_parses_into_a_match():
    match = tracked_games.validate(tracked_wows.WOWS, tracked_wows.parse(bobs_random()))
    assert (match.category, match.mode, match.map, match.duration_s, match.private) == (
        "random", "domination_3point", "19_OC_prey", None, False,
    )
    assert match.source_started_at == datetime(2026, 11, 11, 10, 48, 39)
    assert match.external_id == f"{match.fingerprint}:20261111104839"
    assert len(match.fingerprint) == 32
    players = {p.player_key: (p.name, p.team, p.pick, p.result, p.stats) for p in match.players}
    assert players == {
        "test_bob": ("Test_Bob", 0, str(SHIP_A), None, {}),
        "test_alice": ("Test_Alice", 0, str(SHIP_B), None, {}),
        "rando_unknown": ("Rando_Unknown", 0, str(SHIP_C), None, {}),
        "rando_enemy": ("Rando_Enemy", 1, str(SHIP_C), None, {}),
    }


def test_both_senders_compute_the_same_battle():
    """Alice's file says the opposite relations for nobody but herself: the
    fingerprint and the team numbers come out the same."""
    bob, alice = tracked_wows.parse(bobs_random()), tracked_wows.parse(alices_random())
    assert bob.fingerprint == alice.fingerprint and bob.external_id == alice.external_id
    assert {p.player_key: p.team for p in bob.players} == {p.player_key: p.team for p in alice.players}
    # Seen from the enemy's side, the teams are still numbered from the smallest id.
    enemy = tracked_wows.parse(battle(_v(BOB, 2), _v(ALICE, 2), _v(STRANGER, 2), _v(FOE, 0)))
    assert {p.player_key: p.team for p in enemy.players} == {p.player_key: p.team for p in bob.players}


def test_the_fingerprint_changes_with_the_battle():
    base = tracked_wows.parse(bobs_random()).fingerprint
    assert tracked_wows.parse(bobs_random(when="11.11.2026 11:30:00")).fingerprint == base  # time isn't in it
    assert tracked_wows.parse(battle(_v(BOB, 0), _v(ALICE, 1), _v(STRANGER, 1))).fingerprint != base
    for change in ({"map_id": 13}, {"scenario": "epicenter"}, {"group": "ranked"}, {"game_type": "RankedBattle"}):
        other = battle(_v(BOB, 0), _v(ALICE, 1), _v(STRANGER, 1), _v(FOE, 2), **change)
        assert tracked_wows.parse(other).fingerprint != base, change


@pytest.mark.parametrize("group, category", [
    ("pvp", "random"), ("ranked", "ranked"), ("pve", "coop"), ("pve_premium", "operation"),
    ("training", "training"), ("clan", "clan"), ("brawl", "brawl"), ("event", "event"), ("something_new", "other"),
])
def test_match_groups_become_categories_and_a_training_room_is_private(group, category):
    match = tracked_wows.parse(battle(_v(BOB, 0), group=group))
    assert match.category == category
    assert match.private is (category == "training")
    assert category in tracked_wows.CATEGORIES


def test_a_training_room_is_told_apart_from_a_random_battle():
    match = tracked_wows.parse(training_room(_v(BOB, 0), _v(ALICE, 2, SHIP_B)))
    assert (match.category, match.private, match.mode, match.map) == (
        "training", True, "domination_tournament_3point", "00_CO_ocean",
    )
    assert {p.player_key: p.team for p in match.players} == {"test_bob": 0, "test_alice": 1}


@pytest.mark.parametrize("change, category", [
    ({"scenarioConfigId": 151}, "random"),
    ({"scenario": "domination_3point"}, "random"),
    ({"scenarioConfigId": False}, "random"),
    ({"scenarioConfigId": None}, "random"),
    ({"scenarioConfigId": "0"}, "random"),
    ({"group": "ranked"}, "ranked"),
])
def test_one_sign_alone_doesnt_make_a_training_room(change, category):
    """A random battle taken for a training room would keep strangers."""
    match = tracked_wows.parse(training_room(_v(BOB, 0), **change))
    assert (match.category, match.private) == (category, False)


def test_bots_are_skipped():
    """A bot's nickname is wrapped in colons, and its id looks like anyone's."""
    match = tracked_wows.parse(training_room(_v(BOB, 0), _v(BOT, 2, SHIP_C), _v((9003, ":Kongo:"), 1, SHIP_C)))
    assert [p.player_key for p in match.players] == ["test_bob"]
    alone = tracked_wows.parse(training_room(_v(BOB, 0))).fingerprint
    assert match.fingerprint == alone  # nor in the fingerprint


def test_vehicles_without_an_id_are_skipped():
    match = tracked_wows.parse(battle(
        _v(BOB, 0), {"id": 0, "name": "Bot", "relation": 2, "shipId": SHIP_C},
        {"id": -5, "name": "Bot2", "relation": 2, "shipId": SHIP_C},
        {"id": None, "name": "Bot3", "relation": 2, "shipId": SHIP_C},
        {"id": "7", "name": "Bot4", "relation": 2, "shipId": SHIP_C},
        {"id": True, "name": "Bot5", "relation": 2, "shipId": SHIP_C},
    ))
    assert [p.player_key for p in match.players] == ["test_bob"]
    assert match.players[0].team == 0


@pytest.mark.parametrize("data, fragment", [
    ("not a battle", "object"),
    ([], "object"),
    (battle(), "no vehicles"),
    (battle(*[_v((i + 1, f"P{i}"), 1) for i in range(65)]), "at most 64"),
    (battle(_v(BOB, 0), group=None), "matchGroup"),
    (battle(_v(BOB, 0), group="pvp; drop"), "matchGroup"),
    (battle(_v(BOB, 0), map_name="x" * 65), "mapDisplayName"),
    (battle(_v(BOB, 0), scenario=12), "scenario"),
    (battle(_v(BOB, 0), map_id="12"), "mapId"),
    (battle(_v(BOB, 0), map_id=-1), "mapId"),
    (battle(_v(BOB, 0), when="2026-11-11 10:48:39"), "date"),
    (battle(_v(BOB, 0), when=None), "date"),
    (battle(_v(BOB, 0), "nope"), "vehicle 2"),
    (battle({"id": 101, "name": "", "relation": 0, "shipId": 1}), "name"),
    (battle({"id": 101, "name": "x" * 65, "relation": 0, "shipId": 1}), "name"),
    (battle({"id": 101, "name": "Bob", "relation": 3, "shipId": 1}), "relation"),
    (battle({"id": 101, "name": "Bob", "relation": 1.0, "shipId": 1}), "relation"),
    (battle({"id": 101, "name": "Bob", "relation": 0, "shipId": "big"}), "shipId"),
    (battle({"id": 101, "name": "Bob", "relation": 0, "shipId": 0}), "shipId"),
    (battle({"id": 0, "name": "Bot", "relation": 0, "shipId": 1}), "no player"),
])
def test_a_malformed_file_is_refused(data, fragment):
    with pytest.raises(CaptureError, match=fragment):
        tracked_wows.parse(data)


def test_a_ship_id_may_be_missing():
    match = tracked_wows.parse(battle({"id": 101, "name": "Test_Bob", "relation": 0}))
    assert match.players[0].pick is None


# ── Through the API ──────────────────────────────────────────────────────────

@pytest.fixture(autouse=True)
def _no_wargaming(monkeypatch):
    """No refresh thread, no network: an empty, unconfigured ship list."""
    monkeypatch.setattr(wargaming, "_state", wargaming._State())
    monkeypatch.setattr(wargaming, "_worker", None)
    monkeypatch.setattr(wargaming, "_spawn", lambda target: None)


@pytest.fixture
def admin(client):
    make_user("boss", role="admin")
    return auth_header(login(client, "boss"))


def _member(client, name):
    make_user(name)
    return auth_header(login(client, name))


def _on(client, admin):
    r = client.put("/api/settings/tracking_wows_enabled", json={"value": "true"}, headers=admin)
    assert r.status_code == 200, r.text


def _nick(client, headers, name):
    r = client.put("/api/tracking/accounts/wows", json={"name": name, "region": "eu"}, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["region"] is None  # the file doesn't say which server: none is kept
    return r


def _send(client, headers, data):
    return client.post("/api/tracking/wows/matches", json={"data": data}, headers=headers)


@pytest.fixture
def crew(client, admin):
    _on(client, admin)
    bob, alice = _member(client, "bob"), _member(client, "alice")
    _nick(client, bob, BOB[1])
    _nick(client, alice, ALICE[1])
    return bob, alice


def test_wows_is_registered_off_with_no_region(client, admin):
    games = {g["key"]: g for g in client.get("/api/tracking/games", headers=admin).json()}
    wows = games["wows"]
    assert (wows["name"], wows["enabled"], wows["identity"], wows["regions"], wows["sort"]) == (
        "World of Warships", False, "account", [], "games",
    )
    assert [s["key"] for s in wows["stats"]] == ["damage", "kills", "base_xp"]
    assert wows["categories"] == list(tracked_wows.CATEGORIES)
    bob = _member(client, "bob")
    _nick(client, bob, BOB[1])
    assert _send(client, bob, bobs_random()).status_code == 404  # off


@pytest.mark.parametrize("name", ["ab", "x" * 25, "Bob Smith", "Bob!"])
def test_a_nickname_is_checked(client, name):
    bob = _member(client, "bob")
    assert client.put("/api/tracking/accounts/wows", json={"name": name}, headers=bob).status_code == 400


def test_a_random_battle_keeps_the_members_and_never_the_strangers(client, crew, db):
    bob, _alice = crew
    r = _send(client, bob, bobs_random())
    assert r.status_code == 201 and r.json()["created"] is True
    match = db.get(models.CapturedMatch, r.json()["match_id"])
    assert (match.category, match.mode, match.map, match.private) == ("random", "domination_3point", "19_OC_prey", False)
    assert match.source_started_at == datetime(2026, 11, 11, 10, 48, 39) and len(match.fingerprint) == 32
    stored = {p.player_name: (p.team, p.pick, p.user_id is not None) for p in match.players}
    assert stored == {"Test_Bob": (0, str(SHIP_A), True), "Test_Alice": (0, str(SHIP_B), True)}
    # Nowhere in the database: the stranger and the enemy.
    names = {row.player_name for row in db.query(models.CapturedMatchPlayer).all()}
    assert not names & {STRANGER[1], FOE[1]}


def test_the_same_battle_from_a_second_member_40_seconds_off_is_kept_once(client, crew, db):
    bob, alice = crew
    first = _send(client, bob, bobs_random(when="11.11.2026 10:48:39"))
    second = _send(client, alice, alices_random(when="11.11.2026 10:49:19"))
    assert first.status_code == 201
    assert second.status_code == 200 and second.json() == {"match_id": first.json()["match_id"], "created": False}
    assert db.query(models.CapturedMatch).count() == 1
    match = db.get(models.CapturedMatch, first.json()["match_id"])
    assert {s.user_id for s in match.submitters} == {p.user_id for p in match.players}
    # The same member's retry: the same answer.
    assert _send(client, alice, alices_random(when="11.11.2026 10:49:19")).status_code == 200
    assert db.query(models.CapturedMatchSubmitter).count() == 2


def test_beyond_the_window_it_is_another_battle(client, crew, db):
    bob, _ = crew
    assert _send(client, bob, bobs_random(when="11.11.2026 10:48:39")).status_code == 201
    later = _send(client, bob, bobs_random(when="11.11.2026 10:51:40"))  # 181 s later: the next battle
    assert later.status_code == 201 and later.json()["created"] is True
    assert db.query(models.CapturedMatch).count() == 2
    # Within the window but with other players: another battle too.
    other = battle(_v(BOB, 0), _v(ALICE, 1), _v((9100, "Rando_Other"), 2), when="11.11.2026 10:48:50")
    assert _send(client, bob, other).status_code == 201
    assert db.query(models.CapturedMatch).count() == 3


def test_two_members_sending_the_same_battle_at_once_store_it_once(client, crew, db):
    """Their clocks differ, so their ids do too: the unique constraint can't
    catch the second insert, the write lock taken before the lookup does."""
    bob, alice = crew
    results = run_concurrently(
        lambda: _send(client, bob, bobs_random(when="11.11.2026 10:48:39")),
        lambda: _send(client, alice, alices_random(when="11.11.2026 10:48:45")),
    )
    assert sorted(r.status_code for r in results) == [200, 201]
    assert len({r.json()["match_id"] for r in results}) == 1
    assert db.query(models.CapturedMatch).count() == 1
    assert db.query(models.CapturedMatchSubmitter).count() == 2


def test_a_training_room_keeps_an_unlinked_member_until_they_set_their_nickname(client, crew, db):
    bob, _alice = crew
    room = training_room(_v(BOB, 0, SHIP_A), _v(CAROL, 2, SHIP_B), _v(BOT, 2, SHIP_C))
    r = _send(client, bob, room)
    assert r.status_code == 201
    match = db.get(models.CapturedMatch, r.json()["match_id"])
    assert (match.category, match.private) == ("training", True)
    assert {p.player_name for p in match.players} == {BOB[1], CAROL[1]}  # never the bot
    carol_line = next(p for p in match.players if p.player_name == CAROL[1])
    assert carol_line.user_id is None and carol_line.team == 1  # Bob (smallest id) holds team 0

    carol = _member(client, "carol")
    _nick(client, carol, "test_carol")  # case doesn't matter
    db.expire_all()
    carol_id = db.query(models.User.id).filter(models.User.username == "carol").scalar()
    assert db.get(models.CapturedMatchPlayer, carol_line.id).user_id == carol_id


def test_a_member_who_set_their_nickname_late_gets_their_own_line_back(client, crew, db):
    """In a random battle, Carol (no nickname yet) is a stranger when Bob's
    copy comes in, so her line is dropped. Her own app's copy, once she has
    set it, puts her line back — once, with the same team numbering."""
    bob, _alice = crew
    bobs = battle(_v(BOB, 0, SHIP_A), _v(CAROL, 1, SHIP_B), _v(FOE, 2, SHIP_C))
    first = _send(client, bob, bobs)
    assert first.status_code == 201
    match_id = first.json()["match_id"]
    assert {p.player_name for p in db.get(models.CapturedMatch, match_id).players} == {BOB[1]}

    carol = _member(client, "carol")
    _nick(client, carol, CAROL[1])
    carols = battle(_v(CAROL, 0, SHIP_B), _v(BOB, 1, SHIP_A), _v(FOE, 2, SHIP_C), when="11.11.2026 10:48:52")
    for _ in range(2):  # her retry adds nothing more
        r = _send(client, carol, carols)
        assert r.status_code == 200 and r.json() == {"match_id": match_id, "created": False}
    db.expire_all()
    carol_id = db.query(models.User.id).filter(models.User.username == "carol").scalar()
    lines = {p.player_name: (p.user_id, p.team, p.pick) for p in db.get(models.CapturedMatch, match_id).players}
    bob_id = db.query(models.User.id).filter(models.User.username == "bob").scalar()
    assert lines == {BOB[1]: (bob_id, 0, str(SHIP_A)), CAROL[1]: (carol_id, 0, str(SHIP_B))}
    assert FOE[1] not in {row.player_name for row in db.query(models.CapturedMatchPlayer).all()}


def test_the_sender_must_be_in_the_battle_and_have_a_nickname(client, admin):
    _on(client, admin)
    dan = _member(client, "dan")
    assert _send(client, dan, bobs_random()).status_code == 400
    _nick(client, dan, "Test_Dan")
    assert _send(client, dan, bobs_random()).status_code == 403
    assert _send(client, dan, {"vehicles": "nope"}).status_code == 422


def test_ships_show_by_name_when_the_list_knows_them(client, crew):
    """The Wargaming list is in memory (wargaming.py); an unknown ship still
    shows, as its id, and the board lists each member's most sailed ships."""
    bob, _ = crew
    wargaming._state.ships = {str(SHIP_A): {"label": "Testship", "tier": 8, "class": "Destroyer", "nation": "japan"}}
    assert _send(client, bob, bobs_random(when="11.11.2026 10:00:00")).status_code == 201
    assert _send(client, bob, bobs_random(when="11.11.2026 10:30:00")).status_code == 201

    history = client.get("/api/tracking/wows/matches", headers=bob).json()
    lines = {p["player_name"]: (p["pick"], p["pick_info"]) for p in history[0]["players"]}
    assert lines == {
        "Test_Bob": (str(SHIP_A), {"label": "Testship", "tier": 8, "class": "Destroyer", "nation": "japan"}),
        "Test_Alice": (str(SHIP_B), None),
    }
    stats = client.get("/api/tracking/wows/stats", headers=bob).json()
    boards = {p["username"]: p for p in stats["players"]}
    assert stats["matches"] == 2 and stats["records"] == []
    assert (boards["bob"]["games"], boards["bob"]["win_rate"]) == (2, None)
    assert boards["bob"]["top_picks"] == [{"pick": str(SHIP_A), "games": 2, "info": {
        "label": "Testship", "tier": 8, "class": "Destroyer", "nation": "japan",
    }}]
    assert boards["alice"]["top_picks"] == [{"pick": str(SHIP_B), "games": 2, "info": None}]


def test_p2_4_caps_private_unlinked_rows_skips_them_in_stats_and_allows_admin_purge(client, admin, crew, db, monkeypatch):
    """P2-4: private match unlinked rows are capped; /stats reads only linked
    rows without calling _matches(); admins can purge a member's captures."""
    import router_tracking

    bob, _alice = crew
    strangers = [_v((5000 + i, f"Stranger_{i}"), 2, SHIP_C) for i in range(30)]
    room = training_room(_v(BOB, 0, SHIP_A), *strangers)
    r = _send(client, bob, room)
    assert r.status_code == 201
    match = db.get(models.CapturedMatch, r.json()["match_id"])
    unlinked = [p for p in match.players if p.user_id is None]
    assert len(unlinked) == router_tracking.MAX_PRIVATE_UNLINKED
    assert any(p.player_name == BOB[1] and p.user_id is not None for p in match.players)

    # /stats must never load full ORM matches with unlinked rows via _matches.
    monkeypatch.setattr(router_tracking, "_matches", lambda *a, **kw: (_ for _ in ()).throw(AssertionError("_matches called")))
    stats = client.get("/api/tracking/wows/stats", headers=bob).json()
    assert stats["matches"] == 1
    assert [p["username"] for p in stats["players"]] == ["bob"]

    # Non-admin cannot purge; admin can purge and it writes an audit entry.
    bob_id = db.query(models.User.id).filter(models.User.username == "bob").scalar()
    assert client.delete(f"/api/tracking/members/{bob_id}/matches", headers=bob).status_code == 403
    purged = client.delete(f"/api/tracking/members/{bob_id}/matches?game_key=wows", headers=admin)
    assert purged.status_code == 200 and purged.json() == {"deleted": 1}
    assert db.query(models.CapturedMatch).count() == 0
    assert db.query(models.CapturedMatchPlayer).count() == 0
    audit = db.query(models.AuditLog).filter(models.AuditLog.action == "tracked_matches_purged").first()
    assert audit is not None


def test_wows_level2_manual_result_and_stats_patch(client, admin, crew, db):
    bob, alice = crew
    res = _send(client, bob, bobs_random())
    assert res.status_code == 201
    match_id = res.json()["match_id"]

    bob_id = db.query(models.User.id).filter(models.User.username == "bob").scalar()
    alice_id = db.query(models.User.id).filter(models.User.username == "alice").scalar()

    # Alice cannot overwrite Bob's line
    assert client.patch(
        f"/api/tracking/wows/matches/{match_id}/players/{bob_id}",
        json={"result": "win", "stats": {"damage": 92500, "kills": 3}},
        headers=alice,
    ).status_code == 403

    # Out-of-range damage is refused
    assert client.patch(
        f"/api/tracking/wows/matches/{match_id}/players/{bob_id}",
        json={"result": "win", "stats": {"damage": 9_999_999, "kills": 1}},
        headers=bob,
    ).status_code == 422

    # Bob saves his own battle result + damage + kills + base_xp
    upd = client.patch(
        f"/api/tracking/wows/matches/{match_id}/players/{bob_id}",
        json={"result": "win", "stats": {"damage": 92500, "kills": 3, "base_xp": 2140}},
        headers=bob,
    )
    assert upd.status_code == 200, upd.text
    by_uid = {p["user_id"]: p for p in upd.json()["players"]}
    assert by_uid[bob_id]["result"] == "win"
    assert by_uid[bob_id]["stats"] == {"damage": 92500, "kills": 3, "base_xp": 2140}

    # Admin can update Alice's line
    upd_alice = client.patch(
        f"/api/tracking/wows/matches/{match_id}/players/{alice_id}",
        json={"result": "win", "stats": {"damage": 64000, "kills": 1, "base_xp": 1520}},
        headers=admin,
    )
    assert upd_alice.status_code == 200

    # Boards and records now expose damage, kills, base_xp, wins
    stats = client.get("/api/tracking/wows/stats", headers=bob).json()
    boards = {p["username"]: p for p in stats["players"]}
    assert boards["bob"]["wins"] == 1
    assert boards["bob"]["totals"] == {"damage": 92500, "kills": 3}
    assert boards["bob"]["averages"]["base_xp"] == 2140
    records = {r["stat"]: (r["username"], r["value"]) for r in stats["records"]}
    assert records == {"damage": ("bob", 92500), "kills": ("bob", 3), "base_xp": ("bob", 2140)}


def test_wows_level2_wargaming_api_auto_enrichment_delta(client, admin, crew, db, monkeypatch):
    import httpx
    from urllib.parse import parse_qs

    bob, _alice = crew
    res = _send(client, bob, bobs_random())
    assert res.status_code == 201
    match_id = res.json()["match_id"]
    match = db.get(models.CapturedMatch, match_id)
    bob_row = next(p for p in match.players if p.player_name == BOB[1])
    alice_row = next(p for p in match.players if p.player_name == ALICE[1])

    # Configure Wargaming key in DB
    wargaming.store(db, "0123456789abcdef0123456789abcdef", "eu")
    db.commit()

    # Pure delta helper edge cases
    c0 = wargaming.ShipCounters(battles=10, wins=5, losses=5, draws=0, damage_dealt=500_000, frags=12, xp=120_000)
    assert wargaming.compute_battle_delta(c0, c0) is None
    c_win = wargaming.ShipCounters(battles=11, wins=6, losses=5, draws=0, damage_dealt=584_200, frags=15, xp=121_845)
    assert wargaming.compute_battle_delta(c0, c_win) == ("win", 84_200, 3, 1_845)
    c_two = wargaming.ShipCounters(battles=12, wins=7, losses=5, draws=0, damage_dealt=650_000, frags=17, xp=123_500)
    assert wargaming.compute_battle_delta(c0, c_two) is None

    # Mock WG HTTP transport: Bob public (battles 10 -> 10 -> 11), Alice hidden profile
    bob_polls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        if request.url.path == wargaming.ACCOUNT_LIST_PATH:
            return httpx.Response(200, json={
                "status": "ok",
                "meta": {"count": 2},
                "data": [
                    {"account_id": 500000101, "nickname": BOB[1]},
                    {"account_id": 500000102, "nickname": ALICE[1]},
                ],
            })
        if request.url.path == wargaming.SHIP_STATS_PATH:
            aid = int(form["account_id"])
            if aid == 500000102:
                return httpx.Response(200, json={"status": "ok", "meta": {"hidden": [500000102]}, "data": {"500000102": None}})
            bob_polls["n"] += 1
            if bob_polls["n"] <= 2:
                # Poll 1 = before snapshot, Poll 2 = battle still in progress
                pvp = {"battles": 10, "wins": 5, "losses": 5, "draws": 0, "damage_dealt": 500_000, "frags": 12, "xp": 120_000}
            else:
                # Poll 3 = battle ended!
                pvp = {"battles": 11, "wins": 6, "losses": 5, "draws": 0, "damage_dealt": 584_200, "frags": 15, "xp": 121_845}
            return httpx.Response(200, json={"status": "ok", "meta": {"count": 1}, "data": {"500000101": [{"ship_id": SHIP_A, "pvp": pvp}]}})
        raise AssertionError(f"Unexpected URL: {request.url}")

    wargaming._account_cache.clear()
    monkeypatch.setattr(wargaming, "new_client", lambda: httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(wargaming, "_sleep", lambda _s: None)

    wargaming._enrich_battle(
        match_id,
        "random",
        [(bob_row.id, BOB[1], str(SHIP_A)), (alice_row.id, ALICE[1], str(SHIP_B))],
        poll_s=0.0,
        max_polls=4,
    )

    db.expire_all()
    bob_fresh = db.get(models.CapturedMatchPlayer, bob_row.id)
    alice_fresh = db.get(models.CapturedMatchPlayer, alice_row.id)
    assert bob_fresh.result == "win"
    assert bob_fresh.stats == {"damage": 84_200, "kills": 3, "base_xp": 1_845}
    # Alice's profile was private, yet she was on Bob's team -> outcome propagated without fabricating damage/kills
    assert alice_fresh.result == "win"
    assert not alice_fresh.stats


