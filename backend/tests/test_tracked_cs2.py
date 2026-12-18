"""Counter-Strike 2 tracking via Valve GSI (tracked_cs2.py, roadmap 1.8.0)."""
from datetime import datetime

import pytest

import models
import tracked_cs2
import tracked_games
from conftest import auth_header, login, make_user
from tracked_games import CaptureError

STEAM_BOB = "76561198000000101"
STEAM_ALICE = "76561198000000102"
STEAM_CAROL = "76561198000000103"
STEAM_FOE = "76561198000000999"
TS = 1_765_536_000  # 2025-12-12 10:40:00 UTC


def _player(name, team="CT", kills=18, deaths=12, assists=4, mvps=3, score=46):
    return {
        "name": name,
        "team": team,
        "match_stats": {
            "kills": kills,
            "assists": assists,
            "deaths": deaths,
            "mvps": mvps,
            "score": score,
        },
    }


def _gsi(
    *,
    phase="gameover",
    mode="competitive",
    map_name="de_mirage",
    ct_score=13,
    t_score=9,
    timestamp=TS,
    provider_steamid=STEAM_BOB,
    allplayers=None,
    player=None,
    appid=730,
):
    payload = {
        "provider": {
            "name": "Counter-Strike 2",
            "appid": appid,
            "version": 14000,
            "steamid": provider_steamid,
            "timestamp": timestamp,
        },
        "map": {
            "mode": mode,
            "name": map_name,
            "phase": phase,
            "round": ct_score + t_score,
            "team_ct": {"score": ct_score},
            "team_t": {"score": t_score},
        },
    }
    if allplayers is not None:
        payload["allplayers"] = allplayers
    if player is not None:
        payload["player"] = player
    return payload


def _comp_allplayers():
    return {
        STEAM_BOB: _player("Bob", "CT", kills=22, deaths=11, assists=5, mvps=4, score=58),
        STEAM_ALICE: _player("Alice", "CT", kills=16, deaths=12, assists=6, mvps=2, score=42),
        STEAM_FOE: _player("EnemyAce", "T", kills=19, deaths=15, assists=2, mvps=3, score=44),
        "BOT Gabe": _player("Gabe", "T", kills=2, deaths=18, assists=1, mvps=0, score=6),
    }


# ── Parser unit tests ────────────────────────────────────────────────────────

def test_parse_competitive_gameover_with_allplayers_skips_bots():
    match = tracked_games.validate(
        tracked_cs2.CS2,
        tracked_cs2.parse(_gsi(allplayers=_comp_allplayers())),
    )
    assert match.category == "competitive"
    assert match.mode == "competitive"
    assert match.map == "de_mirage"
    assert match.source_started_at == datetime(2025, 12, 12, 10, 40, 0)
    assert len(match.fingerprint) == 32
    assert match.external_id == f"{match.fingerprint}:20251212104000"

    by_id = {p.player_key: p for p in match.players}
    assert set(by_id) == {STEAM_BOB, STEAM_ALICE, STEAM_FOE}
    assert by_id[STEAM_BOB].team == 0
    assert by_id[STEAM_BOB].result == "win"
    assert by_id[STEAM_BOB].stats == {
        "kills": 22, "deaths": 11, "assists": 5, "mvps": 4, "score": 58, "kda": 2.4545,
    }
    assert by_id[STEAM_FOE].team == 1
    assert by_id[STEAM_FOE].result == "loss"


def test_parse_draw_and_deathmatch_results():
    draw = tracked_cs2.parse(_gsi(ct_score=12, t_score=12, allplayers=_comp_allplayers()))
    assert all(p.result == "draw" for p in draw.players)

    dm = tracked_cs2.parse(_gsi(mode="deathmatch", ct_score=0, t_score=0, allplayers=_comp_allplayers()))
    assert dm.category == "deathmatch"
    assert all(p.result is None for p in dm.players)


def test_parse_single_player_fallback_and_spectator_protection():
    solo = tracked_cs2.parse(_gsi(
        mode="scrimcomp2v2",
        map_name="workshop/123456/de_overpass",
        ct_score=4,
        t_score=9,
        provider_steamid=STEAM_BOB,
        player={"steamid": STEAM_BOB, **_player("Bob", "CT", kills=10, deaths=0, assists=2, mvps=1, score=24)},
    ))
    assert solo.category == "scrimcomp2v2"
    assert solo.map == "de_overpass"
    assert solo.players[0].result == "loss"
    # Zero deaths divides safely by 1
    assert solo.players[0].stats["kda"] == 12.0

    # When alive/dead spectating another player without allplayers, refuse rather than stealing their stats.
    with pytest.raises(CaptureError, match="spectated"):
        tracked_cs2.parse(_gsi(
            provider_steamid=STEAM_BOB,
            player={"steamid": STEAM_CAROL, **_player("Carol", "CT")},
        ))


@pytest.mark.parametrize("bad,fragment", [
    ("not-an-object", "object"),
    (_gsi(phase="live", allplayers=_comp_allplayers()), "not over"),
    (_gsi(appid=570, allplayers=_comp_allplayers()), "Counter-Strike 2"),
    (_gsi(timestamp=100, allplayers=_comp_allplayers()), "timestamp"),
    (_gsi(map_name="", allplayers=_comp_allplayers()), "map"),
    (_gsi(allplayers={"BOT 1": _player("Bot")}), "no players"),
])
def test_invalid_or_unfinished_gsi_rejected(bad, fragment):
    with pytest.raises(CaptureError, match=fragment):
        tracked_cs2.parse(bad)


# ── API integration tests ────────────────────────────────────────────────────

def _admin(client):
    make_user("admin", role="admin")
    return auth_header(login(client, "admin"))


def _member_with_steam(client, db, username, steam_id):
    uid = make_user(username)
    db.get(models.User, uid).steam_id = steam_id
    db.commit()
    return auth_header(login(client, username))


def _enable_cs2(client, admin_headers):
    r = client.put("/api/settings/tracking_cs2_enabled", json={"value": "true"}, headers=admin_headers)
    assert r.status_code == 200, r.text


def test_cs2_registered_off_by_default_and_requires_opt_in(client, db):
    admin_h = _admin(client)
    games = {g["key"]: g for g in client.get("/api/tracking/games", headers=admin_h).json()}
    cs2 = games["cs2"]
    assert cs2["name"] == "Counter-Strike 2"
    assert cs2["enabled"] is False
    assert cs2["identity"] == "steam"
    assert cs2["sort"] == "kills"
    assert [s["key"] for s in cs2["stats"]] == ["kills", "deaths", "assists", "mvps", "score", "kda"]

    bob_h = _member_with_steam(client, db, "bob", STEAM_BOB)
    r = client.post("/api/tracking/cs2/matches", json={"data": _gsi(allplayers=_comp_allplayers())}, headers=bob_h)
    assert r.status_code == 404


def test_cs2_submit_deduplicates_within_window_and_builds_stats(client, db):
    admin_h = _admin(client)
    _enable_cs2(client, admin_h)
    bob_h = _member_with_steam(client, db, "bob", STEAM_BOB)
    alice_h = _member_with_steam(client, db, "alice", STEAM_ALICE)

    # Bob sends first
    r1 = client.post(
        "/api/tracking/cs2/matches",
        json={"data": _gsi(provider_steamid=STEAM_BOB, timestamp=TS, allplayers=_comp_allplayers())},
        headers=bob_h,
    )
    assert r1.status_code == 201, r1.text
    assert r1.json()["created"] is True

    # Alice sends 35s later (clock skew) with the same match -> deduplicated
    r2 = client.post(
        "/api/tracking/cs2/matches",
        json={"data": _gsi(provider_steamid=STEAM_ALICE, timestamp=TS + 35, allplayers=_comp_allplayers())},
        headers=alice_h,
    )
    assert r2.status_code == 200, r2.text
    assert r2.json() == {"match_id": r1.json()["match_id"], "created": False}

    # Only Bob and Alice are stored (STEAM_FOE has no LPM user and bots were dropped)
    match = db.get(models.CapturedMatch, r1.json()["match_id"])
    assert len(match.players) == 2
    assert {p.player_key for p in match.players} == {STEAM_BOB, STEAM_ALICE}

    # Leaderboard endpoint reflects kills sort & stats
    stats_res = client.get("/api/tracking/cs2/stats", headers=bob_h)
    assert stats_res.status_code == 200, stats_res.text
    body = stats_res.json()
    assert body["matches"] == 1
    assert [p["username"] for p in body["players"]] == ["bob", "alice"]
    assert body["players"][0]["totals"]["kills"] == 22
    assert body["players"][0]["averages"]["kda"] == pytest.approx(2.4545)
