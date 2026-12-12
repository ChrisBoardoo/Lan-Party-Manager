"""Crew merch (router_merch.py; 1.6.0, roadmap piste B).

An admin lists the crew's merch, each item linking out to the crew's own shop;
members browse it and can declare "I own one". The showcase is off by default,
the catalogue and its photos are capped, every admin write is audited, links
are https only, photos are re-encoded (no metadata survives), and an item or a
deleted account takes its rows along.
"""
import io
import os

import pytest
from PIL import Image
from PIL.PngImagePlugin import PngInfo

import database
import models
import uploads
from conftest import auth_header, login, make_user, run_concurrently
from router_merch import MAX_ITEMS, MAX_PHOTOS, shop_link

LINK = "https://shop.example.com/crew-hoodie"


def _set(client, admin, key, value):
    client.put(f"/api/settings/{key}", json={"value": value}, headers=auth_header(admin)).raise_for_status()


@pytest.fixture
def crew(client):
    make_user("founder", role="admin")
    alice_id = make_user("alice")
    bob_id = make_user("bob")
    return {
        "admin": login(client, "founder"),
        "alice": login(client, "alice"),
        "bob": login(client, "bob"),
        "alice_id": alice_id,
        "bob_id": bob_id,
    }


def _add(client, token, **fields):
    body = {"name": "Crew hoodie", "link_url": LINK, **fields}
    return client.post("/api/merch/", json=body, headers=auth_header(token))


def _list(client, token):
    resp = client.get("/api/merch/", headers=auth_header(token))
    resp.raise_for_status()
    return resp.json()


def _png(text_chunk=None) -> bytes:
    buf = io.BytesIO()
    info = PngInfo()
    if text_chunk:
        info.add_text("Author", text_chunk)
    Image.new("RGB", (64, 48), (255, 61, 0)).save(buf, "PNG", pnginfo=info)
    return buf.getvalue()


def _photo(client, token, item_id, data=None):
    return client.post(
        f"/api/merch/{item_id}/photos",
        files={"file": ("front.png", data or _png(), "image/png")},
        headers=auth_header(token),
    )


def _audit():
    session = database.SessionLocal()
    try:
        return [(a.action, a.details) for a in session.query(models.AuditLog).order_by(models.AuditLog.id)]
    finally:
        session.close()


def _count(model):
    session = database.SessionLocal()
    try:
        return session.query(model).count()
    finally:
        session.close()


def test_off_by_default_members_get_404_admins_fill_it_first(client, crew):
    config = client.get("/api/settings/public-config", headers=auth_header(crew["alice"])).json()
    assert (config["merch_enabled"], config["merch_has_items"]) == (False, False)
    assert client.get("/api/merch/", headers=auth_header(crew["alice"])).status_code == 404
    assert _add(client, crew["admin"]).status_code == 201  # before switching it on
    assert len(_list(client, crew["admin"])) == 1

    _set(client, crew["admin"], "merch_enabled", "true")
    config = client.get("/api/settings/public-config", headers=auth_header(crew["alice"])).json()
    assert (config["merch_enabled"], config["merch_has_items"]) == (True, True)
    assert [i["name"] for i in _list(client, crew["alice"])] == ["Crew hoodie"]


def test_only_an_admin_writes(client, crew):
    _set(client, crew["admin"], "merch_enabled", "true")
    assert _add(client, crew["alice"]).status_code == 403
    item = _add(client, crew["admin"]).json()
    body = {"name": "Crew tee", "link_url": LINK}
    assert client.put(f"/api/merch/{item['id']}", json=body, headers=auth_header(crew["alice"])).status_code == 403
    assert _photo(client, crew["alice"], item["id"]).status_code == 403
    assert client.delete(f"/api/merch/{item['id']}", headers=auth_header(crew["alice"])).status_code == 403
    assert _count(models.MerchItemPhoto) == 0


def test_the_showcase_puts_featured_items_first_then_the_admins_order(client, crew):
    _add(client, crew["admin"], name="Cap", sort_order=2)
    _add(client, crew["admin"], name="Tee", sort_order=1)
    _add(client, crew["admin"], name="Hoodie", sort_order=5, featured=True)
    _add(client, crew["admin"], name="Mug", sort_order=1)
    assert [i["name"] for i in _list(client, crew["admin"])] == ["Hoodie", "Tee", "Mug", "Cap"]


def test_an_item_reads_back_as_typed(client, crew):
    item = _add(
        client, crew["admin"], name="  Crew hoodie ", description="Line one\r\nLine two  ", price_cents=3990,
        link_url="https://www.shop.example.com/p/123?color=black",
    ).json()
    assert item["name"] == "Crew hoodie"
    assert item["description"] == "Line one\nLine two"
    assert item["price_cents"] == 3990
    assert item["link_host"] == "shop.example.com"
    assert (item["photos"], item["owners"], item["owned"]) == ([], [], False)
    blank = _add(client, crew["admin"], description="   ").json()
    assert blank["description"] is None and blank["price_cents"] is None


@pytest.mark.parametrize("typed", [
    "https://shop.spreadshirt.fr/crew/hoodie?color=2",
    "https://example.com",
    " https://shop.example.com/x ",
])
def test_links_it_takes(typed):
    assert shop_link(typed) == typed.strip()


@pytest.mark.parametrize("typed", [
    "http://shop.example.com/x", "javascript:alert(1)", "https://", "shop.example.com/x",
    "https://user:pw@shop.example.com/x", "https://shop example.com/x", "ftp://shop.example.com/x",
    "data:text/html,hi", "https://shop.example.com/" + "x" * 500,
])
def test_links_it_refuses(client, crew, typed):
    assert _add(client, crew["admin"], link_url=typed).status_code == 422


def test_a_refused_link_says_why_in_plain_words(client, crew):
    msg = _add(client, crew["admin"], link_url="http://shop.example.com/x").json()["detail"][0]["msg"]
    assert msg == "Enter the full https:// link of the product page"


@pytest.mark.parametrize("fields", [
    {"name": "   "}, {"name": "x" * 81}, {"name": "two\nlines"}, {"description": "d" * 501},
    {"description": "bell\x07"}, {"price_cents": -1}, {"price_cents": 100_000_01}, {"sort_order": 1001},
])
def test_fields_it_refuses(client, crew, fields):
    assert _add(client, crew["admin"], **fields).status_code == 422


def test_the_catalogue_is_capped(client, crew, monkeypatch):
    import router_merch

    monkeypatch.setattr(router_merch, "MAX_ITEMS", 2)
    assert _add(client, crew["admin"]).status_code == 201
    assert _add(client, crew["admin"]).status_code == 201
    assert _add(client, crew["admin"]).status_code == 409
    assert MAX_ITEMS == 50


def test_photos_are_re_encoded_without_their_metadata_and_capped(client, crew, monkeypatch):
    import router_merch

    item = _add(client, crew["admin"]).json()
    resp = _photo(client, crew["admin"], item["id"], _png(text_chunk="Jane Doe, Lyon"))
    assert resp.status_code == 201
    photo = resp.json()["photos"][0]
    assert photo["url"].startswith("/uploads/merch/merch_") and photo["url"].endswith(".webp")
    path = os.path.join(uploads.UPLOAD_DIR, "merch", os.path.basename(photo["url"]))
    with open(path, "rb") as f:
        assert b"Jane Doe" not in f.read()

    _photo(client, crew["admin"], item["id"])
    assert [p["id"] for p in _list(client, crew["admin"])[0]["photos"]] == [photo["id"], photo["id"] + 1]

    monkeypatch.setattr(router_merch, "MAX_PHOTOS", 2)
    assert _photo(client, crew["admin"], item["id"]).status_code == 409
    assert MAX_PHOTOS == 4
    assert len(os.listdir(os.path.join(uploads.UPLOAD_DIR, "merch"))) == 2


def test_a_file_that_isnt_an_image_is_refused(client, crew):
    item = _add(client, crew["admin"]).json()
    assert _photo(client, crew["admin"], item["id"], b"definitely not a png").status_code == 400
    assert _count(models.MerchItemPhoto) == 0


def test_deleting_a_photo_removes_its_file(client, crew):
    item = _add(client, crew["admin"]).json()
    photo = _photo(client, crew["admin"], item["id"]).json()["photos"][0]
    path = os.path.join(uploads.UPLOAD_DIR, "merch", os.path.basename(photo["url"]))
    assert os.path.exists(path)
    resp = client.delete(f"/api/merch/{item['id']}/photos/{photo['id']}", headers=auth_header(crew["admin"]))
    assert resp.json()["photos"] == []
    assert not os.path.exists(path)
    other = _add(client, crew["admin"]).json()  # a photo id under another item: 404
    photo = _photo(client, crew["admin"], item["id"]).json()["photos"][0]
    assert client.delete(f"/api/merch/{other['id']}/photos/{photo['id']}", headers=auth_header(crew["admin"])).status_code == 404


def test_i_own_one_is_idempotent_and_shows_who_wears_it(client, crew):
    _set(client, crew["admin"], "merch_enabled", "true")
    item = _add(client, crew["admin"]).json()
    url = f"/api/merch/{item['id']}/owned"

    out = client.put(url, json={"size": " L ", "color": "Black"}, headers=auth_header(crew["alice"])).json()
    assert (out["owned"], out["owned_size"], out["owned_color"]) == (True, "L", "Black")
    out = client.put(url, json={"size": "XL"}, headers=auth_header(crew["alice"])).json()
    assert (out["owned_size"], out["owned_color"]) == ("XL", None)
    client.put(url, json={}, headers=auth_header(crew["bob"])).raise_for_status()
    assert _count(models.MerchOwned) == 2

    seen_by_bob = _list(client, crew["bob"])[0]
    assert [o["username"] for o in seen_by_bob["owners"]] == ["alice", "bob"]
    assert (seen_by_bob["owned"], seen_by_bob["owned_size"]) == (True, None)

    out = client.delete(url, headers=auth_header(crew["alice"])).json()
    assert out["owned"] is False and [o["username"] for o in out["owners"]] == ["bob"]
    client.delete(url, headers=auth_header(crew["alice"])).raise_for_status()  # again: no error
    assert client.put(url, json={"size": "x" * 11}, headers=auth_header(crew["bob"])).status_code == 422


def test_i_own_one_is_off_with_the_showcase(client, crew):
    item = _add(client, crew["admin"]).json()
    assert client.put(f"/api/merch/{item['id']}/owned", json={}, headers=auth_header(crew["alice"])).status_code == 404


def test_a_double_click_on_i_own_one_makes_one_row(client, crew):
    _set(client, crew["admin"], "merch_enabled", "true")
    item = _add(client, crew["admin"]).json()

    def click():
        return client.put(f"/api/merch/{item['id']}/owned", json={"size": "M"}, headers=auth_header(crew["alice"])).status_code

    assert run_concurrently(click, click) == [200, 200]
    assert _count(models.MerchOwned) == 1


def test_a_deactivated_member_is_hidden_a_deleted_one_loses_theirs(client, crew):
    _set(client, crew["admin"], "merch_enabled", "true")
    item = _add(client, crew["admin"]).json()
    for who in ("alice", "bob"):
        client.put(f"/api/merch/{item['id']}/owned", json={}, headers=auth_header(crew[who])).raise_for_status()

    client.put(f"/api/users/{crew['alice_id']}/deactivate", headers=auth_header(crew["admin"])).raise_for_status()
    assert [o["username"] for o in _list(client, crew["admin"])[0]["owners"]] == ["bob"]
    assert _count(models.MerchOwned) == 2  # kept: a deactivation can be undone

    client.delete(f"/api/users/{crew['bob_id']}", headers=auth_header(crew["admin"])).raise_for_status()
    assert _list(client, crew["admin"])[0]["owners"] == []
    assert _count(models.MerchOwned) == 1


def test_deleting_an_item_takes_its_photos_and_owners_along(client, crew):
    _set(client, crew["admin"], "merch_enabled", "true")
    item = _add(client, crew["admin"]).json()
    keep = _add(client, crew["admin"], name="Crew cap").json()
    photo = _photo(client, crew["admin"], item["id"]).json()["photos"][0]
    _photo(client, crew["admin"], keep["id"])
    client.put(f"/api/merch/{item['id']}/owned", json={}, headers=auth_header(crew["alice"])).raise_for_status()
    client.put(f"/api/merch/{keep['id']}/owned", json={}, headers=auth_header(crew["alice"])).raise_for_status()

    client.delete(f"/api/merch/{item['id']}", headers=auth_header(crew["admin"])).raise_for_status()
    assert [i["name"] for i in _list(client, crew["admin"])] == ["Crew cap"]
    assert (_count(models.MerchItemPhoto), _count(models.MerchOwned)) == (1, 1)
    assert not os.path.exists(os.path.join(uploads.UPLOAD_DIR, "merch", os.path.basename(photo["url"])))
    assert client.delete(f"/api/merch/{item['id']}", headers=auth_header(crew["admin"])).status_code == 404


def _own(client, token, item_id):
    client.put(f"/api/merch/{item_id}/owned", json={}, headers=auth_header(token)).raise_for_status()


def _badges(client, token, user_id):
    resp = client.get(f"/api/users/{user_id}/badges", headers=auth_header(token))
    resp.raise_for_status()
    return {b["code"]: b["value"] for b in resp.json()}


def test_the_crew_colours_badge_counts_what_a_member_has(client, crew):
    _set(client, crew["admin"], "merch_enabled", "true")
    _set(client, crew["admin"], "recap_enabled", "true")  # profile badges are part of the recap
    hoodie, cap = _add(client, crew["admin"]).json(), _add(client, crew["admin"], name="Crew cap").json()
    assert "crew_colours" not in _badges(client, crew["alice"], crew["alice_id"])
    _own(client, crew["alice"], hoodie["id"])
    _own(client, crew["alice"], cap["id"])
    assert _badges(client, crew["bob"], crew["alice_id"])["crew_colours"] == 2

    _set(client, crew["admin"], "merch_enabled", "false")  # off: no badge, the rows stay
    assert "crew_colours" not in _badges(client, crew["alice"], crew["alice_id"])


def _kiosk(client, admin):
    _set(client, admin, "kiosk_enabled", "true")
    token = client.post("/api/kiosk/admin/token", headers=auth_header(admin)).json()["token"]
    resp = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": token})
    resp.raise_for_status()
    return resp.json()["merch"]


def test_the_kiosk_scene_needs_its_own_switch_and_a_photo(client, crew):
    _set(client, crew["admin"], "merch_enabled", "true")
    hoodie = _add(client, crew["admin"]).json()
    _add(client, crew["admin"], name="No photo yet")
    _photo(client, crew["admin"], hoodie["id"])
    for who in ("alice", "bob"):
        _own(client, crew[who], hoodie["id"])
    assert _kiosk(client, crew["admin"]) == []  # merch on, its kiosk scene not

    _set(client, crew["admin"], "merch_kiosk_enabled", "true")
    client.put(f"/api/users/{crew['bob_id']}/deactivate", headers=auth_header(crew["admin"])).raise_for_status()
    [scene] = _kiosk(client, crew["admin"])
    assert (scene["name"], scene["owners_total"]) == ("Crew hoodie", 1)
    assert scene["photo_url"].startswith("/uploads/merch/")
    assert [o["username"] for o in scene["owners"]] == ["alice"]
    assert set(scene) == {"name", "photo_url", "owners", "owners_total"}  # no price, no link

    _set(client, crew["admin"], "merch_enabled", "false")
    assert _kiosk(client, crew["admin"]) == []


def test_the_recap_names_the_attendees_who_have_one(client, crew):
    from datetime import date

    _set(client, crew["admin"], "merch_enabled", "true")
    _set(client, crew["admin"], "recap_enabled", "true")
    carol_id = make_user("carol")
    session = database.SessionLocal()
    try:
        event = models.LanEvent(title="Summer LAN", start_date=date(2026, 8, 1), end_date=date(2026, 8, 3), created_by=crew["alice_id"])
        session.add(event)
        session.commit()
        event_id = event.id
        for uid in (crew["alice_id"], carol_id):  # bob has one but didn't come
            session.add(models.EventRSVP(event_id=event_id, user_id=uid, status="in"))
        session.commit()
    finally:
        session.close()
    item = _add(client, crew["admin"]).json()
    _own(client, crew["alice"], item["id"])
    _own(client, crew["bob"], item["id"])

    recap = client.get(f"/api/recap/{event_id}", headers=auth_header(crew["bob"])).json()
    assert [p["username"] for p in recap["merch_owners"]] == ["alice"]
    assert set(recap["merch_owners"][0]) == {"user_id", "username", "avatar_url"}

    _set(client, crew["admin"], "merch_enabled", "false")
    assert client.get(f"/api/recap/{event_id}", headers=auth_header(crew["bob"])).json()["merch_owners"] == []


def test_every_admin_write_is_audited(client, crew):
    item = _add(client, crew["admin"], price_cents=3990).json()
    body = {"name": "Crew hoodie", "link_url": LINK, "price_cents": 3490, "featured": True}
    client.put(f"/api/merch/{item['id']}", json=body, headers=auth_header(crew["admin"])).raise_for_status()
    photo = _photo(client, crew["admin"], item["id"]).json()["photos"][0]
    client.delete(f"/api/merch/{item['id']}/photos/{photo['id']}", headers=auth_header(crew["admin"])).raise_for_status()
    client.delete(f"/api/merch/{item['id']}", headers=auth_header(crew["admin"])).raise_for_status()

    assert _audit() == [
        ("merch_added", f"Crew hoodie — {LINK}, from 39.90"),
        ("merch_updated", f"Crew hoodie — {LINK}, from 39.90 → Crew hoodie — {LINK}, from 34.90, featured"),
        ("merch_photo_added", "Crew hoodie — photo 1"),
        ("merch_photo_deleted", "Crew hoodie — a photo"),
        ("merch_deleted", f"Crew hoodie — {LINK}, from 34.90, featured"),
    ]
