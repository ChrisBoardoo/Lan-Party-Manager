"""100 Achievements, daily streaks & notifications (1.8.0 Jalon 5)."""
from datetime import datetime, date, timedelta

from conftest import auth_header, login, make_user
import achievements
import models
import xp


def _enable(client, admin_headers, flag="achievements_enabled", value="true"):
    r = client.put(f"/api/settings/{flag}", json={"value": value}, headers=admin_headers)
    assert r.status_code == 200, r.text


def test_catalog_has_100_unique_achievements():
    assert len(achievements.CATALOG) == 100
    codes = [d.code for d in achievements.CATALOG]
    assert len(set(codes)) == 100
    secrets = [d for d in achievements.CATALOG if d.secret]
    assert len(secrets) == 10


def test_feature_flag_gating_and_conditional_filtering(client, db):
    make_user("boss", role="admin")
    make_user("alice")
    boss_h = auth_header(login(client, "boss"))
    alice_h = auth_header(login(client, "alice"))

    assert client.get("/api/achievements/me", headers=alice_h).status_code == 404
    assert client.post("/api/achievements/client-event", json={"event": "lan_wrapped_poster"}, headers=alice_h).status_code == 404

    _enable(client, boss_h, "achievements_enabled", "true")
    _enable(client, boss_h, "cards_enabled", "false")
    _enable(client, boss_h, "duels_enabled", "false")
    _enable(client, boss_h, "craving_chat_enabled", "true")

    r = client.get("/api/achievements/me", headers=alice_h)
    assert r.status_code == 200, r.text
    body = r.json()
    codes = {i["code"] for i in body["items"]}
    # Cards, duels, and unreleased bingo (#94) must be excluded when disabled
    assert "booster_1" not in codes
    assert "chess_first_game" not in codes
    assert "bingo_first_line" not in codes
    assert "chat_1" in codes
    assert body["total_count"] == len(body["items"])


def test_one_shot_unlock_activity_and_repeatable_multiplier(client, db, monkeypatch):
    make_user("boss", role="admin")
    alice_id = make_user("alice")
    boss_h = auth_header(login(client, "boss"))
    _enable(client, boss_h, "achievements_enabled", "true")
    _enable(client, boss_h, "push_enabled", "true")

    queued = []
    monkeypatch.setattr(achievements.push, "queue_achievement", lambda *a, **kw: queued.append(kw or a))
    # Prevent wall-clock nocturnal login achievements (00:00-02:00 / 03:00-05:00)
    # from adding extra XP when `login(client, "alice")` runs at night in CI.
    monkeypatch.setattr(achievements, "record_daily_visit", lambda *a, **kw: None)

    db_alice = db.query(models.User).filter(models.User.id == alice_id).first()
    first = achievements.unlock(db, db_alice, "avatar_uploaded", notify=True)
    second = achievements.unlock(db, db_alice, "avatar_uploaded", notify=True)
    assert first is True
    assert second is False

    # Repeatable ×N via entity_key
    ev1 = models.LanEvent(title="LAN 1", start_date=date(2026, 3, 1), end_date=date(2026, 3, 3), created_by=alice_id)
    ev2 = models.LanEvent(title="LAN 2", start_date=date(2026, 6, 1), end_date=date(2026, 6, 3), created_by=alice_id)
    db.add_all([ev1, ev2])
    db.flush()

    assert achievements.unlock(db, db_alice, "lan_rsvp", entity_key=f"event:{ev1.id}", notify=True) is True
    assert achievements.unlock(db, db_alice, "lan_rsvp", entity_key=f"event:{ev1.id}", notify=True) is False
    assert achievements.unlock(db, db_alice, "lan_rsvp", entity_key=f"event:{ev2.id}", notify=True) is True
    db.commit()

    row = db.query(models.UserAchievement).filter_by(user_id=alice_id, code="lan_rsvp").first()
    assert row is not None
    assert row.times_earned == 2
    assert row.xp_awarded == 50

    acts = db.query(models.ActivityLog).filter_by(user_id=alice_id, action="achievement_unlocked").all()
    assert len(acts) == 3
    assert all("|" not in a.description and "🏆" in a.description for a in acts)
    assert len(queued) == 3

    alice_h = auth_header(login(client, "alice"))
    feed = client.get("/api/activity/?limit=10", headers=alice_h)
    assert feed.status_code == 200
    ach_items = [x for x in feed.json() if x["action"] == "achievement_unlocked"]
    assert any(x["achievement"] and x["achievement"]["code"] == "avatar_uploaded" for x in ach_items)
    assert any(x["achievement"] and x["achievement"]["code"] == "lan_rsvp" and x["achievement"]["times_earned"] == 2 for x in ach_items)

    ledger = xp.user_xp(db, alice_id)
    assert next(line for line in ledger.breakdown if line.code == "achievements").xp == 70


def test_daily_streak_tiers_reset_and_clock_windows(client, db):
    make_user("boss", role="admin")
    alice_id = make_user("alice")
    boss_h = auth_header(login(client, "boss"))
    _enable(client, boss_h, "achievements_enabled", "true")

    u = db.query(models.User).filter(models.User.id == alice_id).first()
    # 7 consecutive days -> tier 1 (3d, +15 XP) + tier 2 (7d, +25 XP)
    start = datetime(2026, 5, 1, 14, 0)
    for d in range(7):
        achievements.record_daily_visit(db, u, client_kind="web", now=start + timedelta(days=d), notify=True)
    db.flush()
    assert u.login_streak == 7
    assert u.best_login_streak == 7

    streak_row = db.query(models.UserAchievement).filter_by(user_id=u.id, code="daily_streak").first()
    assert streak_row is not None
    assert streak_row.tier == 2
    assert streak_row.xp_awarded == 40

    # Gap of 2 days breaks streak to 1, keeps best=7
    achievements.record_daily_visit(db, u, client_kind="desktop", now=datetime(2026, 5, 10, 1, 15), notify=True)
    assert u.login_streak == 1
    assert u.best_login_streak == 7

    # 01:15 unlocked night_owl_login + client desktop unlocked desktop_installed
    unlocked_codes = {r.code for r in db.query(models.UserAchievement).filter_by(user_id=u.id).all()}
    assert "night_owl_login" in unlocked_codes
    assert "desktop_installed" in unlocked_codes

    # 04:00 -> nocturnal_gamer; 06:30 during an active LAN -> secret_morning_coffee
    lan = models.LanEvent(title="Morning LAN", start_date=date(2026, 5, 11), end_date=date(2026, 5, 13), created_by=alice_id)
    db.add(lan)
    db.flush()
    achievements.record_daily_visit(db, u, now=datetime(2026, 5, 11, 4, 10), notify=True)
    achievements.record_daily_visit(db, u, now=datetime(2026, 5, 12, 6, 30), notify=True)
    # 00:00 chat + 22:22 media/chat
    achievements.check_clock_message_unlocks(db, u, when=datetime(2026, 5, 12, 0, 0), is_chat_message=True)
    achievements.check_clock_message_unlocks(db, u, when=datetime(2026, 5, 12, 22, 22), is_chat_message=False)
    db.commit()

    unlocked_codes = {r.code for r in db.query(models.UserAchievement).filter_by(user_id=u.id).all()}
    assert {"nocturnal_gamer", "secret_morning_coffee", "secret_midnight_chat", "secret_mirror_clock"} <= unlocked_codes


def test_client_event_allowlist_presence_and_silent_backfill(client, db):
    make_user("boss", role="admin")
    alice_id = make_user("alice")
    boss_h = auth_header(login(client, "boss"))
    alice_h = auth_header(login(client, "alice"))

    # Alice uploads an avatar BEFORE achievements_enabled is switched on
    u = db.query(models.User).filter(models.User.id == alice_id).first()
    u.avatar_url = "/uploads/avatar_alice.webp"
    db.commit()

    # Enabling achievements_enabled triggers silent backfill (zero ActivityLog flood)
    _enable(client, boss_h, "achievements_enabled", "true")
    backfill_row = db.query(models.UserAchievement).filter_by(user_id=alice_id, code="avatar_uploaded").first()
    assert backfill_row is not None
    assert db.query(models.ActivityLog).filter_by(user_id=alice_id, action="achievement_unlocked").count() == 0

    # Presence ping with empty body stays compatible; desktop client unlocks desktop_installed
    assert client.post("/api/presence/ping", headers=alice_h).status_code == 200
    assert client.post("/api/presence/ping", json={"client": "desktop"}, headers=alice_h).status_code == 200
    assert db.query(models.UserAchievement).filter_by(user_id=alice_id, code="desktop_installed").first() is not None

    # Secret easter egg is hidden/locked first, then unlocked cleanly via client-event allowlist
    assert client.post("/api/achievements/client-event", json={"event": "avatar_uploaded"}, headers=alice_h).status_code == 400
    before = client.get("/api/achievements/me", headers=alice_h).json()
    secret_before = next(i for i in before["items"] if i["code"] == "secret_easter_egg")
    assert secret_before["secret"] is True and secret_before["unlocked"] is False

    res = client.post("/api/achievements/client-event", json={"event": "secret_easter_egg"}, headers=alice_h)
    assert res.status_code == 200
    assert res.json()["unlocked"] is True

    after = client.get("/api/achievements/me", headers=alice_h).json()
    secret_after = next(i for i in after["items"] if i["code"] == "secret_easter_egg")
    assert secret_after["unlocked"] is True


def test_round_robin_tournament_champion_unlocks_without_team_score(client, db):
    boss_id = make_user("boss", role="admin")
    alice_id = make_user("alice")
    bob_id = make_user("bob")
    carol_id = make_user("carol")
    dave_id = make_user("dave")
    boss_h = auth_header(login(client, "boss"))
    alice_h = auth_header(login(client, "alice"))
    _enable(client, boss_h, "achievements_enabled", "true")

    today = date.today()
    lan = models.LanEvent(title="LAN RR", start_date=today, end_date=today, created_by=boss_id)
    db.add(lan)
    db.flush()

    t = models.Tournament(
        game_name="Overcooked",
        bracket_type="round_robin",
        status="completed",
        organizer_id=alice_id,
        event_id=lan.id,
    )
    db.add(t)
    db.flush()

    t1 = models.Team(tournament_id=t.id, team_name="Charlie", score=0)
    t2 = models.Team(tournament_id=t.id, team_name="Bravo", score=0)
    t3 = models.Team(tournament_id=t.id, team_name="Delta", score=0)
    t4 = models.Team(tournament_id=t.id, team_name="Echo", score=0)
    db.add_all([t1, t2, t3, t4])
    db.flush()
    now = datetime.utcnow()
    db.add_all([
        models.TeamMember(team_id=t1.id, player_name="alice", user_id=alice_id),
        models.TeamMember(team_id=t2.id, player_name="bob", user_id=bob_id),
        models.TeamMember(team_id=t3.id, player_name="carol", user_id=carol_id),
        models.TeamMember(team_id=t4.id, player_name="dave", user_id=dave_id),
        models.Match(
            tournament_id=t.id, round="round_1", round_number=1, match_number=1,
            team_a_id=t1.id, team_b_id=t2.id, score_a=2, score_b=0, winner_id=t1.id,
            status="completed", played_at=now,
        ),
        models.Match(
            tournament_id=t.id, round="round_1", round_number=1, match_number=2,
            team_a_id=t3.id, team_b_id=t4.id, score_a=2, score_b=0, winner_id=t3.id,
            status="completed", played_at=now,
        ),
        models.Match(
            tournament_id=t.id, round="round_2", round_number=2, match_number=1,
            team_a_id=t1.id, team_b_id=t3.id, score_a=2, score_b=0, winner_id=t1.id,
            status="completed", played_at=now,
        ),
    ])
    db.commit()

    me = client.get("/api/achievements/me", headers=alice_h).json()
    by_code = {i["code"]: i for i in me["items"]}
    assert by_code["tournament_first_win"]["unlocked"] is True
    assert by_code["tournament_champion"]["unlocked"] is True
    assert by_code["tournament_undefeated"]["unlocked"] is True
    assert by_code["tournament_podium"]["unlocked"] is True

    bob_h = auth_header(login(client, "bob"))
    bob_me = client.get("/api/achievements/me", headers=bob_h).json()
    bob_by_code = {i["code"]: i for i in bob_me["items"]}
    assert bob_by_code["tournament_champion"]["unlocked"] is False


def test_warmup_solo_cancel_loop_cannot_farm_xp(client, db):
    """Anti-farming: creating & cancelling solo warmups must award 0 XP; a real
    warmup with >= 2 active participants pays at most once per ISO week."""
    make_user("boss", role="admin")
    make_user("alice")
    make_user("bob")
    boss_h = auth_header(login(client, "boss"))
    alice_h = auth_header(login(client, "alice"))
    bob_h = auth_header(login(client, "bob"))
    _enable(client, boss_h, "achievements_enabled", "true")
    _enable(client, boss_h, "warmups_enabled", "true")

    starts = (datetime.utcnow() + timedelta(hours=1)).isoformat()
    for i in range(3):
        created = client.post("/api/warmups", json={"game_name": f"Solo {i}", "starts_at": starts, "notify_crew": False}, headers=alice_h)
        assert created.status_code == 201, created.text
        sid = created.json()["id"]
        assert client.post(f"/api/warmups/{sid}/cancel", headers=alice_h).status_code == 200

    me = client.get("/api/achievements/me", headers=alice_h).json()
    w = next(i for i in me["items"] if i["code"] == "warmup_first_session")
    assert w["unlocked"] is False
    assert w["xp_awarded"] == 0

    # Real warmup joined by Bob -> unlocks once for the ISO week
    s1 = client.post("/api/warmups", json={"game_name": "CS2", "starts_at": starts, "notify_crew": False}, headers=alice_h).json()["id"]
    assert client.put(f"/api/warmups/{s1}/rsvp", json={"status": "in"}, headers=bob_h).status_code == 200
    me = client.get("/api/achievements/me", headers=alice_h).json()
    w = next(i for i in me["items"] if i["code"] == "warmup_first_session")
    assert w["unlocked"] is True
    assert w["times_earned"] == 1
    assert w["xp_awarded"] == 15

    # Second warmup in the same ISO week does NOT double-pay XP
    assert client.post(f"/api/warmups/{s1}/cancel", headers=alice_h).status_code == 200
    s2 = client.post("/api/warmups", json={"game_name": "RL", "starts_at": starts, "notify_crew": False}, headers=alice_h).json()["id"]
    assert client.put(f"/api/warmups/{s2}/rsvp", json={"status": "in"}, headers=bob_h).status_code == 200
    me = client.get("/api/achievements/me", headers=alice_h).json()
    w = next(i for i in me["items"] if i["code"] == "warmup_first_session")
    assert w["times_earned"] == 1
    assert w["xp_awarded"] == 15


def test_meal_create_delete_loop_cannot_farm_xp(client, db):
    """Anti-farming: creating/deleting meals on a future LAN pays 0 XP; on an
    active LAN `meal_chef_cooked` pays at most once per event."""
    boss_id = make_user("boss", role="admin")
    alice_id = make_user("alice")
    boss_h = auth_header(login(client, "boss"))
    alice_h = auth_header(login(client, "alice"))
    _enable(client, boss_h, "achievements_enabled", "true")
    _enable(client, boss_h, "meals_enabled", "true")

    today = date.today()
    future_lan = models.LanEvent(title="Future LAN", start_date=today + timedelta(days=10), end_date=today + timedelta(days=12), created_by=boss_id)
    active_lan = models.LanEvent(title="Active LAN", start_date=today, end_date=today + timedelta(days=2), created_by=boss_id)
    db.add_all([future_lan, active_lan])
    db.flush()
    db.add_all([
        models.EventRSVP(event_id=future_lan.id, user_id=alice_id, status="in"),
        models.EventRSVP(event_id=active_lan.id, user_id=alice_id, status="in"),
    ])
    db.commit()

    # Future LAN create -> delete loop must pay 0 XP
    r = client.post(
        f"/api/meals/event/{future_lan.id}",
        json={"meal_date": (today + timedelta(days=10)).isoformat(), "slot": "dinner", "title": "Pasta", "chef_user_id": alice_id},
        headers=alice_h,
    )
    assert r.status_code == 200, r.text
    assert client.delete(f"/api/meals/{r.json()['id']}", headers=alice_h).status_code == 200
    me = client.get("/api/achievements/me", headers=alice_h).json()
    chef = next(i for i in me["items"] if i["code"] == "meal_chef_cooked")
    assert chef["unlocked"] is False

    # Active LAN: cooking 2 meals (or create -> delete -> create) awards +30 XP once
    for idx, slot in enumerate(("lunch", "dinner")):
        m = client.post(
            f"/api/meals/event/{active_lan.id}",
            json={"meal_date": today.isoformat(), "slot": slot, "title": f"Dish {idx}", "chef_user_id": alice_id},
            headers=alice_h,
        )
        assert m.status_code == 200, m.text
    me = client.get("/api/achievements/me", headers=alice_h).json()
    chef = next(i for i in me["items"] if i["code"] == "meal_chef_cooked")
    assert chef["unlocked"] is True
    assert chef["times_earned"] == 1
    assert chef["xp_awarded"] == 30


def test_fake_off_lan_or_tiny_tournament_cannot_farm_repeatable_achievements(client, db):
    """Anti-farming: off-LAN or 2-team tournaments cannot mint repeatable
    tournament_champion / tournament_podium / tournament_host XP."""
    boss_id = make_user("boss", role="admin")
    alice_id = make_user("alice")
    bob_id = make_user("bob")
    boss_h = auth_header(login(client, "boss"))
    alice_h = auth_header(login(client, "alice"))
    _enable(client, boss_h, "achievements_enabled", "true")

    # Off-LAN tournament with 2 linked teams
    t = models.Tournament(game_name="Fake", bracket_type="single_elimination", status="completed", organizer_id=alice_id)
    db.add(t)
    db.flush()
    t1 = models.Team(tournament_id=t.id, team_name="A")
    t2 = models.Team(tournament_id=t.id, team_name="B")
    db.add_all([t1, t2])
    db.flush()
    db.add_all([
        models.TeamMember(team_id=t1.id, player_name="alice", user_id=alice_id),
        models.TeamMember(team_id=t2.id, player_name="bob", user_id=bob_id),
        models.Match(
            tournament_id=t.id, round="final", round_number=1, match_number=1,
            team_a_id=t1.id, team_b_id=t2.id, score_a=2, score_b=0, winner_id=t1.id,
            status="completed", played_at=datetime.utcnow(),
        ),
    ])
    db.commit()

    me = client.get("/api/achievements/me", headers=alice_h).json()
    by_code = {i["code"]: i for i in me["items"]}
    assert by_code["tournament_champion"]["unlocked"] is False
    assert by_code["tournament_podium"]["unlocked"] is False
    assert by_code["tournament_host"]["unlocked"] is False


def test_buy_booster_respects_prediction_wagers_no_double_spend(client, db):
    """Spendable XP parity: XP wagered on a tournament match cannot be
    double-spent on a card booster."""
    boss_id = make_user("boss", role="admin")
    alice_id = make_user("alice")
    bob_id = make_user("bob")
    carol_id = make_user("carol")
    boss_h = auth_header(login(client, "boss"))
    alice_h = auth_header(login(client, "alice"))
    for flag in ("xp_enabled", "cards_enabled", "predictions_enabled"):
        _enable(client, boss_h, flag, "true")

    # Give Alice exactly 100 XP from a past LAN attendance
    today = date.today()
    past_lan = models.LanEvent(
        title="Past LAN",
        start_date=today - timedelta(days=5),
        end_date=today - timedelta(days=3),
        created_by=boss_id,
    )
    db.add(past_lan)
    db.flush()
    db.add(models.EventRSVP(event_id=past_lan.id, user_id=alice_id, status="in"))

    # Create an open tournament match between Bob and Carol so Alice can wager 50 XP
    t = models.Tournament(game_name="CS2", bracket_type="single_elimination", status="in_progress", organizer_id=boss_id)
    db.add(t)
    db.flush()
    tb = models.Team(tournament_id=t.id, team_name="Bob")
    tc = models.Team(tournament_id=t.id, team_name="Carol")
    db.add_all([tb, tc])
    db.flush()
    db.add_all([
        models.TeamMember(team_id=tb.id, player_name="bob", user_id=bob_id),
        models.TeamMember(team_id=tc.id, player_name="carol", user_id=carol_id),
    ])
    m = models.Match(tournament_id=t.id, round="final", round_number=1, match_number=1, team_a_id=tb.id, team_b_id=tc.id, status="pending")
    db.add(m)
    db.commit()

    # Alice wagers 50 XP -> remaining spendable balance is 50 XP (< 100 XP booster price)
    bet = client.post(f"/api/predictions/match/{m.id}", json={"predicted_team_id": tb.id, "wager_xp": 50}, headers=alice_h)
    assert bet.status_code == 200, bet.text
    assert bet.json()["xp_balance"] == 50

    # Attempting to buy a 100 XP booster must be refused (no double-spend!)
    buy = client.post("/api/cards/boosters/buy", json={}, headers=alice_h)
    assert buy.status_code == 400
    assert "XP" in buy.text


def test_auth_refresh_updates_daily_login_streak_for_header_parity(client, db):
    """1.9.1 regression: POST /api/auth/refresh must record the daily visit so
    AuthContext.user.login_streak matches GET /api/achievements/me on a new day."""
    alice_id = make_user("alice_streak")
    alice_h = auth_header(login(client, "alice_streak"))

    # Simulate yesterday's streak already at 4 before opening the app today
    alice = db.query(models.User).filter(models.User.id == alice_id).first()
    alice.login_streak = 4
    alice.best_login_streak = 4
    alice.last_streak_day = date.today() - timedelta(days=1)
    achievements._VISIT_CACHE.pop(alice_id, None)
    db.commit()

    refreshed = client.post("/api/auth/refresh", headers=alice_h)
    assert refreshed.status_code == 200, refreshed.text
    assert refreshed.json()["user"]["login_streak"] == 5

