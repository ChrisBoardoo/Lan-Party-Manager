"""Every admin lever on the XP / cards economy leaves an audit line (D-5 of the
2026-10-20 review). The review's scenario: an admin names himself a trophy's
winner, reveals it (XP, a booster), un-reveals it — and only the first activity
told anyone. Each step now has its line, with who did it and what changed.

Pinned here: the trophy reveal / un-reveal / winners / deletion, every settings
write (secrets say "changed", never their value), a deleted mini-game score,
the tournament organizer grant, and an admin deleting or re-tagging someone
else's media. A refused write leaves nothing."""
from datetime import date, timedelta

import pytest

import database
import models
from activity import AUDIT_DETAILS_MAX
from conftest import auth_header, login, make_user
from router_settings import ALLOWED_KEYS, SECRET_KEYS, is_secret_setting


# ── Fixtures and helpers ─────────────────────────────────────────────────────

@pytest.fixture
def crew(client):
    """founder (admin), alice and bob, all "in" at a running LAN."""
    ids = {"founder": make_user("founder", role="admin"), "alice": make_user("alice"), "bob": make_user("bob")}
    tokens = {name: login(client, name) for name in ids}
    s = database.SessionLocal()
    try:
        today = date.today()
        event = models.LanEvent(
            title="October LAN", start_date=today, end_date=today + timedelta(days=2), created_by=ids["founder"],
        )
        s.add(event)
        s.commit()
        for uid in ids.values():
            s.add(models.EventRSVP(event_id=event.id, user_id=uid, status="in"))
        s.commit()
        event_id = event.id
    finally:
        s.close()
    return {"ids": ids, "h": {name: auth_header(tok) for name, tok in tokens.items()}, "event_id": event_id}


def _audit(action=None):
    """[(admin_id, action, details)] in write order."""
    s = database.SessionLocal()
    try:
        q = s.query(models.AuditLog)
        if action:
            q = q.filter(models.AuditLog.action == action)
        return [(a.admin_id, a.action, a.details) for a in q.order_by(models.AuditLog.id).all()]
    finally:
        s.close()


def _add(row):
    s = database.SessionLocal()
    try:
        s.add(row)
        s.commit()
        return row.id
    finally:
        s.close()


def _put_setting(client, crew, key, value):
    return client.put(f"/api/settings/{key}", json={"value": value}, headers=crew["h"]["founder"])


def _direct_edition(client, crew):
    h = crew["h"]["founder"]
    trophy = client.post("/api/trophies/", json={"name": "Golden Mouse", "emoji": "🐭"}, headers=h).json()
    resp = client.post(f"/api/trophies/events/{crew['event_id']}", json={"trophy_id": trophy["id"], "mode": "direct"},
                       headers=h)
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _winners(client, crew, edition_id, *names):
    return client.put(
        f"/api/trophies/editions/{edition_id}/winners",
        json={"winners": [{"user_id": crew["ids"][n]} for n in names]}, headers=crew["h"]["founder"],
    )


# ── Trophies ─────────────────────────────────────────────────────────────────

def test_self_award_reveal_and_unreveal_each_leave_a_line(client, crew):
    """The review's scenario, step by step."""
    founder = crew["ids"]["founder"]
    h = crew["h"]["founder"]
    edition = _direct_edition(client, crew)

    assert _winners(client, crew, edition, "founder").status_code == 200
    assert client.post(f"/api/trophies/editions/{edition}/reveal", json={}, headers=h).status_code == 200
    assert client.patch(f"/api/trophies/editions/{edition}", json={"status": "draft"}, headers=h).status_code == 200

    lines = _audit()
    assert [a for _, a, _ in lines] == ["trophy_winners_set", "trophy_revealed", "trophy_unrevealed"]
    assert all(admin_id == founder for admin_id, _, _ in lines)
    assert "Golden Mouse @ October LAN" in lines[0][2] and "draft: nobody → founder" in lines[0][2]
    assert lines[1][2].endswith(": founder")
    assert "founder, back to draft" in lines[2][2]


def test_winners_rewritten_after_the_reveal_say_so_and_count_the_boosters_taken_back(client, crew):
    h = crew["h"]["founder"]
    edition = _direct_edition(client, crew)
    _winners(client, crew, edition, "alice").raise_for_status()
    client.post(f"/api/trophies/editions/{edition}/reveal", json={}, headers=h).raise_for_status()
    # alice's trophy booster, not opened yet.
    _add(models.CardBooster(owner_id=crew["ids"]["alice"], source_type="trophy", source_id=edition,
                            event_id=crew["event_id"], size=5, epic_rate=0.1))

    assert _winners(client, crew, edition, "bob").status_code == 200  # still accepted: behaviour unchanged

    details = _audit("trophy_winners_set")[-1][2]
    assert "revealed: alice → bob" in details
    assert "1 unopened booster taken back" in details


def test_deleting_an_edition_is_audited(client, crew):
    h = crew["h"]["founder"]
    edition = _direct_edition(client, crew)
    _winners(client, crew, edition, "alice", "bob").raise_for_status()
    client.post(f"/api/trophies/editions/{edition}/reveal", json={}, headers=h).raise_for_status()

    # Revealed, it stays (test_trophies.py): the refusal leaves no line.
    assert client.delete(f"/api/trophies/editions/{edition}", headers=h).status_code == 409
    assert _audit("trophy_edition_deleted") == []
    client.patch(f"/api/trophies/editions/{edition}", json={"status": "draft"}, headers=h).raise_for_status()

    assert client.delete(f"/api/trophies/editions/{edition}", headers=h).status_code == 200
    ((admin_id, _, details),) = _audit("trophy_edition_deleted")
    assert admin_id == crew["ids"]["founder"]
    assert "draft: alice, bob" in details


def test_a_refused_trophy_write_leaves_nothing(client, crew):
    edition = _direct_edition(client, crew)
    assert _winners(client, crew, edition, "alice").status_code == 200
    client.post(f"/api/trophies/editions/{edition}/reveal", json={}, headers=crew["h"]["founder"]).raise_for_status()
    before = _audit()
    # A revealed trophy can't lose every winner; unknown members aren't accepted.
    assert _winners(client, crew, edition).status_code == 400
    resp = client.put(f"/api/trophies/editions/{edition}/winners", json={"winners": [{"user_id": 9999}]},
                      headers=crew["h"]["founder"])
    assert resp.status_code == 404
    assert _audit() == before


# ── Settings ─────────────────────────────────────────────────────────────────

def test_a_setting_change_records_the_old_and_new_value_once(client, crew):
    founder = crew["ids"]["founder"]
    assert _put_setting(client, crew, "xp_enabled", "true").status_code == 200
    assert _put_setting(client, crew, "xp_enabled", "true").status_code == 200  # saved again, unchanged
    assert _put_setting(client, crew, "xp_enabled", "false").status_code == 200

    assert _audit("setting_changed") == [
        (founder, "setting_changed", "xp_enabled: (empty) → true"),
        (founder, "setting_changed", "xp_enabled: true → false"),
    ]


def test_cards_since_moved_back_and_its_automatic_first_value_are_audited(client, crew):
    assert _put_setting(client, crew, "cards_enabled", "true").status_code == 200
    s = database.SessionLocal()
    try:
        auto = s.query(models.AppSetting).filter_by(key="cards_since").one().value  # today, instance timezone
    finally:
        s.close()
    assert [d for _, _, d in _audit("setting_changed")] == [
        f"cards_since: (empty) → {auto} (set when cards were switched on)",
        "cards_enabled: (empty) → true",
    ]

    # Moved back: boosters for past LANs. The line says from when to when.
    assert _put_setting(client, crew, "cards_since", "2025-01-01").status_code == 200
    assert _audit("setting_changed")[-1][2] == f"cards_since: {auto} → 2025-01-01"


def test_cards_switched_on_again_after_the_date_was_cleared_reuses_its_row(client, crew):
    # Was a 500: the cleared date keeps an empty row, and switching cards on
    # again added a second cards_since row against the key's unique constraint.
    assert _put_setting(client, crew, "cards_enabled", "true").status_code == 200
    assert _put_setting(client, crew, "cards_since", "").status_code == 200
    assert _put_setting(client, crew, "cards_enabled", "false").status_code == 200
    assert _put_setting(client, crew, "cards_enabled", "true").status_code == 200
    s = database.SessionLocal()
    try:
        rows = s.query(models.AppSetting).filter_by(key="cards_since").all()
    finally:
        s.close()
    assert len(rows) == 1 and rows[0].value  # one row, a date again
    assert _audit("setting_changed")[-2][2] == f"cards_since: (empty) → {rows[0].value} (set when cards were switched on)"


def test_a_refused_setting_leaves_nothing(client, crew):
    assert _put_setting(client, crew, "not_a_key", "x").status_code == 400
    assert _put_setting(client, crew, "currency", "¥").status_code == 400
    assert _put_setting(client, crew, "cards_since", "yesterday").status_code == 400
    assert _audit() == []


@pytest.mark.parametrize("key", sorted(SECRET_KEYS & ALLOWED_KEYS))  # the ones PUT /settings takes
def test_a_secret_setting_never_reaches_the_audit_log(client, crew, key):
    first, second = f"FIRST-{key}-value", f"SECOND-{key}-value"
    for value in (first, second, None):
        assert _put_setting(client, crew, key, value).status_code == 200
    details = [d for _, _, d in _audit("setting_changed")]
    assert details == [f"{key}: set", f"{key}: changed", f"{key}: cleared"]
    listed = client.get("/api/audit/", headers=crew["h"]["founder"]).text
    assert first not in listed and second not in listed


def test_what_counts_as_a_secret():
    # Every settable key named like a credential is covered, listed or not.
    for key in ALLOWED_KEYS:
        if any(word in key for word in ("secret", "password", "api_key", "webhook", "token")):
            assert is_secret_setting(key), key
    # The write-only keys a database copy scrubs (router_backup.SNAPSHOT_SETTINGS).
    assert is_secret_setting("cloud_backup_password") and is_secret_setting("wargaming_application_id")
    assert is_secret_setting("some_future_client_secret")
    for key in ("xp_enabled", "cards_since", "currency", "discord_invite_url", "smtp_host", "twitch_client_id"):
        assert not is_secret_setting(key), key


def test_a_long_value_is_clipped(client, crew):
    template = "📣 {{event_title}} " + "x" * 2000
    assert _put_setting(client, crew, "discord_tpl_announcement", template).status_code == 200
    ((_, _, details),) = _audit("setting_changed")
    assert details.startswith("discord_tpl_announcement: (empty) → 📣")
    assert len(details) <= AUDIT_DETAILS_MAX and "…" in details


# ── Mini-games ───────────────────────────────────────────────────────────────

def test_a_deleted_minigame_score_is_audited(client, crew):
    score_id = _add(models.MiniGameScore(user_id=crew["ids"]["alice"], game="neon-survivor", score=412))
    assert client.delete(f"/api/minigames/scores/{score_id}", headers=crew["h"]["founder"]).status_code == 200
    ((admin_id, _, details),) = _audit("minigame_score_deleted")
    assert admin_id == crew["ids"]["founder"]
    assert details.startswith(f"neon-survivor: 6:52 by alice (score {score_id}")


def test_a_member_cannot_delete_a_score_and_nothing_is_written(client, crew):
    score_id = _add(models.MiniGameScore(user_id=crew["ids"]["alice"], game="neon-survivor", score=10))
    assert client.delete(f"/api/minigames/scores/{score_id}", headers=crew["h"]["alice"]).status_code == 403
    assert _audit() == []


# ── Tournament organizer grant ───────────────────────────────────────────────

def test_the_organizer_grant_is_audited_only_when_it_changes(client, crew):
    alice = crew["ids"]["alice"]
    h = crew["h"]["founder"]

    def grant(value, headers=h):
        return client.put(f"/api/users/{alice}", json={"is_tournament_organizer": value}, headers=headers)

    assert grant(True).status_code == 200
    assert grant(True).status_code == 200  # unchanged
    # alice sending back her own, unchanged value (an older client's form).
    assert grant(True, crew["h"]["alice"]).status_code == 200
    assert grant(False).status_code == 200

    assert _audit("tournament_organizer_changed") == [
        (crew["ids"]["founder"], "tournament_organizer_changed", "User: alice — granted"),
        (crew["ids"]["founder"], "tournament_organizer_changed", "User: alice — removed"),
    ]
    # An ordinary profile edit leaves nothing.
    assert client.put(f"/api/users/{alice}", json={"clothing_size": "L"}, headers=h).status_code == 200
    assert len(_audit()) == 2


# ── Media (photo XP) ─────────────────────────────────────────────────────────

def _media(owner_id, event_id=None):
    return _add(models.MediaItem(
        filename=f"m{owner_id}-{date.today()}.jpg", original_name="shot.jpg", file_type="image",
        mime_type="image/jpeg", file_size=10, url="/uploads/media/x.jpg", event_id=event_id, uploaded_by=owner_id,
    ))


def test_an_admin_deleting_someone_elses_media_is_audited_not_their_own(client, crew):
    h = crew["h"]["founder"]
    own = _media(crew["ids"]["founder"])
    alices = _media(crew["ids"]["alice"], crew["event_id"])
    assert client.delete(f"/api/media/{own}", headers=h).status_code == 200
    assert _audit() == []
    assert client.delete(f"/api/media/{alices}", headers=h).status_code == 200
    assert _audit("media_deleted") == [(crew["ids"]["founder"], "media_deleted", f"1 item of alice (id {alices})")]

    # A member deleting her own photo isn't an admin lever.
    mine = _media(crew["ids"]["bob"])
    assert client.delete(f"/api/media/{mine}", headers=crew["h"]["bob"]).status_code == 200
    assert len(_audit()) == 1


def test_a_bulk_delete_names_whose_items_went(client, crew):
    ids = [_media(crew["ids"]["alice"]), _media(crew["ids"]["alice"]), _media(crew["ids"]["bob"]),
           _media(crew["ids"]["founder"])]
    resp = client.post("/api/media/bulk-delete", json={"ids": ids}, headers=crew["h"]["founder"])
    assert resp.status_code == 200 and resp.json()["deleted"] == 4
    ((_, _, details),) = _audit("media_deleted")
    assert details.startswith("3 items of alice ×2, bob (id ")
    assert str(ids[3]) not in details.split("(id ")[1]  # the admin's own photo isn't listed


def test_an_admin_moving_someone_elses_photo_to_another_lan_is_audited(client, crew):
    h = crew["h"]["founder"]
    photo = _media(crew["ids"]["alice"], crew["event_id"])
    assert client.patch(f"/api/media/{photo}", json={"caption": "gg"}, headers=h).status_code == 200
    assert _audit() == []  # a caption isn't a lever
    assert client.patch(f"/api/media/{photo}", json={"event_id": None}, headers=h).status_code == 200
    assert _audit("media_retagged") == [
        (crew["ids"]["founder"], "media_retagged", f"image {photo} of alice: October LAN → no event"),
    ]
    # alice re-tagging her own photo: no line.
    assert client.patch(f"/api/media/{photo}", json={"event_id": crew["event_id"]},
                        headers=crew["h"]["alice"]).status_code == 200
    assert len(_audit("media_retagged")) == 1
