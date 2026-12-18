"""Tests for 1.9.0-rc2 backend features:
- Floorplan v2: custom monitor_config (1-2 monitors, inches, horizontal/vertical)
- Floorplan Templates: save, list, apply, delete
- Day-D Check-in: seat checked_in_at + Kiosk checkin_event + live checked_in_count
- Event Carpool & PC Trunk sharing: create, join, passenger & trunk limits, leave, delete
"""
from datetime import date, timedelta

from conftest import auth_header, login, make_user


def _admin(client) -> dict[str, str]:
    make_user("arch_boss", role="admin")
    return auth_header(login(client, "arch_boss"))


def _sample_floorplan() -> dict:
    return {
        "room_width_m": 10.0,
        "room_depth_m": 8.0,
        "room_height_m": 3.0,
        "seat_width_m": 0.9,
        "tables": [
            {
                "id": "t1",
                "label": "Table A",
                "x": 5.0,
                "z": 4.0,
                "length_m": 2.4,
                "depth_m": 0.9,
                "rotation_deg": 0,
                "seats_front": 2,
                "seats_back": 2,
                "seats_left": 0,
                "seats_right": 0,
            }
        ],
        "markers": [],
    }


def test_floorplan_monitors_templates_and_checkin(client):
    admin = _admin(client)
    make_user("gamer1")
    g1 = auth_header(login(client, "gamer1"))

    for flag in ("floorplan_enabled", "kiosk_enabled", "achievements_enabled"):
        assert client.put(f"/api/settings/{flag}", json={"value": "true"}, headers=admin).status_code == 200

    today = date.today()
    ev1 = client.post(
        "/api/events/",
        json={"title": "LAN One", "start_date": today.isoformat(), "end_date": (today + timedelta(days=2)).isoformat()},
        headers=admin,
    ).json()
    ev2 = client.post(
        "/api/events/",
        json={"title": "LAN Two", "start_date": (today + timedelta(days=30)).isoformat(), "end_date": (today + timedelta(days=32)).isoformat()},
        headers=admin,
    ).json()

    # Save floorplan on LAN One
    saved = client.put(f"/api/floorplan/event/{ev1['id']}", json=_sample_floorplan(), headers=admin)
    assert saved.status_code == 200
    assert saved.json()["total_seats"] == 4

    # Book seat with custom dual-monitor setup (27" horizontal + 24" vertical)
    cfg = {"monitors": [{"size_in": 27, "orientation": "horizontal"}, {"size_in": 24, "orientation": "vertical"}]}
    booked = client.post(
        f"/api/floorplan/event/{ev1['id']}/seats/t1:F1",
        json={"monitor_config": cfg},
        headers=g1,
    )
    assert booked.status_code == 200
    seat = booked.json()["seats"][0]
    assert seat["monitor_config"] == cfg
    assert seat["checked_in_at"] is None

    # Update monitors later via PATCH
    cfg2 = {"monitors": [{"size_in": 34, "orientation": "horizontal"}]}
    patched = client.patch(
        f"/api/floorplan/event/{ev1['id']}/seats/me/monitors",
        json=cfg2,
        headers=g1,
    )
    assert patched.status_code == 200
    assert patched.json()["seats"][0]["monitor_config"] == cfg2

    # Day-D check-in
    ci = client.post(f"/api/floorplan/event/{ev1['id']}/checkin", headers=g1)
    assert ci.status_code == 200
    assert ci.json()["checked_in_count"] == 1
    assert ci.json()["seats"][0]["checked_in_at"] is not None

    # Live summary reports checked_in_count
    live = client.get(f"/api/events/{ev1['id']}/live", headers=g1).json()
    assert live["checked_in_count"] == 1

    # Save floorplan as reusable template & apply to LAN Two
    tpl = client.post(
        "/api/floorplan/templates",
        json={"name": "Salle 80m2", "event_id": ev1["id"]},
        headers=admin,
    )
    assert tpl.status_code == 200
    tpl_id = tpl.json()["id"]
    assert tpl.json()["total_seats"] == 4

    applied = client.post(f"/api/floorplan/event/{ev2['id']}/apply-template/{tpl_id}", headers=admin)
    assert applied.status_code == 200
    assert applied.json()["configured"] is True
    assert applied.json()["total_seats"] == 4
    assert applied.json()["seats"] == []

    # Delete template
    assert client.delete(f"/api/floorplan/templates/{tpl_id}", headers=admin).status_code == 200


def test_carpool_create_join_trunk_capacity_and_event_delete(client):
    admin = _admin(client)
    make_user("driver1")
    make_user("rider1")
    make_user("rider2")
    d1 = auth_header(login(client, "driver1"))
    r1 = auth_header(login(client, "rider1"))
    r2 = auth_header(login(client, "rider2"))

    today = date.today()
    ev = client.post(
        "/api/events/",
        json={"title": "Carpool LAN", "start_date": today.isoformat(), "end_date": (today + timedelta(days=2)).isoformat()},
        headers=admin,
    ).json()

    # Off by default -> 404
    assert client.get(f"/api/carpool/event/{ev['id']}", headers=d1).status_code == 404

    assert client.put("/api/settings/carpool_enabled", json={"value": "true"}, headers=admin).status_code == 200

    rides = client.post(
        f"/api/carpool/event/{ev['id']}",
        json={"origin": "Lyon Part-Dieu", "departure_time": "Vendredi 17h30", "passenger_seats": 2, "trunk_slots": 1, "note": "Coffre Break"},
        headers=d1,
    )
    assert rides.status_code == 200
    ride_id = rides.json()[0]["id"]

    # Rider 1 joins with PC trunk
    j1 = client.post(f"/api/carpool/{ride_id}/join", json={"needs_trunk": True}, headers=r1)
    assert j1.status_code == 200
    assert j1.json()[0]["seats_taken"] == 1
    assert j1.json()[0]["trunk_taken"] == 1

    # Rider 2 tries with PC trunk -> 409 (trunk full)
    j2_fail = client.post(f"/api/carpool/{ride_id}/join", json={"needs_trunk": True}, headers=r2)
    assert j2_fail.status_code == 409

    # Rider 2 joins without trunk -> 200
    j2_ok = client.post(f"/api/carpool/{ride_id}/join", json={"needs_trunk": False}, headers=r2)
    assert j2_ok.status_code == 200
    assert j2_ok.json()[0]["seats_taken"] == 2

    # Rider 1 leaves
    left = client.delete(f"/api/carpool/{ride_id}/join", headers=r1)
    assert left.status_code == 200
    assert left.json()[0]["seats_taken"] == 1

    # Deleting the event cleanly cascades carpool & passengers without FK error
    assert client.delete(f"/api/events/{ev['id']}", headers=admin).status_code == 200
