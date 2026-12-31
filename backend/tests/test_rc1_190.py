"""Tests for 1.9.0-rc1 backend features:
- Bingo LAN proof photo isolation (source='bingo' vs 'bingo_shared')
- .ics calendar export for LAN events and WAN Warmups
- Admin FOMO re-engagement email preview, send & 7-day cooldown
- Admin update-check cache & offline fallback
"""
from datetime import date, datetime, timedelta
import io
from PIL import Image

from conftest import auth_header, login, make_user


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (255, 61, 0)).save(buf, format="PNG")
    return buf.getvalue()


def _admin(client) -> dict[str, str]:
    make_user("boss", role="admin")
    return auth_header(login(client, "boss"))


def test_bingo_proof_isolated_from_gallery_by_default_and_opt_in_shared(client):
    admin = _admin(client)
    assert client.put("/api/settings/bingo_enabled", json={"value": "true"}, headers=admin).status_code == 200

    today = date.today()
    ev = client.post(
        "/api/events/",
        json={
            "title": "Bingo Isolation LAN",
            "start_date": today.isoformat(),
            "end_date": (today + timedelta(days=2)).isoformat(),
        },
        headers=admin,
    ).json()
    ev_id = ev["id"]

    grid = client.post(
        f"/api/bingo/event/{ev_id}/generate",
        json={"grid_size": 3, "lang": "fr"},
        headers=admin,
    ).json()
    cell0 = grid["cells"][0]["id"]
    cell1 = grid["cells"][1]["id"]

    # Claim cell0 WITHOUT share_to_gallery -> isolated from gallery
    r0 = client.post(
        f"/api/bingo/cells/{cell0}/claim",
        files={"file": ("proof0.png", _png_bytes(), "image/png")},
        data={"note": "Private proof"},
        headers=admin,
    )
    assert r0.status_code == 200
    assert r0.json()["cells"][0]["media_url"]

    # Claim cell1 WITH share_to_gallery=true -> appears in gallery
    r1 = client.post(
        f"/api/bingo/cells/{cell1}/claim",
        files={"file": ("proof1.png", _png_bytes(), "image/png")},
        data={"note": "Shared proof", "share_to_gallery": "true"},
        headers=admin,
    )
    assert r1.status_code == 200

    gallery = client.get(f"/api/media/?event_id={ev_id}", headers=admin).json()
    captions = [m["caption"] for m in gallery]
    assert "Shared proof" in captions
    assert "Private proof" not in captions
    assert all(m["source"] != "bingo" for m in gallery)

    all_media = client.get(f"/api/media/?event_id={ev_id}&include_bingo=true", headers=admin).json()
    assert len(all_media) == 2


def test_event_and_warmup_ics_export(client):
    admin = _admin(client)
    assert client.put("/api/settings/warmups_enabled", json={"value": "true"}, headers=admin).status_code == 200
    start = date.today() + timedelta(days=10)
    end = start + timedelta(days=2)
    ev = client.post(
        "/api/events/",
        json={
            "title": "Spring LAN 2027",
            "location": "Salle des fetes, Lyon",
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
        },
        headers=admin,
    ).json()

    r_ev = client.get(f"/api/events/{ev['id']}/calendar.ics", headers=admin)
    assert r_ev.status_code == 200
    assert "text/calendar" in r_ev.headers["content-type"]
    body = r_ev.text
    assert "BEGIN:VCALENDAR" in body
    assert "SUMMARY:Spring LAN 2027" in body
    assert f"DTSTART;VALUE=DATE:{start.strftime('%Y%m%d')}" in body
    assert f"DTEND;VALUE=DATE:{(end + timedelta(days=1)).strftime('%Y%m%d')}" in body
    assert "LOCATION:Salle des fetes\\, Lyon" in body

    starts_at = (datetime.utcnow() + timedelta(hours=2)).replace(microsecond=0)
    w = client.post(
        "/api/warmups/",
        json={"game_name": "Counter-Strike 2", "starts_at": starts_at.isoformat() + "Z", "note": "5v5 mix"},
        headers=admin,
    ).json()

    r_w = client.get(f"/api/warmups/{w['id']}/calendar.ics", headers=admin)
    assert r_w.status_code == 200
    assert "text/calendar" in r_w.headers["content-type"]
    assert "SUMMARY:WAN Warmup — Counter-Strike 2" in r_w.text
    assert "TRIGGER:-PT30M" in r_w.text


def test_admin_fomo_nudge_preview_send_and_cooldown(client, monkeypatch):
    import mailer

    admin = _admin(client)
    uid = make_user("sleeper")
    # Turn on every feature flag that nudge.py inspects so all code paths are exercised.
    for flag in (
        "xp_enabled",
        "cards_enabled",
        "achievements_enabled",
        "planning_enabled",
        "floorplan_enabled",
        "warmups_enabled",
    ):
        assert client.put(f"/api/settings/{flag}", json={"value": "true"}, headers=admin).status_code == 200
    today = date.today()
    client.post(
        "/api/events/",
        json={
            "title": "Autumn LAN",
            "start_date": (today + timedelta(days=14)).isoformat(),
            "end_date": (today + timedelta(days=16)).isoformat(),
        },
        headers=admin,
    )

    # Preview works even when SMTP is not configured
    prev = client.get(f"/api/users/{uid}/nudge-preview?lang=fr&custom_note=Viens+vite", headers=admin)
    assert prev.status_code == 200
    pdata = prev.json()
    assert pdata["username"] == "sleeper"
    assert pdata["smtp_configured"] is False
    assert "Viens vite" in pdata["plain_body"]
    assert "Autumn LAN" in pdata["plain_body"]
    assert "<html" in pdata["html_body"]

    # Send fails cleanly when SMTP is not configured
    r_fail = client.post(f"/api/users/{uid}/nudge", json={"lang": "fr"}, headers=admin)
    assert r_fail.status_code == 400

    # Configure SMTP and stub mailer.send_email
    assert client.put("/api/settings/smtp_host", json={"value": "smtp.test.local"}, headers=admin).status_code == 200
    sent_calls = []

    def fake_send(db_sess, to_address, subject, body, html_body=None):
        sent_calls.append((to_address, subject, body, html_body))
        return True

    monkeypatch.setattr(mailer, "send_email", fake_send)

    r_ok = client.post(
        f"/api/users/{uid}/nudge",
        json={"lang": "en", "custom_note": "Pick your seat!"},
        headers=admin,
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["sent"] is True
    assert len(sent_calls) == 1
    assert sent_calls[0][0] == "sleeper@example.com"
    assert "Pick your seat!" in sent_calls[0][2]
    assert sent_calls[0][3] is not None

    # Second send within 7 days is blocked unless force=True
    r_cd = client.post(f"/api/users/{uid}/nudge", json={"lang": "en"}, headers=admin)
    assert r_cd.status_code == 429

    r_force = client.post(f"/api/users/{uid}/nudge", json={"lang": "en", "force": True}, headers=admin)
    assert r_force.status_code == 200
    assert len(sent_calls) == 2


def test_mailer_builds_rfc5322_deliverable_headers(client, db):
    """Emails carry Date, domain-aligned Message-ID, friendly From, and Reply-To."""
    import mailer

    admin = _admin(client)
    client.put("/api/settings/smtp_from_address", json={"value": "crew.host@gmail.com"}, headers=admin).raise_for_status()
    client.put("/api/settings/crew_name", json={"value": "The LAN Crew"}, headers=admin).raise_for_status()

    msg, envelope_addr, domain = mailer.build_email_message(
        db, "friend@example.com", "Autumn LAN dans 5 jours", "Salut !", "<html><body>Salut !</body></html>"
    )
    assert envelope_addr == "crew.host@gmail.com"
    assert domain == "gmail.com"
    assert msg["Date"] is not None
    assert msg["Message-ID"] is not None and "@gmail.com>" in msg["Message-ID"]
    assert "crew.host@gmail.com" in msg["From"]
    assert "The LAN Crew" in msg["From"]
    assert msg["Reply-To"] == "crew.host@gmail.com"


def test_admin_smtp_test_endpoint(client, monkeypatch):
    """Admin can send a test email to any valid address (e.g. mail-tester.com)."""
    import mailer

    admin = _admin(client)
    # Without smtp_host configured -> 400
    assert client.post("/api/settings/smtp-test", json={}, headers=admin).status_code == 400

    client.put("/api/settings/smtp_host", json={"value": "smtp.gmail.com"}, headers=admin).raise_for_status()
    sent = []

    def fake_send(db_sess, to_address, subject, body, html_body=None):
        sent.append((to_address, subject, body, html_body))
        return True

    monkeypatch.setattr(mailer, "send_email", fake_send)
    r = client.post("/api/settings/smtp-test", json={"to_address": "check@mail-tester.com"}, headers=admin)
    assert r.status_code == 200
    assert r.json() == {"ok": True, "to": "check@mail-tester.com"}
    assert len(sent) == 1 and sent[0][0] == "check@mail-tester.com"


def test_admin_update_check_offline_fallback(client, monkeypatch):
    import router_settings
    import urllib.request

    admin = _admin(client)
    router_settings._UPDATE_CHECK_CACHE["ts"] = 0.0
    router_settings._UPDATE_CHECK_CACHE["data"] = None

    def fail_open(*args, **kwargs):
        raise OSError("offline")

    monkeypatch.setattr(urllib.request, "urlopen", fail_open)
    r = client.get("/api/settings/update-check?force=true", headers=admin)
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "offline"
    assert data["update_available"] is False
