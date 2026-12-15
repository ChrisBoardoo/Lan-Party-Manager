"""Tests for Interactive 3D Floorplan & Seat Booking (1.7.0 Lot 3)."""
from datetime import date

import models
from tests.conftest import auth_header, login, make_user


def _enable_floorplan(db, enabled=True):
    row = db.query(models.AppSetting).filter(models.AppSetting.key == "floorplan_enabled").first()
    if row:
        row.value = "true" if enabled else "false"
    else:
        db.add(models.AppSetting(key="floorplan_enabled", value="true" if enabled else "false"))
    db.commit()


def _make_event(db, admin_id: int, title="C'estLaLAN #1", start=date(2027, 3, 10), end=date(2027, 3, 14)):
    ev = models.LanEvent(title=title, start_date=start, end_date=end, created_by=admin_id)
    db.add(ev)
    db.commit()
    return ev.id


SAMPLE_LAYOUT = {
    "room_width_m": 8.5,
    "room_depth_m": 6.0,
    "room_height_m": 2.8,
    "seat_width_m": 0.85,
    "tables": [
        {
            "id": "t1",
            "label": "Îlot A",
            "x": 3.0,
            "z": 3.0,
            "length_m": 2.4,
            "depth_m": 1.2,
            "rotation_deg": 0,
            "seats_front": 3,
            "seats_back": 3,
        },
    ],
    "markers": [
        {
            "id": "m1",
            "kind": "switch",
            "label": "Switch 24p",
            "x": 0.6,
            "z": 0.6,
            "width_m": 0.5,
            "depth_m": 0.3,
            "rotation_deg": 0,
        },
    ],
}


def test_floorplan_default_off_returns_404(client, db):
    admin_id = make_user("admin", role="admin")
    eid = _make_event(db, admin_id)
    tok = login(client, "admin")
    assert client.get(f"/api/floorplan/event/{eid}", headers=auth_header(tok)).status_code == 404


def test_floorplan_crud_seat_booking_conflicts_pruning_and_copy(client, db):
    admin_id = make_user("admin", role="admin")
    u1_id = make_user("alice")
    u2_id = make_user("bob")
    eid1 = _make_event(db, admin_id, title="LAN #1")
    eid2 = _make_event(db, admin_id, title="LAN #2", start=date(2027, 10, 10), end=date(2027, 10, 14))
    _enable_floorplan(db, True)

    tok_admin = login(client, "admin")
    tok_alice = login(client, "alice")
    tok_bob = login(client, "bob")

    # Regular member cannot save layout
    assert client.put(
        f"/api/floorplan/event/{eid1}", json=SAMPLE_LAYOUT, headers=auth_header(tok_alice)
    ).status_code == 403

    # Admin saves layout (6 seats total: t1:F1..F3, t1:B1..B3)
    saved = client.put(f"/api/floorplan/event/{eid1}", json=SAMPLE_LAYOUT, headers=auth_header(tok_admin))
    assert saved.status_code == 200
    body = saved.json()
    assert body["configured"] is True
    assert body["total_seats"] == 6
    assert body["room_width_m"] == 8.5

    # Alice books t1:F1 (seat #1)
    b1 = client.post(f"/api/floorplan/event/{eid1}/seats/t1:F1", headers=auth_header(tok_alice))
    assert b1.status_code == 200
    assert len(b1.json()["seats"]) == 1
    assert b1.json()["seats"][0]["username"] == "alice"
    assert b1.json()["seats"][0]["seat_number"] == 1

    # Bob cannot steal Alice's seat (409)
    assert client.post(f"/api/floorplan/event/{eid1}/seats/t1:F1", headers=auth_header(tok_bob)).status_code == 409

    # Bob books t1:B3 (seat #6)
    b2 = client.post(f"/api/floorplan/event/{eid1}/seats/t1:B3", headers=auth_header(tok_bob))
    assert b2.status_code == 200
    assert len(b2.json()["seats"]) == 2

    # Alice moves to t1:F2 (replaces her previous seat, still 2 seats total)
    b3 = client.post(f"/api/floorplan/event/{eid1}/seats/t1:F2", headers=auth_header(tok_alice))
    assert b3.status_code == 200
    alice_seat = next(s for s in b3.json()["seats"] if s["user_id"] == u1_id)
    assert alice_seat["seat_key"] == "t1:F2"
    assert alice_seat["seat_number"] == 2

    # Admin shrinks table to 2 front + 0 back -> Bob's t1:B3 is pruned cleanly, Alice stays
    shrunk = {
        **SAMPLE_LAYOUT,
        "tables": [{**SAMPLE_LAYOUT["tables"][0], "seats_front": 2, "seats_back": 0}],
    }
    res_shrunk = client.put(f"/api/floorplan/event/{eid1}", json=shrunk, headers=auth_header(tok_admin))
    assert res_shrunk.status_code == 200
    assert res_shrunk.json()["total_seats"] == 2
    assert [s["user_id"] for s in res_shrunk.json()["seats"]] == [u1_id]

    # Admin assigns Bob to t1:F1
    assign = client.put(
        f"/api/floorplan/event/{eid1}/seats/t1:F1/assign",
        json={"user_id": u2_id},
        headers=auth_header(tok_admin),
    )
    assert assign.status_code == 200
    assert len(assign.json()["seats"]) == 2

    # Alice releases her own seat
    rel = client.delete(f"/api/floorplan/event/{eid1}/seats/me", headers=auth_header(tok_alice))
    assert rel.status_code == 200
    assert [s["user_id"] for s in rel.json()["seats"]] == [u2_id]

    # Copy layout to LAN #2 (layout cloned, no bookings copied)
    cp = client.post(f"/api/floorplan/event/{eid2}/copy-from/{eid1}", headers=auth_header(tok_admin))
    assert cp.status_code == 200
    assert cp.json()["configured"] is True
    assert cp.json()["total_seats"] == 2
    assert cp.json()["seats"] == []


def test_kiosk_match_includes_player_seat_numbers(client, db):
    admin_id = make_user("admin", role="admin")
    p1 = make_user("player1")
    p2 = make_user("player2")
    eid = _make_event(db, admin_id)
    _enable_floorplan(db, True)
    for k, v in (("kiosk_enabled", "true"), ("kiosk_token", "kiosk-seat-tok")):
        db.add(models.AppSetting(key=k, value=v))
    db.commit()

    tok_admin = login(client, "admin")
    tok_p1 = login(client, "player1")
    tok_p2 = login(client, "player2")

    assert client.put(f"/api/floorplan/event/{eid}", json=SAMPLE_LAYOUT, headers=auth_header(tok_admin)).status_code == 200
    assert client.post(f"/api/floorplan/event/{eid}/seats/t1:F1", headers=auth_header(tok_p1)).status_code == 200
    assert client.post(f"/api/floorplan/event/{eid}/seats/t1:B2", headers=auth_header(tok_p2)).status_code == 200

    # Create a live match between player1 and player2
    t = models.Tournament(event_id=eid, game_name="CS2", bracket_type="single_elimination", status="in_progress", organizer_id=admin_id)
    db.add(t)
    db.flush()
    ta = models.Team(tournament_id=t.id, team_name="Tilt")
    tb = models.Team(tournament_id=t.id, team_name="Pixel")
    db.add_all([ta, tb])
    db.flush()
    db.add_all([
        models.TeamMember(team_id=ta.id, user_id=p1, player_name="player1"),
        models.TeamMember(team_id=tb.id, user_id=p2, player_name="player2"),
    ])
    db.add(models.Match(tournament_id=t.id, round="final", round_number=1, match_number=1, team_a_id=ta.id, team_b_id=tb.id, status="in_progress", best_of=1))
    db.commit()

    ks = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": "kiosk-seat-tok"})
    assert ks.status_code == 200
    m = ks.json()["matches"][0]
    assert m["seats_a"] == [1]
    assert m["seats_b"] == [5]


def test_floorplan_four_sided_seats_and_marker_elevation(client, db):
    admin_id = make_user("admin", role="admin")
    p1 = make_user("endseat")
    eid = _make_event(db, admin_id)
    _enable_floorplan(db, True)
    tok_admin = login(client, "admin")
    tok_p1 = login(client, "endseat")

    layout = {
        "room_width_m": 8.0,
        "room_depth_m": 6.0,
        "room_height_m": 2.8,
        "seat_width_m": 0.85,
        "tables": [
            {
                "id": "t1",
                "label": "Table 4 côtés",
                "x": 4.0,
                "z": 3.0,
                "length_m": 2.4,
                "depth_m": 1.2,
                "rotation_deg": 15,
                "seats_front": 2,
                "seats_back": 2,
                "seats_left": 1,
                "seats_right": 1,
            },
        ],
        "markers": [
            {
                "id": "w1",
                "kind": "window",
                "label": "Baie vitrée",
                "x": 4.0,
                "z": 0.09,
                "width_m": 2.2,
                "depth_m": 0.18,
                "height_m": 1.35,
                "elevation_m": 0.95,
                "rotation_deg": 0,
            },
            {
                "id": "vp1",
                "kind": "projector",
                "label": "VP Table",
                "x": 4.0,
                "z": 3.0,
                "width_m": 0.42,
                "depth_m": 0.36,
                "height_m": 0.18,
                "elevation_m": 0.76,
                "rotation_deg": 180,
            },
        ],
    }
    res = client.put(f"/api/floorplan/event/{eid}", json=layout, headers=auth_header(tok_admin))
    assert res.status_code == 200
    body = res.json()
    assert body["total_seats"] == 6
    assert body["markers"][0]["elevation_m"] == 0.95
    assert body["markers"][1]["elevation_m"] == 0.76

    # Book a table-end seat (t1:L1 = seat #5)
    bk = client.post(f"/api/floorplan/event/{eid}/seats/t1:L1", headers=auth_header(tok_p1))
    assert bk.status_code == 200
    assert bk.json()["seats"][0]["seat_number"] == 5
    assert bk.json()["seats"][0]["seat_key"] == "t1:L1"


def test_architect_role_permissions_and_400m2_catalog(client, db):
    admin_id = make_user("admin", role="admin")
    arch_id = make_user("lecorbusier")
    member_id = make_user("player")
    eid1 = _make_event(db, admin_id, "LAN 400m²")
    eid2 = _make_event(db, admin_id, "LAN Clone")
    _enable_floorplan(db, True)
    tok_admin = login(client, "admin")
    tok_arch = login(client, "lecorbusier")
    tok_member = login(client, "player")

    # Non-admin cannot self-grant architect flag.
    self_grant = client.put(f"/api/users/{arch_id}", json={"is_architect": True}, headers=auth_header(tok_arch))
    assert self_grant.status_code == 403

    # Admin grants architect flag; audited.
    granted = client.put(f"/api/users/{arch_id}", json={"is_architect": True}, headers=auth_header(tok_admin))
    assert granted.status_code == 200
    assert granted.json()["is_architect"] is True

    # Regular member still cannot edit floorplan.
    layout_400 = {
        "room_width_m": 25.0,
        "room_depth_m": 16.0,
        "room_height_m": 6.5,
        "seat_width_m": 0.85,
        "tables": [
            {
                "id": f"t{i}",
                "label": f"Table {i}",
                "x": 3.0 + (i % 6) * 3.5,
                "z": 3.0 + (i // 6) * 3.0,
                "length_m": 2.0,
                "depth_m": 1.0,
                "rotation_deg": 0,
                "seats_front": 2,
                "seats_back": 2,
            }
            for i in range(1, 13)
        ],
        "markers": [
            {"id": "m1", "kind": "stage", "label": "Scène", "x": 12.5, "z": 1.5, "width_m": 8.0, "depth_m": 3.0, "height_m": 0.8, "elevation_m": 0.0, "rotation_deg": 0},
            {"id": "m2", "kind": "tv", "label": "TV 75\"", "x": 24.8, "z": 8.0, "width_m": 1.66, "depth_m": 0.12, "height_m": 0.93, "elevation_m": 1.1, "size_inches": 75, "rotation_deg": 270},
            {"id": "m3", "kind": "double_window", "label": "Baie Sud", "x": 12.5, "z": 15.9, "width_m": 3.2, "depth_m": 0.18, "height_m": 2.15, "elevation_m": 0.0, "rotation_deg": 0},
            {"id": "m4", "kind": "rack", "label": "Baie 19\"", "x": 1.0, "z": 1.0, "width_m": 0.6, "depth_m": 0.8, "height_m": 1.9, "elevation_m": 0.0, "rotation_deg": 0},
            {"id": "m5", "kind": "chair", "label": "Chaise", "x": 5.0, "z": 13.0, "width_m": 0.55, "depth_m": 0.55, "height_m": 0.9, "elevation_m": 0.0, "rotation_deg": 0},
            {"id": "m6", "kind": "coffee_table", "label": "Table basse", "x": 6.5, "z": 13.0, "width_m": 1.0, "depth_m": 0.6, "height_m": 0.45, "elevation_m": 0.0, "rotation_deg": 0},
            {"id": "m7", "kind": "wall", "label": "Cloison", "x": 20.0, "z": 12.0, "width_m": 5.0, "depth_m": 0.18, "height_m": 2.8, "elevation_m": 0.0, "rotation_deg": 90},
        ],
    }
    forbidden = client.put(f"/api/floorplan/event/{eid1}", json=layout_400, headers=auth_header(tok_member))
    assert forbidden.status_code == 403

    # Architect CAN save, assign seats, and clone to another LAN!
    saved = client.put(f"/api/floorplan/event/{eid1}", json=layout_400, headers=auth_header(tok_arch))
    assert saved.status_code == 200
    assert saved.json()["total_seats"] == 48
    assert saved.json()["markers"][1]["size_inches"] == 75

    assigned = client.put(
        f"/api/floorplan/event/{eid1}/seats/t1:F1/assign",
        json={"user_id": member_id},
        headers=auth_header(tok_arch),
    )
    assert assigned.status_code == 200
    assert assigned.json()["seats"][0]["user_id"] == member_id

    cloned = client.post(f"/api/floorplan/event/{eid2}/copy-from/{eid1}", headers=auth_header(tok_arch))
    assert cloned.status_code == 200
    assert cloned.json()["total_seats"] == 48
