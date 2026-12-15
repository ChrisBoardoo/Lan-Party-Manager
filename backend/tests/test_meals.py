"""Tests for Event Meals, Chefs & Culinary Memory (1.7.0 Lot 2)."""
import io
from datetime import date, datetime, timedelta

from PIL import Image

import models
import xp as xp_mod
from tests.conftest import auth_header, login, make_user


def _enable_flags(db, *, meals=True, groceries=True, xp=True):
    for key, val in (
        ("meals_enabled", meals),
        ("groceries_enabled", groceries),
        ("xp_enabled", xp),
    ):
        row = db.query(models.AppSetting).filter(models.AppSetting.key == key).first()
        if row:
            row.value = "true" if val else "false"
        else:
            db.add(models.AppSetting(key=key, value="true" if val else "false"))
    db.commit()


def _make_event_with_rsvps(db, admin_id: int, u1: int, u2: int):
    d0 = date.today()
    ev = models.LanEvent(
        title="C'estLaLAN #1",
        start_date=d0,
        end_date=d0 + timedelta(days=4),
        created_by=admin_id,
    )
    db.add(ev)
    db.flush()
    # admin stays full event (d0..d0+4), u1 arrives d0+1..d0+4, u2 stays d0..d0+2
    db.add_all([
        models.EventRSVP(event_id=ev.id, user_id=admin_id, status="in", arrival_date=d0, departure_date=d0 + timedelta(days=4)),
        models.EventRSVP(event_id=ev.id, user_id=u1, status="in", arrival_date=d0 + timedelta(days=1), departure_date=d0 + timedelta(days=4)),
        models.EventRSVP(event_id=ev.id, user_id=u2, status="in", arrival_date=d0, departure_date=d0 + timedelta(days=2)),
    ])
    db.commit()
    return ev.id


def _png_bytes():
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(255, 61, 0)).save(buf, format="PNG")
    return buf.getvalue()


def test_meals_default_off_returns_404(client, db):
    admin_id = make_user("admin", role="admin")
    u1 = make_user("chef1")
    u2 = make_user("eater1")
    eid = _make_event_with_rsvps(db, admin_id, u1, u2)
    tok = login(client, "admin")
    assert client.get(f"/api/meals/event/{eid}", headers=auth_header(tok)).status_code == 404


def test_meals_crud_headcount_likes_xp_groceries_and_photo(client, db):
    admin_id = make_user("admin", role="admin")
    chef_id = make_user("chef1")
    eater_id = make_user("eater1")
    eid = _make_event_with_rsvps(db, admin_id, chef_id, eater_id)
    _enable_flags(db, meals=True, groceries=True, xp=True)

    tok_admin = login(client, "admin")
    tok_chef = login(client, "chef1")
    tok_eater = login(client, "eater1")

    d0 = date.today()
    # Day 0 -> 2 attendees (admin + eater1); Day 1 -> 3 attendees
    r1 = client.post(
        f"/api/meals/event/{eid}",
        json={
            "meal_date": d0.isoformat(),
            "slot": "dinner",
            "title": "Tartiflette",
            "description": "Reblochon fermier",
            "chef_user_id": chef_id,
        },
        headers=auth_header(tok_admin),
    )
    assert r1.status_code == 200
    meal = r1.json()
    assert meal["attendees_count"] == 2
    assert meal["chef_username"] == "chef1"
    mid = meal["id"]

    # Day 1 meal has 3 attendees
    r2 = client.post(
        f"/api/meals/event/{eid}",
        json={"meal_date": (d0 + timedelta(days=1)).isoformat(), "slot": "lunch", "title": "Burgers"},
        headers=auth_header(tok_chef),
    )
    assert r2.status_code == 200
    assert r2.json()["attendees_count"] == 3

    # Chef cannot thank themselves
    assert client.post(f"/api/meals/{mid}/like", headers=auth_header(tok_chef)).status_code == 400

    # Eater and Admin thank the chef -> +10 XP (2 * 5 XP) in chef_thanks
    lk1 = client.post(f"/api/meals/{mid}/like", headers=auth_header(tok_eater))
    assert lk1.status_code == 200
    assert lk1.json()["likes_count"] == 1
    assert lk1.json()["liked_by_me"] is True

    lk2 = client.post(f"/api/meals/{mid}/like", headers=auth_header(tok_admin))
    assert lk2.status_code == 200
    assert lk2.json()["likes_count"] == 2

    chef_xp = xp_mod.user_xp(db, chef_id)
    chef_source = next((s for s in chef_xp.breakdown if s.code == "chef_thanks"), None)
    assert chef_source is not None
    assert chef_source.xp == 10

    # Toggle off eater's like -> back to 5 XP
    lk_off = client.post(f"/api/meals/{mid}/like", headers=auth_header(tok_eater))
    assert lk_off.json()["likes_count"] == 1
    chef_xp2 = xp_mod.user_xp(db, chef_id)
    assert next(s for s in chef_xp2.breakdown if s.code == "chef_thanks").xp == 5

    # Upload dish photo (any crew member can snap it)
    up = client.post(
        f"/api/meals/{mid}/photo",
        files={"file": ("dish.png", _png_bytes(), "image/png")},
        headers=auth_header(tok_eater),
    )
    assert up.status_code == 200
    assert up.json()["photo_url"].startswith("/uploads/meals/")

    # Push ingredients to groceries
    g = client.post(
        f"/api/meals/{mid}/to-groceries",
        json={"items": [{"name": "Reblochon", "quantity": "3"}, {"name": "Pommes de terre", "quantity": "2 kg"}]},
        headers=auth_header(tok_chef),
    )
    assert g.status_code == 200
    assert g.json()["created"] == 2
    groceries = client.get(f"/api/groceries/events/{eid}", headers=auth_header(tok_chef)).json()
    assert groceries["total_count"] == 2
    assert groceries["items"][0]["category"] == "Tartiflette"

    # Non-editor cannot delete photo or meal
    assert client.delete(f"/api/meals/{mid}/photo", headers=auth_header(tok_eater)).status_code == 403
    assert client.delete(f"/api/meals/{mid}", headers=auth_header(tok_eater)).status_code == 403

    # Chef can delete photo & meal
    assert client.delete(f"/api/meals/{mid}/photo", headers=auth_header(tok_chef)).status_code == 200
    assert client.delete(f"/api/meals/{mid}", headers=auth_header(tok_chef)).status_code == 200
    assert len(client.get(f"/api/meals/event/{eid}", headers=auth_header(tok_admin)).json()) == 1


def test_p2_7_chef_freeze_rsvp_guards_date_bounds_and_xp_window(client, db):
    """P2-7: only 'in' attendees create/like meals; dates stay within the event;
    chef_user_id freezes once likes exist (409) & audits edits; XP ignores
    non-'in' likers and likes outside the LAN window."""
    admin_id = make_user("admin", role="admin")
    chef_a = make_user("chefA")
    chef_b = make_user("chefB")
    outsider = make_user("outsider")
    eid = _make_event_with_rsvps(db, admin_id, chef_a, chef_b)
    _enable_flags(db, meals=True, groceries=True, xp=True)

    tok_admin = login(client, "admin")
    tok_a = login(client, "chefA")
    tok_b = login(client, "chefB")
    tok_out = login(client, "outsider")
    d0 = date.today()

    # Outsider (no 'in' RSVP) cannot create or like meals (403).
    assert client.post(
        f"/api/meals/event/{eid}",
        json={"meal_date": d0.isoformat(), "slot": "dinner", "title": "Fake"},
        headers=auth_header(tok_out),
    ).status_code == 403

    # Out-of-range meal date is refused (400).
    assert client.post(
        f"/api/meals/event/{eid}",
        json={"meal_date": (d0 + timedelta(days=10)).isoformat(), "slot": "dinner", "title": "Late"},
        headers=auth_header(tok_admin),
    ).status_code == 400

    # Create meal unassigned, then assign chef_a -> audited, allowed while likes=0.
    r = client.post(
        f"/api/meals/event/{eid}",
        json={"meal_date": d0.isoformat(), "slot": "dinner", "title": "Paella"},
        headers=auth_header(tok_admin),
    )
    assert r.status_code == 200
    mid = r.json()["id"]

    up_ok = client.put(
        f"/api/meals/{mid}",
        json={"chef_user_id": chef_a},
        headers=auth_header(tok_admin),
    )
    assert up_ok.status_code == 200
    assert db.query(models.AuditLog).filter(models.AuditLog.action == "meal_chef_changed").count() == 1

    # Outsider cannot like (403). Attendee chefB likes -> chef_a earns 5 XP.
    assert client.post(f"/api/meals/{mid}/like", headers=auth_header(tok_out)).status_code == 403
    assert client.post(f"/api/meals/{mid}/like", headers=auth_header(tok_b)).status_code == 200

    # Reassigning chef once likes > 0 is blocked with 409 (prevents retroactive XP theft).
    up_locked = client.put(
        f"/api/meals/{mid}",
        json={"chef_user_id": chef_b},
        headers=auth_header(tok_admin),
    )
    assert up_locked.status_code == 409
    assert client.put(
        f"/api/meals/{mid}",
        json={"chef_user_id": chef_b},
        headers=auth_header(tok_a),
    ).status_code == 409

    # Bypass test in xp.py: a non-'in' like or stale post-LAN like grants 0 XP.
    stale_like = models.EventMealLike(
        meal_id=mid,
        user_id=outsider,
        created_at=datetime.utcnow() - timedelta(days=30),
    )
    db.add(stale_like)
    db.commit()
    xp_mod.invalidate_ledger()
    chef_xp = xp_mod.user_xp(db, chef_a)
    assert next(s for s in chef_xp.breakdown if s.code == "chef_thanks").xp == 5

