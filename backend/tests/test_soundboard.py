"""Tests for Kiosk Soundboard (1.7.0 Lot 4.1)."""
import models
from tests.conftest import auth_header, login, make_user


def _set_settings(db, pairs):
    for key, val in pairs.items():
        row = db.query(models.AppSetting).filter(models.AppSetting.key == key).first()
        if row:
            row.value = val
        else:
            db.add(models.AppSetting(key=key, value=val))
    db.commit()


def test_soundboard_default_off_and_requires_kiosk(client, db):
    make_user("alice")
    tok = login(client, "alice")
    assert client.get("/api/soundboard/status", headers=auth_header(tok)).status_code == 404

    _set_settings(db, {"soundboard_enabled": "true", "kiosk_enabled": "false"})
    assert client.get("/api/soundboard/status", headers=auth_header(tok)).status_code == 404


def test_soundboard_play_cooldown_and_kiosk_summary(client, db):
    make_user("alice")
    make_user("bob")
    tok_alice = login(client, "alice")
    tok_bob = login(client, "bob")

    _set_settings(
        db,
        {
            "kiosk_enabled": "true",
            "kiosk_token": "sb-kiosk-tok",
            "soundboard_enabled": "true",
            "soundboard_cooldown_s": "10",
        },
    )

    # Unknown sound rejected
    assert client.post("/api/soundboard/play/invalid", headers=auth_header(tok_alice)).status_code == 400

    # Play valid jingle
    r1 = client.post("/api/soundboard/play/dinner", headers=auth_header(tok_alice))
    assert r1.status_code == 200
    body = r1.json()
    assert body["last"]["sound_id"] == "dinner"
    assert body["last"]["triggered_by"] == "alice"
    assert body["remaining_s"] == 10

    # Cooldown blocks immediate spam from another user (429)
    assert client.post("/api/soundboard/play/airhorn", headers=auth_header(tok_bob)).status_code == 429

    # Kiosk summary exposes the fresh soundboard trigger
    ks = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": "sb-kiosk-tok"})
    assert ks.status_code == 200
    ev = ks.json()["soundboard_event"]
    assert ev is not None
    assert ev["sound_id"] == "dinner"
    assert ev["triggered_by"] == "alice"
