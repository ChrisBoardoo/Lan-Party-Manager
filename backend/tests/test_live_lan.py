"""LIVE LAN mode + 1-tap player live status (1.8.0-rc2 Jalon 3)."""
from datetime import date, datetime, timedelta

from conftest import auth_header, login, make_user
import models


def _enable(client, admin, *keys: str) -> None:
    for k in keys:
        client.put(f"/api/settings/{k}", json={"value": "true"}, headers=admin).raise_for_status()


def test_live_status_validation_expiry_and_achievement(client, db):
    make_user("boss", role="admin")
    alice_id = make_user("alice", role="user")
    h_boss = auth_header(login(client, "boss"))
    h_alice = auth_header(login(client, "alice"))
    _enable(client, h_boss, "achievements_enabled")

    today = date.today()
    client.post(
        "/api/events/",
        json={"title": "Live Weekend", "start_date": today.isoformat(), "end_date": (today + timedelta(days=1)).isoformat()},
        headers=h_boss,
    ).raise_for_status()

    # Unknown status rejected
    assert client.put("/api/presence/status", json={"status": "dancing"}, headers=h_alice).status_code == 422

    # Valid status sets note, expiry and unlocks #93 live_lan_status
    r = client.put("/api/presence/status", json={"status": "gaming", "note": "Counter-Strike 2"}, headers=h_alice)
    assert r.status_code == 200
    assert r.json()["live_status"] == "gaming"
    assert r.json()["live_status_note"] == "Counter-Strike 2"
    assert client.get("/api/auth/me", headers=h_alice).json()["live_status"] == "gaming"
    assert db.query(models.UserAchievement).filter_by(user_id=alice_id, code="live_lan_status").first() is not None

    # Expired live_status_until is masked automatically by UserOut / UserPublic
    u = db.query(models.User).filter(models.User.id == alice_id).first()
    u.live_status_until = datetime.utcnow() - timedelta(minutes=1)
    db.commit()
    me = client.get("/api/auth/me", headers=h_alice).json()
    assert me["live_status"] is None
    assert me["live_status_note"] is None

    # Explicit null clears immediately
    client.put("/api/presence/status", json={"status": "available"}, headers=h_alice).raise_for_status()
    cleared = client.put("/api/presence/status", json={"status": None}, headers=h_alice)
    assert cleared.status_code == 200
    assert cleared.json()["live_status"] is None


def test_event_live_summary_and_floorplan_seat_status(client, db):
    make_user("boss", role="admin")
    alice_id = make_user("alice", role="user")
    h_boss = auth_header(login(client, "boss"))
    h_alice = auth_header(login(client, "alice"))
    _enable(client, h_boss, "floorplan_enabled", "meals_enabled")

    today = date.today()
    ev = client.post(
        "/api/events/",
        json={"title": "Live LAN", "start_date": today.isoformat(), "end_date": (today + timedelta(days=2)).isoformat()},
        headers=h_boss,
    ).json()
    client.put(
        f"/api/events/{ev['id']}/rsvps/{alice_id}",
        json={"status": "in", "arrival_date": today.isoformat(), "departure_date": (today + timedelta(days=2)).isoformat()},
        headers=h_boss,
    ).raise_for_status()

    client.put("/api/presence/status", json={"status": "available"}, headers=h_alice).raise_for_status()
    client.put(
        f"/api/floorplan/event/{ev['id']}",
        json={
            "room_width_m": 8, "room_depth_m": 6, "room_height_m": 2.8, "seat_width_m": 0.85,
            "tables": [{"id": "t1", "label": "T1", "x": 2, "z": 2, "length_m": 2, "depth_m": 0.8, "rotation_deg": 0, "seats_front": 2, "seats_back": 0}],
            "markers": [],
        },
        headers=h_boss,
    ).raise_for_status()
    client.post(f"/api/floorplan/event/{ev['id']}/seats/t1:F1", headers=h_alice).raise_for_status()

    client.post(
        f"/api/meals/event/{ev['id']}",
        json={"meal_date": today.isoformat(), "slot": "dinner", "title": "Raclette", "chef_user_id": alice_id},
        headers=h_boss,
    ).raise_for_status()

    live = client.get(f"/api/events/{ev['id']}/live", headers=h_alice)
    assert live.status_code == 200, live.text
    body = live.json()
    assert body["is_live"] is True
    assert body["my_seat_number"] == 1
    assert body["upcoming_meals"][0]["title"] == "Raclette"
    assert any(c["user_id"] == alice_id and c["live_status"] == "available" for c in body["crew_statuses"])

    fp = client.get(f"/api/floorplan/event/{ev['id']}", headers=h_alice).json()
    assert fp["seats"][0]["live_status"] == "available"
