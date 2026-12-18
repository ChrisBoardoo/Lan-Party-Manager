from datetime import date, datetime, timedelta

from conftest import auth_header, login, make_user
import models
import quests


def _enable(client, admin, *keys: str) -> None:
    for k in keys:
        client.put(f"/api/settings/{k}", json={"value": "true"}, headers=admin).raise_for_status()


def test_warmups_off_returns_404(client):
    make_user("alice", role="user")
    h = auth_header(login(client, "alice"))
    assert client.get("/api/warmups/active", headers=h).status_code == 404
    r = client.post(
        "/api/warmups/",
        json={"game_name": "CS2", "starts_at": (datetime.utcnow() + timedelta(hours=1)).isoformat()},
        headers=h,
    )
    assert r.status_code == 404


def test_create_warmup_links_chat_and_upcoming_lan_and_enforces_capacity(client, db):
    make_user("boss", role="admin")
    make_user("bob", role="user")
    make_user("cara", role="user")
    h_boss = auth_header(login(client, "boss"))
    h_bob = auth_header(login(client, "bob"))
    h_cara = auth_header(login(client, "cara"))

    _enable(client, h_boss, "warmups_enabled", "craving_chat_enabled")

    start = date.today() + timedelta(days=14)
    ev = client.post(
        "/api/events/",
        json={"title": "Next LAN", "start_date": start.isoformat(), "end_date": (start + timedelta(days=2)).isoformat()},
        headers=h_boss,
    ).json()
    client.post(
        f"/api/events/{ev['id']}/rsvp",
        json={"arrival_date": start.isoformat(), "departure_date": (start + timedelta(days=2)).isoformat()},
        headers=h_boss,
    ).raise_for_status()

    starts_at = (datetime.utcnow() + timedelta(hours=2)).isoformat()
    created = client.post(
        "/api/warmups/",
        json={"game_name": "Counter-Strike 2", "note": "Premier 5v5", "starts_at": starts_at, "max_players": 2},
        headers=h_bob,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["game_name"] == "Counter-Strike 2"
    assert body["in_count"] == 1
    assert body["my_status"] == "in"
    assert body["event_id"] == ev["id"]
    assert body["chat_message_id"] is not None

    # Linked message in Craving Chat carries the serialized warmup card
    thread = client.get("/api/chat/messages", headers=h_boss).json()
    card_msgs = [m for m in thread["messages"] if m["id"] == body["chat_message_id"]]
    assert len(card_msgs) == 1
    assert card_msgs[0]["warmup"]["id"] == body["id"]
    assert card_msgs[0]["warmup"]["in_count"] == 1

    # Member cannot host two concurrent active warmups
    dup = client.post(
        "/api/warmups/",
        json={"game_name": "LoL", "starts_at": starts_at},
        headers=h_bob,
    )
    assert dup.status_code == 409

    # Cara takes slot 2 -> ok
    r_cara = client.put(f"/api/warmups/{body['id']}/rsvp", json={"status": "in"}, headers=h_cara)
    assert r_cara.status_code == 200
    assert r_cara.json()["in_count"] == 2

    # Boss tries to join full warmup -> 409
    r_full = client.put(f"/api/warmups/{body['id']}/rsvp", json={"status": "in"}, headers=h_boss)
    assert r_full.status_code == 409

    # Cara switches to 'out' -> opens a spot for boss
    assert client.put(f"/api/warmups/{body['id']}/rsvp", json={"status": "out"}, headers=h_cara).status_code == 200
    r_boss = client.put(f"/api/warmups/{body['id']}/rsvp", json={"status": "in"}, headers=h_boss)
    assert r_boss.status_code == 200
    assert r_boss.json()["in_count"] == 2

    active = client.get("/api/warmups/active", headers=h_bob).json()
    assert active["pre_lan_count"] == 1
    assert active["next_lan_title"] == "Next LAN"
    assert len(active["sessions"]) == 1


def test_cancel_permissions_and_monthly_contract_progress(client, db):
    make_user("boss", role="admin")
    make_user("host", role="user")
    make_user("guest", role="user")
    h_boss = auth_header(login(client, "boss"))
    h_host = auth_header(login(client, "host"))
    h_guest = auth_header(login(client, "guest"))
    _enable(client, h_boss, "warmups_enabled", "xp_enabled", "quests_enabled")

    starts_at = (datetime.utcnow() + timedelta(hours=1)).isoformat()
    s1 = client.post("/api/warmups/", json={"game_name": "Rocket League", "starts_at": starts_at}, headers=h_host).json()
    assert client.put(f"/api/warmups/{s1['id']}/rsvp", json={"status": "late"}, headers=h_guest).status_code == 200

    # Non-host, non-admin cannot cancel
    assert client.post(f"/api/warmups/{s1['id']}/cancel", headers=h_guest).status_code == 403

    # Check warmup_join objective counts 'in' and 'late' for open sessions
    today = date.today()
    win = quests.month_window(db, quests.month_key(today))
    counts = quests._warmup_join(db, win, {})
    host_id = db.query(models.User.id).filter(models.User.username == "host").scalar()
    guest_id = db.query(models.User.id).filter(models.User.username == "guest").scalar()
    assert counts[host_id] == 1
    assert counts[guest_id] == 1

    # Host cancels -> excluded from quests & active list
    cancelled = client.post(f"/api/warmups/{s1['id']}/cancel", headers=h_host)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert client.get("/api/warmups/active", headers=h_host).json()["sessions"] == []
    assert quests._warmup_join(db, win, {}).get(host_id, 0) == 0


def test_warmup_reminder_job(db, monkeypatch):
    u = models.User(username="ping", email="p@example.com", hashed_password="x", role="user", is_active=True)
    db.add(u)
    db.flush()
    db.add(models.AppSetting(key="warmups_enabled", value="true"))
    db.add(models.AppSetting(key="push_enabled", value="true"))
    s = models.WarmUpSession(
        created_by=u.id,
        game_name="Valorant",
        starts_at=datetime.utcnow() + timedelta(minutes=15),
        expires_at=datetime.utcnow() + timedelta(hours=4),
        status="open",
    )
    db.add(s)
    db.flush()
    db.add(models.WarmUpRSVP(session_id=s.id, user_id=u.id, status="in"))
    db.commit()

    queued = []
    import router_warmups
    monkeypatch.setattr(router_warmups, "SessionLocal", lambda: db)
    monkeypatch.setattr(router_warmups.push, "queue_warmup_reminder", lambda _db, **kw: queued.append(kw))
    monkeypatch.setattr(db, "close", lambda: None)

    router_warmups.send_warmup_reminders()
    assert len(queued) == 1
    assert queued[0]["user_id"] == u.id
    assert "Valorant" in queued[0]["text"]
    db.refresh(s)
    assert s.reminded_at is not None


def test_warmup_alert_queues_crew_and_creator(client, db):
    import push

    make_user("boss", role="admin")
    host_id = make_user("host", role="user")
    crew_id = make_user("crew", role="user")
    quiet_id = make_user("quiet", role="user")
    h_boss = auth_header(login(client, "boss"))
    _enable(client, h_boss, "warmups_enabled", "push_enabled")

    # Host has web push without announcements; crew opted in; quiet opted out
    db.add_all([
        models.PushSubscription(user_id=host_id, kind="webpush", endpoint="https://push/host", p256dh="k", auth="a", announcements=False),
        models.PushSubscription(user_id=crew_id, kind="webpush", endpoint="https://push/crew", p256dh="k", auth="a", announcements=True),
        models.PushSubscription(user_id=quiet_id, kind="webpush", endpoint="https://push/quiet", p256dh="k", auth="a", announcements=False),
    ])
    db.commit()

    push.queue_warmup_alert(db, creator_id=host_id, session_id=99, text="⚡ host: WAN Warmup · CS2")
    jobs = db.info.pop(push._PENDING, [])
    endpoints = {ep for job in jobs for (_id, ep, _p, _a) in push._targets(db, job)}
    assert endpoints == {"https://push/host", "https://push/crew"}
