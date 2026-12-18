from datetime import date, timedelta

from conftest import auth_header, login, make_user
from models import AppSetting, LanEvent
from tournament_stats import winning_team_id
import xp


def _create_and_seed_tournament(client, hdrs, payload: dict, team_names: list[str], players: list[int] | None = None):
    res = client.post("/api/tournaments/", headers=hdrs, json=payload)
    assert res.status_code == 201, res.text
    t = res.json()
    for idx, name in enumerate(team_names):
        members = [{"player_name": f"P{idx}"}]
        if players and idx < len(players):
            members = [{"player_name": name, "user_id": players[idx]}]
        tm_res = client.post(
            f"/api/tournaments/{t['id']}/teams",
            headers=hdrs,
            json={"team_name": name, "seed": idx + 1, "members": members},
        )
        assert tm_res.status_code == 201, tm_res.text
    gen = client.post(f"/api/tournaments/{t['id']}/generate-brackets", headers=hdrs)
    assert gen.status_code == 200, gen.text
    return client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()


def test_single_elimination_with_third_place_match(client):
    make_user("org_se", role="admin")
    hdrs = auth_header(login(client, "org_se"))
    t = _create_and_seed_tournament(
        client,
        hdrs,
        {"game_name": "Valorant", "bracket_type": "single_elimination", "event_type": "team", "third_place_match": True},
        ["T1", "T2", "T3", "T4"],
    )
    semis = [m for m in t["matches"] if m["round"] == "semifinal"]
    assert len(semis) == 2
    bronze = next(m for m in t["matches"] if m["stage"] == "third_place")
    final = next(m for m in t["matches"] if m["round"] == "final" and m["stage"] == "main")

    for sm in semis:
        assert client.put(f"/api/tournaments/{t['id']}/matches/{sm['id']}/result", headers=hdrs, json={"games": [{"winner": "a"}]}).status_code == 200

    after = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
    b2 = next(m for m in after["matches"] if m["id"] == bronze["id"])
    f2 = next(m for m in after["matches"] if m["id"] == final["id"])
    assert {b2["team_a_id"], b2["team_b_id"]} == {semis[0]["team_b_id"], semis[1]["team_b_id"]}
    assert {f2["team_a_id"], f2["team_b_id"]} == {semis[0]["team_a_id"], semis[1]["team_a_id"]}

    client.put(f"/api/tournaments/{t['id']}/matches/{bronze['id']}/result", headers=hdrs, json={"games": [{"winner": "a"}]})
    client.put(f"/api/tournaments/{t['id']}/matches/{final['id']}/result", headers=hdrs, json={"games": [{"winner": "a"}]})
    done = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
    assert done["status"] == "completed"


def test_groups_then_knockout_auto_advances_to_playoffs(client):
    make_user("org_gk", role="admin")
    hdrs = auth_header(login(client, "org_gk"))
    t = _create_and_seed_tournament(
        client,
        hdrs,
        {"game_name": "Rocket League", "bracket_type": "groups_then_knockout", "event_type": "team", "group_count": 2, "third_place_match": True},
        ["A", "B", "C", "D", "E", "F"],
    )
    group_matches = [m for m in t["matches"] if m["stage"] == "group"]
    ko_semis = [m for m in t["matches"] if m["stage"] == "knockout" and m["round"] == "semifinal"]
    assert len(group_matches) == 6  # 2 groups * 3 teams = 3 matches each
    assert len(ko_semis) == 2

    for gm in group_matches:
        assert client.put(f"/api/tournaments/{t['id']}/matches/{gm['id']}/result", headers=hdrs, json={"games": [{"winner": "a"}]}).status_code == 200

    after = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
    ko_after = [m for m in after["matches"] if m["stage"] == "knockout" and m["round"] == "semifinal"]
    assert all(m["team_a_id"] is not None and m["team_b_id"] is not None for m in ko_after)


def test_double_elimination_with_bracket_reset(client):
    make_user("org_de", role="admin")
    hdrs = auth_header(login(client, "org_de"))
    t = _create_and_seed_tournament(
        client,
        hdrs,
        {"game_name": "Street Fighter 6", "bracket_type": "double_elimination", "event_type": "individual", "max_team_size": 1, "allow_bracket_reset": True},
        ["P1", "P2", "P3", "P4"],
    )
    # Play WB R1, WB Final, LB R1, LB Final until GF is ready
    while True:
        cur = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
        gf = next(m for m in cur["matches"] if m["stage"] == "grand_final")
        if gf["team_a_id"] and gf["team_b_id"] and gf["status"] == "pending":
            break
        ready = [m for m in cur["matches"] if m["stage"] != "grand_final" and m["status"] == "pending" and m["team_a_id"] and m["team_b_id"]]
        assert ready, "Double elim stalled before Grand Final"
        for m in ready:
            assert client.put(f"/api/tournaments/{t['id']}/matches/{m['id']}/result", headers=hdrs, json={"games": [{"winner": "a"}]}).status_code == 200

    # Loser Bracket champ (team_b) wins 1st GF -> spawns grand_final_reset!
    assert client.put(f"/api/tournaments/{t['id']}/matches/{gf['id']}/result", headers=hdrs, json={"games": [{"winner": "b"}]}).status_code == 200
    mid = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
    assert mid["status"] == "grand_final_reset"
    reset_m = next(m for m in mid["matches"] if m["stage"] == "grand_final_reset")
    assert reset_m["team_b_id"] == gf["team_b_id"]

    # Play reset match -> tournament completes with reset winner
    assert client.put(f"/api/tournaments/{t['id']}/matches/{reset_m['id']}/result", headers=hdrs, json={"games": [{"winner": "b"}]}).status_code == 200
    done = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
    assert done["status"] == "completed"


def test_swiss_dynamic_pairings_no_rematch_and_buchholz(client):
    make_user("org_sw", role="admin")
    hdrs = auth_header(login(client, "org_sw"))
    t = _create_and_seed_tournament(
        client,
        hdrs,
        {"game_name": "CS2", "bracket_type": "swiss", "event_type": "team", "swiss_rounds": 3, "allow_draws": True},
        ["S1", "S2", "S3", "S4", "S5", "S6"],
    )
    seen_pairs: set[tuple[int, int]] = set()
    for r in (1, 2, 3):
        cur = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
        rm = [m for m in cur["matches"] if m["round_number"] == r]
        assert len(rm) == 3
        for m in rm:
            pair = (min(m["team_a_id"], m["team_b_id"]), max(m["team_a_id"], m["team_b_id"]))
            assert pair not in seen_pairs
            seen_pairs.add(pair)
            assert client.put(f"/api/tournaments/{t['id']}/matches/{m['id']}/result", headers=hdrs, json={"games": [{"winner": "a"}]}).status_code == 200

    done = client.get(f"/api/tournaments/{t['id']}", headers=hdrs).json()
    assert done["status"] == "completed"
    standings = client.get(f"/api/tournaments/{t['id']}/standings", headers=hdrs).json()
    assert len(standings) == 6
    assert any(s["buchholz"] > 0 for s in standings)


def test_ffa_points_grand_prix_standings_and_xp(client, db):
    admin_id = make_user("org_ffa", role="admin")
    u1 = make_user("ffa_u1")
    u2 = make_user("ffa_u2")
    u3 = make_user("ffa_u3")
    u4 = make_user("ffa_u4")

    for k in ("xp_enabled", "achievements_enabled"):
        db.add(AppSetting(key=k, value="true"))
    today = date.today()
    ev = LanEvent(title="GP LAN", start_date=today, end_date=today + timedelta(days=2), created_by=admin_id)
    db.add(ev)
    db.commit()

    hdrs = auth_header(login(client, "org_ffa"))
    t = _create_and_seed_tournament(
        client,
        hdrs,
        {"game_name": "Mario Kart 8", "bracket_type": "ffa_points", "event_type": "individual", "max_team_size": 1, "ffa_rounds": 2, "event_id": ev.id},
        ["u1", "u2", "u3", "u4"],
        players=[u1, u2, u3, u4],
    )
    assert t["status"] == "ffa_active"
    team_ids = [tm["id"] for tm in t["teams"]]

    r1 = client.post(
        f"/api/tournaments/{t['id']}/ffa/rounds/1",
        headers=hdrs,
        json={
            "entries": [
                {"team_id": team_ids[0], "placement": 1, "points": 15},
                {"team_id": team_ids[1], "placement": 2, "points": 12},
                {"team_id": team_ids[2], "placement": 3, "points": 10},
                {"team_id": team_ids[3], "placement": 4, "points": 8},
            ]
        },
    )
    assert r1.status_code == 200
    assert r1.json()["status"] == "ffa_active"

    r2 = client.post(
        f"/api/tournaments/{t['id']}/ffa/rounds/2",
        headers=hdrs,
        json={
            "entries": [
                {"team_id": team_ids[0], "placement": 1, "points": 15},
                {"team_id": team_ids[1], "placement": 2, "points": 12},
                {"team_id": team_ids[2], "placement": 3, "points": 10},
                {"team_id": team_ids[3], "placement": 4, "points": 8},
            ]
        },
    )
    assert r2.status_code == 200
    assert r2.json()["status"] == "completed"

    standings = client.get(f"/api/tournaments/{t['id']}/standings", headers=hdrs).json()
    assert standings[0]["team_id"] == team_ids[0]
    assert standings[0]["points"] == 30

    from models import Tournament
    t_orm = db.query(Tournament).filter(Tournament.id == t["id"]).first()
    assert winning_team_id(t_orm) == team_ids[0]

    xp.invalidate_ledger()
    u1_xp = xp.user_xp(db, u1)
    assert any(line.code == "tournament_win" and line.xp == xp.TOURNAMENT_WIN_XP for line in u1_xp.breakdown)
