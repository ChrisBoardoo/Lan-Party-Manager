import json
from datetime import date, timedelta

from conftest import auth_header, login, make_user
from models import (
    ActivityLog, AppSetting, EventFloorplan, EventFloorplanSeat, LanEvent, Match, Team, TeamMember, Tournament,
)


def _enable_feature(db, key: str, value: str = "true") -> None:
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))
    db.commit()


def test_match_ready_auto_push_and_manual_call_with_seats(client, db):
    admin = make_user("admin_org", role="admin")
    p1 = make_user("alice_p1")
    p2 = make_user("bob_p2")
    p3 = make_user("carol_p3")
    p4 = make_user("dave_p4")

    _enable_feature(db, "floorplan_enabled", "true")

    today = date.today()
    ev = LanEvent(title="Test LAN", start_date=today, end_date=today + timedelta(days=2), created_by=admin)
    db.add(ev)
    db.flush()

    layout = {
        "tables": [{"id": "t1", "label": "T1", "x": 1, "z": 1, "length_m": 4, "depth_m": 1, "rotation_deg": 0, "seats_front": 4, "seats_back": 0, "seats_left": 0, "seats_right": 0}],
        "markers": [],
    }
    db.add(EventFloorplan(event_id=ev.id, room_width_m=10.0, room_depth_m=10.0, layout_json=json.dumps(layout)))
    db.add(EventFloorplanSeat(event_id=ev.id, seat_key="t1:F1", seat_number=1, user_id=p1))
    db.add(EventFloorplanSeat(event_id=ev.id, seat_key="t1:F2", seat_number=2, user_id=p2))

    t = Tournament(
        game_name="CS2",
        bracket_type="single_elimination",
        event_type="team",
        organizer_id=admin,
        event_id=ev.id,
    )
    db.add(t)
    db.flush()

    teams = []
    for name, uid, uname in (("TeamA", p1, "alice_p1"), ("TeamB", p2, "bob_p2"), ("TeamC", p3, "carol_p3"), ("TeamD", p4, "dave_p4")):
        tm = Team(tournament_id=t.id, team_name=name)
        db.add(tm)
        db.flush()
        db.add(TeamMember(team_id=tm.id, player_name=uname, user_id=uid))
        teams.append(tm)
    db.commit()

    admin_hdrs = auth_header(login(client, "admin_org"))
    gen = client.post(f"/api/tournaments/{t.id}/generate-brackets", headers=admin_hdrs)
    assert gen.status_code == 200

    sf_matches = db.query(Match).filter(Match.tournament_id == t.id, Match.round_number == 1).all()
    assert len(sf_matches) == 2
    assert all(m.notified_ready_at is not None for m in sf_matches)

    final_match = db.query(Match).filter(Match.tournament_id == t.id, Match.round_number == 2).first()
    assert final_match is not None
    assert final_match.notified_ready_at is None

    ready_logs = db.query(ActivityLog).filter(ActivityLog.action == "match_ready").all()
    assert {r.recipient_user_id for r in ready_logs} == {p1, p2, p3, p4}
    assert any("#1" in (r.description or "") or "#2" in (r.description or "") for r in ready_logs)

    # Complete both semifinals -> advances winners into Final -> Final triggers auto-notification
    for m in sf_matches:
        res = client.put(
            f"/api/tournaments/{t.id}/matches/{m.id}/result",
            headers=admin_hdrs,
            json={"games": [{"winner": "a"}]},
        )
        assert res.status_code == 200

    db.refresh(final_match)
    assert final_match.team_a_id is not None and final_match.team_b_id is not None
    assert final_match.notified_ready_at is not None

    # Non-staff cannot manually call match
    p1_hdrs = auth_header(login(client, "alice_p1"))
    assert client.post(f"/api/tournaments/{t.id}/matches/{final_match.id}/call", headers=p1_hdrs).status_code == 403

    # Manual call sends again cleanly
    call_res = client.post(f"/api/tournaments/{t.id}/matches/{final_match.id}/call", headers=admin_hdrs)
    assert call_res.status_code == 200
    assert call_res.json()["notified"] == 2
