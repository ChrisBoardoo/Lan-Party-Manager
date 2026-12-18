"""Tests for 1.9.0-rc3 backend features:
- Floorplan 55"/65" monitor cap
- Jalon 3.1: H2H Rivalries & Nemesis / Souffre-douleur
- Jalon 3.2: Rotating community Weekly Challenge
- Jalon 3.3: Post-WAN Warmup auto-recap + manual trigger
- Jalon 3.4: Opt-in Sunday evening Weekly Digest (with ALL feature flags ON)
"""
from datetime import date, datetime, timedelta

from database import SessionLocal
from models import (
    AppSetting,
    CapturedMatch,
    CapturedMatchPlayer,
    ChatMessage,
    Duel,
    LanEvent,
    LolMatch,
    LolMatchPlayer,
    Match,
    Team,
    TeamMember,
    Tournament,
    User,
    WarmUpRSVP,
    WarmUpSession,
    WeeklyChallengeClaim,
)
import digest
import mailer
import router_warmups
import weekly_challenge
from conftest import auth_header, login, make_user


ALL_RC3_FLAGS = [
    "xp_enabled",
    "cards_enabled",
    "achievements_enabled",
    "warmups_enabled",
    "floorplan_enabled",
    "planning_enabled",
    "craving_chat_enabled",
    "duels_enabled",
    "minigames_enabled",
    "weekly_challenge_enabled",
    "weekly_digest_enabled",
]


def _hdrs(client, username: str) -> dict[str, str]:
    return auth_header(login(client, username))


def _set_flag(key: str, value: str) -> None:
    db = SessionLocal()
    try:
        row = db.query(AppSetting).filter(AppSetting.key == key).first()
        if row:
            row.value = value
        else:
            db.add(AppSetting(key=key, value=value))
        db.commit()
    finally:
        db.close()


def _enable_all_flags() -> None:
    for k in ALL_RC3_FLAGS:
        _set_flag(k, "true")


def _create_event(created_by: int, title: str = "LAN RC3", days_ahead: int = 10) -> int:
    db = SessionLocal()
    try:
        start = date.today() + timedelta(days=days_ahead)
        ev = LanEvent(
            title=title,
            start_date=start,
            end_date=start + timedelta(days=2),
            created_by=created_by,
        )
        db.add(ev)
        db.commit()
        db.refresh(ev)
        return ev.id
    finally:
        db.close()


def test_floorplan_accepts_55_and_65_inch_monitors(client):
    _set_flag("floorplan_enabled", "true")
    admin_id = make_user("fp_admin_rc3", role="admin")
    ev_id = _create_event(admin_id, "LAN 55 OLED")

    res = client.put(
        f"/api/floorplan/event/{ev_id}",
        headers=_hdrs(client, "fp_admin_rc3"),
        json={
            "room_width_m": 8.0,
            "room_depth_m": 6.0,
            "room_height_m": 2.8,
            "seat_width_m": 1.2,
            "tables": [
                {
                    "id": "t1",
                    "label": "Table OLED",
                    "x": 4.0,
                    "z": 3.0,
                    "length_m": 2.4,
                    "depth_m": 0.9,
                    "rotation_deg": 0,
                    "seats_front": 2,
                    "seats_back": 0,
                }
            ],
            "markers": [],
        },
    )
    assert res.status_code == 200, res.text

    res = client.post(
        f"/api/floorplan/event/{ev_id}/seats/t1:F1",
        headers=_hdrs(client, "fp_admin_rc3"),
        json={"monitor_config": {"monitors": [{"size_in": 55, "orientation": "horizontal"}]}},
    )
    assert res.status_code == 200, res.text
    seats = res.json()["seats"]
    assert seats[0]["monitor_config"]["monitors"][0]["size_in"] == 55

    bad = client.post(
        f"/api/floorplan/event/{ev_id}/seats/t1:F1",
        headers=_hdrs(client, "fp_admin_rc3"),
        json={"monitor_config": {"monitors": [{"size_in": 70, "orientation": "horizontal"}]}},
    )
    assert bad.status_code == 422


def test_rivalries_h2h_and_nemesis(client):
    alice_id = make_user("rivalry_alice")
    bob_id = make_user("rivalry_bob")          # Alice's nemesis (Alice loses 3, wins 0)
    charlie_id = make_user("rivalry_charlie")  # Alice's punching bag (Alice wins 3, loses 0)

    db = SessionLocal()
    try:
        # 1. Tournament matches: Bob beats Alice; Alice beats Charlie
        t = Tournament(game_name="CS2", organizer_id=alice_id, status="completed")
        db.add(t)
        db.flush()
        ta = Team(tournament_id=t.id, team_name="Team A")
        tb = Team(tournament_id=t.id, team_name="Team B")
        tc = Team(tournament_id=t.id, team_name="Team C")
        db.add_all([ta, tb, tc])
        db.flush()
        db.add_all([
            TeamMember(team_id=ta.id, player_name="rivalry_alice", user_id=alice_id),
            TeamMember(team_id=tb.id, player_name="rivalry_bob", user_id=bob_id),
            TeamMember(team_id=tc.id, player_name="rivalry_charlie", user_id=charlie_id),
        ])
        db.add_all([
            Match(
                tournament_id=t.id,
                round="R1",
                team_a_id=ta.id,
                team_b_id=tb.id,
                winner_id=tb.id,
                status="completed",
            ),
            Match(
                tournament_id=t.id,
                round="R2",
                team_a_id=ta.id,
                team_b_id=tc.id,
                winner_id=ta.id,
                status="completed",
            ),
        ])

        # 2. Chess Duels: Bob beats Alice; Alice beats Charlie
        now = datetime.utcnow()
        db.add_all([
            Duel(
                challenger_id=alice_id,
                opponent_id=bob_id,
                white_id=alice_id,
                black_id=bob_id,
                status="finished",
                result="black",
                expires_at=now + timedelta(days=3),
            ),
            Duel(
                challenger_id=alice_id,
                opponent_id=charlie_id,
                white_id=alice_id,
                black_id=charlie_id,
                status="finished",
                result="white",
                expires_at=now + timedelta(days=3),
            ),
        ])

        # 3. Tracked matches: CapturedMatch (Bob beats Alice) + LolMatch (Alice beats Charlie)
        cm = CapturedMatch(game_key="cs2", external_id="ext-rc3-1")
        db.add(cm)
        db.flush()
        db.add_all([
            CapturedMatchPlayer(match_id=cm.id, user_id=alice_id, player_key="a", player_name="alice", team=1, result="loss"),
            CapturedMatchPlayer(match_id=cm.id, user_id=bob_id, player_key="b", player_name="bob", team=2, result="win"),
        ])

        lm = LolMatch(riot_game_id="lol-rc3-1", is_custom=True)
        db.add(lm)
        db.flush()
        db.add_all([
            LolMatchPlayer(match_id=lm.id, user_id=alice_id, riot_id="Alice#EUW", riot_id_key="alice#euw", team_id=100, win=True),
            LolMatchPlayer(match_id=lm.id, user_id=charlie_id, riot_id="Charlie#EUW", riot_id_key="charlie#euw", team_id=200, win=False),
        ])
        db.commit()
    finally:
        db.close()

    r1 = client.get(f"/api/users/{bob_id}/rivalry", headers=_hdrs(client, "rivalry_alice"))
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["played"] == 3
    assert d1["wins"] == 0
    assert d1["losses"] == 3
    assert d1["label"] == "nemesis"
    assert {s["source"] for s in d1["by_source"]} == {"tournaments", "duels", "tracked"}

    r2 = client.get("/api/tournaments/rivalries/me", headers=_hdrs(client, "rivalry_alice"))
    assert r2.status_code == 200, r2.text
    d2 = r2.json()
    assert d2["nemesis"]["opponent_id"] == bob_id
    assert d2["punching_bag"]["opponent_id"] == charlie_id
    assert len(d2["opponents"]) == 2


def test_weekly_challenge_flag_and_completion(client):
    make_user("wc_user")
    r_off = client.get("/api/quests/weekly-challenge", headers=_hdrs(client, "wc_user"))
    assert r_off.status_code == 404

    _enable_all_flags()
    r_on = client.get("/api/quests/weekly-challenge", headers=_hdrs(client, "wc_user"))
    assert r_on.status_code == 200, r_on.text
    payload = r_on.json()
    assert payload["target"] > 0
    assert payload["days_remaining"] >= 1
    assert payload["completed"] is False

    db = SessionLocal()
    try:
        wk, _, _, _ = weekly_challenge.current_week_bounds(db)
        db.add(WeeklyChallengeClaim(week_key=wk, challenge_key=payload["challenge_key"]))
        db.commit()
    finally:
        db.close()

    r_done = client.get("/api/quests/weekly-challenge", headers=_hdrs(client, "wc_user"))
    assert r_done.status_code == 200
    assert r_done.json()["completed"] is True
    assert r_done.json()["completed_at"] is not None


def test_warmup_recap_manual_and_auto(client):
    _enable_all_flags()
    host_id = make_user("wu_host")
    guest_id = make_user("wu_guest")
    ev_id = _create_event(host_id, "LAN Warmup Recap")

    db = SessionLocal()
    try:
        now = datetime.utcnow()
        s1 = WarmUpSession(
            created_by=host_id,
            event_id=ev_id,
            game_name="Rocket League",
            starts_at=now - timedelta(hours=1),
            expires_at=now + timedelta(hours=2),
            status="open",
        )
        s2 = WarmUpSession(
            created_by=host_id,
            event_id=ev_id,
            game_name="CS2",
            starts_at=now - timedelta(hours=5),
            expires_at=now - timedelta(minutes=10),
            status="open",
        )
        db.add_all([s1, s2])
        db.flush()
        db.add_all([
            WarmUpRSVP(session_id=s1.id, user_id=host_id, status="in"),
            WarmUpRSVP(session_id=s1.id, user_id=guest_id, status="in"),
            WarmUpRSVP(session_id=s2.id, user_id=host_id, status="in"),
        ])
        db.commit()
        s1_id, s2_id = s1.id, s2.id
    finally:
        db.close()

    r_forbid = client.post(f"/api/warmups/{s1_id}/recap", headers=_hdrs(client, "wu_guest"))
    assert r_forbid.status_code == 403

    r_ok = client.post(f"/api/warmups/{s1_id}/recap", headers=_hdrs(client, "wu_host"))
    assert r_ok.status_code == 200, r_ok.text
    assert r_ok.json()["recap_posted_at"] is not None

    r_again = client.post(f"/api/warmups/{s1_id}/recap", headers=_hdrs(client, "wu_host"))
    assert r_again.status_code == 200

    db = SessionLocal()
    try:
        posted = router_warmups.post_warmup_recaps(db)
        assert posted == 1
        recap_msgs = db.query(ChatMessage).filter(ChatMessage.content.like("🏁 WAN Warmup%")).all()
        assert len(recap_msgs) == 2
        s2_row = db.query(WarmUpSession).filter(WarmUpSession.id == s2_id).first()
        assert s2_row is not None and s2_row.recap_posted_at is not None
        assert router_warmups.post_warmup_recaps(db) == 0
    finally:
        db.close()


def test_weekly_digest_opt_in_and_job_with_all_flags_on(client, monkeypatch):
    user_in_id = make_user("digest_in")
    user_out_id = make_user("digest_out")
    _create_event(user_in_id, "LAN Digest")

    r_off = client.put("/api/users/me/digest", headers=_hdrs(client, "digest_in"), json={"enabled": True})
    assert r_off.status_code == 404

    _enable_all_flags()
    _set_flag("smtp_host", "smtp.example.test")

    r_on = client.put("/api/users/me/digest", headers=_hdrs(client, "digest_in"), json={"enabled": True})
    assert r_on.status_code == 200, r_on.text
    assert r_on.json()["weekly_digest_opt_in"] is True

    sent_emails: list[tuple[str, str]] = []

    def fake_send_email(db, to_address, subject, body, html_body=None):
        sent_emails.append((to_address, subject))
        assert html_body and "DIGEST HEBDO" in html_body
        return True

    monkeypatch.setattr(mailer, "send_email", fake_send_email)

    db = SessionLocal()
    try:
        u_in = db.query(User).filter(User.id == user_in_id).first()
        assert u_in is not None
        count = digest.send_weekly_digests(db)
        assert count == 1
        assert len(sent_emails) == 1
        assert sent_emails[0][0] == u_in.email

        count2 = digest.send_weekly_digests(db)
        assert count2 == 0
        assert len(sent_emails) == 1

        u_out = db.query(User).filter(User.id == user_out_id).first()
        assert u_out is not None and u_out.weekly_digest_opt_in is False
    finally:
        db.close()
