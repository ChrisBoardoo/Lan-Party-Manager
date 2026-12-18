"""Souvenir decks (souvenirs.py, cards.py) and lot S0 — /api/cards.

The rules pinned here (md/2.features/cards/cards_souvenirs.md §6, decided by
CrossWax on 2026-10-28):
- a draft is for admins only; a deck holds SOUVENIR_DECK_MIN to
  SOUVENIR_DECK_MAX cards, the cap applying from the draft;
- locking is final and happens once: numbers 1 to N with no gap, images copied
  into uploads/cards/, and each attendee gets one Souvenirs booster;
- a Souvenirs booster is SOUVENIR_BOOSTER_SIZE cards, never the same twice,
  nobody excluded; any member may buy one of any locked deck, within the weekly
  cap shared with the Players boosters;
- a locked card can only be withdrawn (an admin, on request; or its photo
  deleted from the gallery): its image goes from every copy, its number stays,
  no booster draws it again;
- an album shows a number the member doesn't hold, and nothing else;
- S0: a Players booster's Epic may be the owner's own face, a common never.
"""
import os
import uuid
from datetime import datetime

import pytest
from PIL import Image

import cards
import database
import media_photos
import models
import souvenirs
import uploads
from cards_rules import EPIC_RATES, SOUVENIR_BOOSTER_SIZE, SOUVENIR_DECK_MAX, SOUVENIR_DECK_MIN
from conftest import run_concurrently
from test_cards import _Rng, _collection, _give_avatar, _h, _me, _open, _reveal_trophy, _set, lan  # noqa: F401
from test_media_photos import _jpeg


# ── Helpers ───────────────────────────────────────────────────────────────────

def _photos(lan, n, *, uploader="alice", file_type="image", data=b"\xff\xd8\xff fake jpeg"):
    """n photos of the LAN in the gallery, files on disk, oldest first. Fake
    bytes by default: only the lighter-image tests decode them."""
    media_dir = os.path.join(uploads.UPLOAD_DIR, "media")
    os.makedirs(media_dir, exist_ok=True)
    s = database.SessionLocal()
    try:
        ids = []
        for i in range(n):
            name = f"media_{uuid.uuid4().hex}.jpg"
            with open(os.path.join(media_dir, name), "wb") as f:
                f.write(data)
            item = models.MediaItem(
                filename=name, original_name=name, file_type=file_type, mime_type="image/jpeg", file_size=12,
                url=f"/uploads/media/{name}", caption=f"Photo {i}", event_id=lan["event_id"],
                uploaded_by=lan["ids"][uploader], created_at=datetime(2026, 10, 15, 12, i % 60),
            )
            s.add(item)
            s.flush()
            ids.append(item.id)
        s.commit()
        return ids
    finally:
        s.close()


def _api(client, lan, who, method, path, **kw):
    return getattr(client, method)(f"/api/cards{path}", headers=_h(lan, who), **kw)


def _ok(resp):
    assert resp.status_code == 200, resp.text
    return resp.json()


def _draft(client, lan, n):
    """A draft of n photo cards. Returns (deck, media ids)."""
    ids = _photos(lan, n)
    _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}"))
    deck = _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/cards/bulk", json={"media_ids": ids}))
    return deck, ids


def _locked(client, lan, n=SOUVENIR_DECK_MIN):
    _, ids = _draft(client, lan, n)
    return _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/lock")), ids


def _souvenir_booster(client, lan, who):
    return next(b for b in _me(client, lan, who)["boosters"] if b["source_type"] == "souvenir")


def _card_file(url):
    return os.path.join(uploads.UPLOAD_DIR, "cards", os.path.basename(url))


# ── Draft ─────────────────────────────────────────────────────────────────────

def test_a_draft_is_for_admins_only(client, lan):
    deck, _ = _draft(client, lan, 3)
    assert deck["status"] == "draft" and [c["number"] for c in deck["cards"]] == [1, 2, 3]
    assert deck["cards"][0]["caption"] == "Photo 0"  # the photo's own caption, prefilled
    assert deck["cards"][0]["preview_url"].startswith("/uploads/media/")

    for path in (f"/decks/{lan['event_id']}", f"/decks/{lan['event_id']}/suggestions"):
        assert _api(client, lan, "alice", "get", path).status_code == 403
    assert _api(client, lan, "alice", "post", f"/decks/{lan['event_id']}").status_code == 403
    assert _ok(_api(client, lan, "alice", "get", "/decks")) == []
    assert _collection(client, lan, "alice", "alice")["decks"] == []
    # A draft's card can't even be asked about.
    face_id = deck["cards"][0]["face_id"]
    assert _api(client, lan, "alice", "post", f"/souvenirs/{face_id}/withdrawal-request",
                json={}).status_code == 404


def test_the_editor_grids_get_the_gallery_thumbnails(client, lan):
    """24 to 64 originals in a grid are tens of MB on the admin's phone: the
    photo picker and the deck's grid get the gallery thumbnail (1.5.1). The
    studio's big card keeps the original (preview_url), to judge the framing."""
    _, ids = _draft(client, lan, SOUVENIR_DECK_MIN)
    thumb = "/uploads/thumbnails/thumb_test.webp"
    s = database.SessionLocal()
    try:
        s.get(models.MediaItem, ids[0]).thumbnail_url = thumb
        s.commit()
    finally:
        s.close()

    cards_by_media = {c["media_id"]: c for c in _ok(_api(client, lan, "founder", "get", f"/decks/{lan['event_id']}"))["cards"]}
    assert cards_by_media[ids[0]]["thumbnail_url"] == thumb
    assert cards_by_media[ids[0]]["preview_url"].startswith("/uploads/media/")
    assert cards_by_media[ids[1]]["thumbnail_url"] is None  # none yet: the grid falls back on the preview
    photos = _ok(_api(client, lan, "founder", "get", f"/decks/{lan['event_id']}/suggestions"))["photos"]
    assert {p["media_id"]: p["thumbnail_url"] for p in photos}[ids[0]] == thumb

    locked = _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/lock"))
    assert all(c["thumbnail_url"] is None and c["image_url"] for c in locked["cards"])  # its own image now


def test_suggestions_put_the_most_reacted_photos_first(client, lan):
    ids = _photos(lan, 3)
    _photos(lan, 1, file_type="video")  # not a card
    s = database.SessionLocal()
    try:
        for who, media in (("bob", ids[2]), ("carol", ids[2]), ("bob", ids[0])):
            s.add(models.MediaReaction(media_id=media, user_id=lan["ids"][who], emoji="🔥"))
        s.commit()
    finally:
        s.close()
    edition = _reveal_trophy(lan, ["alice", "bob"])
    _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}"))
    _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/cards", json={"media_id": ids[0]}))

    got = _ok(_api(client, lan, "founder", "get", f"/decks/{lan['event_id']}/suggestions"))
    assert [(p["media_id"], p["reactions"], p["in_deck"]) for p in got["photos"]] == [
        (ids[2], 2, False), (ids[0], 1, True), (ids[1], 0, False)]
    [trophy] = got["trophies"]
    assert trophy["event_trophy_id"] == edition and trophy["in_deck"] is False
    assert [w["username"] for w in trophy["winners"]] == ["alice", "bob"]


def test_the_cap_applies_from_the_draft(client, lan):
    ids = _photos(lan, SOUVENIR_DECK_MAX + 2)
    eid = lan["event_id"]
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}"))
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards/bulk", json={"media_ids": ids[:60]}))
    # Already-added photos are skipped; past the cap, nothing goes in.
    over = _api(client, lan, "founder", "post", f"/decks/{eid}/cards/bulk", json={"media_ids": ids[55:66]})
    assert over.status_code == 400
    deck = _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards/bulk", json={"media_ids": ids[55:64]}))
    assert len(deck["cards"]) == SOUVENIR_DECK_MAX
    assert _api(client, lan, "founder", "post", f"/decks/{eid}/cards", json={"media_id": ids[64]}).status_code == 400
    # A photo once only.
    assert _api(client, lan, "founder", "post", f"/decks/{eid}/cards/bulk", json={"media_ids": ids[:3]}).status_code == 200
    assert len(_ok(_api(client, lan, "founder", "get", f"/decks/{eid}"))["cards"]) == SOUVENIR_DECK_MAX


def test_order_and_numbers_in_a_draft(client, lan):
    deck, _ = _draft(client, lan, 4)
    faces = [c["face_id"] for c in deck["cards"]]
    deck = _ok(_api(client, lan, "founder", "delete", f"/souvenirs/{faces[1]}"))
    assert [(c["face_id"], c["number"]) for c in deck["cards"]] == [(faces[0], 1), (faces[2], 2), (faces[3], 3)]
    deck = _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{faces[3]}", json={"position": 1}))
    assert [c["face_id"] for c in deck["cards"]] == [faces[3], faces[0], faces[2]]
    assert [c["number"] for c in deck["cards"]] == [1, 2, 3]
    deck = _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{faces[0]}",
                    json={"caption": "  Le carry  ", "emoji": "🔥", "focus_x": 0.3, "focus_y": 0.7}))
    card = next(c for c in deck["cards"] if c["face_id"] == faces[0])
    assert (card["caption"], card["emoji"], card["focus_x"], card["focus_y"]) == ("Le carry", "🔥", 0.3, 0.7)
    assert _api(client, lan, "founder", "patch", f"/souvenirs/{faces[0]}", json={"focus_x": 1.5}).status_code == 422


def test_a_cards_design_is_named_values_only(client, lan):
    deck, _ = _draft(client, lan, 1)
    face = deck["cards"][0]["face_id"]
    design ={"frame": "red", "foil": "holo", "filter": "vintage", "zoom": 1.6,
              "type_line": "Souvenir — Clutch", "flavor": "  Il restait 1 PV.  ", "stat": "4/2"}
    deck = _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{face}", json={"design": design}))
    assert deck["cards"][0]["design"] == {**design, "flavor": "Il restait 1 PV."}
    for bad in ({"frame": "neon"}, {"css": "background:url(x)"}, {"zoom": 9}, {"stat": "12345678901"}):
        resp = _api(client, lan, "founder", "patch", f"/souvenirs/{face}", json={"design": bad})
        assert resp.status_code == 422, bad
    # Defaults fill what's left out; null goes back to the default look.
    deck = _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{face}", json={"design": {"foil": "gold"}}))
    assert deck["cards"][0]["design"] == {"frame": "gold", "foil": "gold", "filter": "none", "zoom": 1.0}
    deck = _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{face}", json={"design": None}))
    assert deck["cards"][0]["design"] is None
    photo = _photos(lan, 1)[0]
    deck = _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/cards",
                    json={"media_id": photo, "design": {"frame": "blue"}}))
    assert deck["cards"][1]["design"]["frame"] == "blue"


def test_texts_take_colours_and_emoji(client, lan):
    deck, _ = _draft(client, lan, 1)
    face = deck["cards"][0]["face_id"]
    design = {"type_line": "Souvenir — 🇫🇷 Clutch", "flavor": "GG 🔥🏆 « Il restait 1 PV. »",
              "stat": "⚔️10/🛡️2", "title_color": "#FFD700", "type_color": "#1a1a1a",
              "flavor_color": "#c0392b", "stat_color": "#ffffff"}
    deck = _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{face}",
                    json={"caption": "Le carry 👑", "design": design}))
    card = deck["cards"][0]
    assert card["caption"] == "Le carry 👑"
    assert card["design"] == {"frame": "gold", "foil": "none", "filter": "none", "zoom": 1.0,
                              **design, "title_color": "#ffd700"}  # colours stored lowercase
    # Only #rrggbb: a colour never carries anything else into a style attribute.
    for bad in ("gold", "#fff", "#ffd70g", "#ffd700; background:url(x)", "#ffd700\n", "url(#ffd700)"):
        resp = _api(client, lan, "founder", "patch", f"/souvenirs/{face}", json={"design": {"title_color": bad}})
        assert resp.status_code == 422, bad


# ── Lock ──────────────────────────────────────────────────────────────────────

def test_lock_refuses_a_deck_out_of_bounds(client, lan):
    _draft(client, lan, SOUVENIR_DECK_MIN - 1)
    resp = _api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/lock")
    assert resp.status_code == 400 and str(SOUVENIR_DECK_MIN) in resp.json()["detail"]
    assert not os.path.exists(os.path.join(uploads.UPLOAD_DIR, "cards"))  # nothing copied


def test_lock_numbers_copies_and_freezes(client, lan):
    deck, _ = _draft(client, lan, SOUVENIR_DECK_MIN + 1)
    _ok(_api(client, lan, "founder", "delete", f"/souvenirs/{deck['cards'][2]['face_id']}"))
    deck = _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/lock"))
    assert deck["status"] == "locked" and deck["locked_at"]
    assert [c["number"] for c in deck["cards"]] == list(range(1, SOUVENIR_DECK_MIN + 1))
    for c in deck["cards"]:
        assert c["image_url"].startswith("/uploads/cards/souvenir_") and os.path.exists(_card_file(c["image_url"]))
        assert c["edition_size"] == SOUVENIR_DECK_MIN

    face = deck["cards"][0]["face_id"]
    eid = lan["event_id"]
    photo = _photos(lan, 1)[0]
    assert _api(client, lan, "founder", "post", f"/decks/{eid}/cards", json={"media_id": photo}).status_code == 409
    assert _api(client, lan, "founder", "delete", f"/souvenirs/{face}").status_code == 409
    assert _api(client, lan, "founder", "patch", f"/souvenirs/{face}", json={"position": 3}).status_code == 409
    assert _api(client, lan, "founder", "post", f"/decks/{eid}/lock").status_code == 409
    # Typos stay fixable.
    fixed = _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{face}", json={"caption": "Fixed"}))
    assert fixed["cards"][0]["caption"] == "Fixed"
    assert [d["size"] for d in _ok(_api(client, lan, "alice", "get", "/decks"))] == [SOUVENIR_DECK_MIN]


def test_two_locks_at_once_lock_once(client, lan):
    _draft(client, lan, SOUVENIR_DECK_MIN)
    lock = lambda: _api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/lock")  # noqa: E731
    statuses = sorted(r.status_code for r in run_concurrently(lock, lock))
    assert statuses == [200, 409], statuses
    copies = [f for f in os.listdir(os.path.join(uploads.UPLOAD_DIR, "cards")) if f.startswith("souvenir_")]
    assert len(copies) == SOUVENIR_DECK_MIN
    s = database.SessionLocal()
    try:
        assert s.query(models.AuditLog).filter_by(action="souvenir_deck_locked").count() == 1
    finally:
        s.close()


# ── Lighter images (roadmap 1.6.0, item 3.0b) ─────────────────────────────────

def _deck_of(client, lan, media_ids):
    eid = lan["event_id"]
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}"))
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards/bulk", json={"media_ids": media_ids}))


def _cards_dir():
    return sorted(os.listdir(os.path.join(uploads.UPLOAD_DIR, "cards")))


def test_a_locked_decks_photos_get_a_lighter_image(client, lan, monkeypatch):
    """The lock copies the gallery's originals; right after its response, each
    copy is replaced by an upright WebP no larger than CARD_LONG_SIDE, and the
    original's copy goes. What can't be decoded keeps its copy. A second pass
    (a restart) changes nothing."""
    monkeypatch.setattr(media_photos, "CARD_LONG_SIDE", 64)
    real = _photos(lan, 2, data=_jpeg(size=(200, 100)))  # stored on its side: displayed 100x200
    fake = _photos(lan, SOUVENIR_DECK_MIN - 2)
    _deck_of(client, lan, real + fake)
    eid = lan["event_id"]
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/lock"))

    by_media = {c["media_id"]: c["image_url"] for c in _ok(_api(client, lan, "founder", "get", f"/decks/{eid}"))["cards"]}
    for media_id in real:
        assert by_media[media_id].startswith(f"/uploads/cards/souvenir_{eid}_") and by_media[media_id].endswith(".webp")
        with Image.open(_card_file(by_media[media_id])) as im:
            assert im.format == "WEBP" and im.size == (32, 64)
    assert all(by_media[media_id].endswith(".jpg") for media_id in fake)
    assert _cards_dir() == sorted(os.path.basename(url) for url in by_media.values())  # one file a card

    souvenirs.lighten_card_images()
    again = {c["media_id"]: c["image_url"] for c in _ok(_api(client, lan, "founder", "get", f"/decks/{eid}"))["cards"]}
    assert again == by_media
    # A drawn copy shows its card's image, whichever it is now.
    drawn = _ok(_open(client, lan, "alice", _souvenir_booster(client, lan, "alice")["id"]))["cards"]
    assert {c["face"]["image_url"] for c in drawn} <= set(by_media.values())


def test_a_card_withdrawn_while_its_image_is_made_keeps_none(client, lan, monkeypatch):
    """The encoding runs without the write lock (seconds a card on a Pi); the
    swap re-reads the card under it. Withdrawn in between: no image, and the
    new file doesn't stay behind."""
    monkeypatch.setattr(media_photos, "CARD_LONG_SIDE", 64)
    photo = _jpeg(size=(200, 100))
    [real] = _photos(lan, 1, data=photo)
    _deck_of(client, lan, [real] + _photos(lan, SOUVENIR_DECK_MIN - 1))
    eid = lan["event_id"]
    monkeypatch.setattr(souvenirs, "make_card_image", lambda data: None)  # the pass after the lock: nothing
    locked = _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/lock"))
    face = next(c["face_id"] for c in locked["cards"] if c["media_id"] == real)

    withdrawn = []

    def withdrawn_meanwhile(data):
        if data == photo:  # this card's image, read before the withdrawal
            withdrawn.append(_ok(_api(client, lan, "founder", "post", f"/souvenirs/{face}/withdraw")))
        return media_photos.make_card_image(data)

    monkeypatch.setattr(souvenirs, "make_card_image", withdrawn_meanwhile)
    souvenirs.lighten_card_images()
    assert len(withdrawn) == 1
    deck = _ok(_api(client, lan, "founder", "get", f"/decks/{eid}"))
    assert next(c for c in deck["cards"] if c["face_id"] == face)["image_url"] is None
    assert _cards_dir() == sorted(os.path.basename(c["image_url"]) for c in deck["cards"] if c["image_url"])


def test_a_photo_deleted_while_its_card_image_is_swapped_leaves_no_file(client, lan, monkeypatch):
    """Its author deletes the photo from the gallery at the worst moment: the
    delete has read the card when the pass wants to publish the new image. The
    delete holds the cards' write lock from its first read, so the swap waits
    for it, then finds the card withdrawn: no image, no file left behind in
    uploads/cards/ (served publicly, nothing would ever delete it)."""
    import threading
    import time

    import card_trades

    monkeypatch.setattr(media_photos, "CARD_LONG_SIDE", 64)
    photo = _jpeg(size=(200, 100))
    [real] = _photos(lan, 1, data=photo)
    _deck_of(client, lan, [real] + _photos(lan, SOUVENIR_DECK_MIN - 1))
    eid = lan["event_id"]
    monkeypatch.setattr(souvenirs, "make_card_image", lambda data: None)  # the pass after the lock: nothing
    locked = _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/lock"))
    face = next(c["face_id"] for c in locked["cards"] if c["media_id"] == real)

    pass_thread = threading.current_thread()
    delete_read, swap_locking = threading.Event(), threading.Event()
    deleted = []

    def delete_photo():
        deleted.append(client.delete(f"/api/media/{real}", headers=_h(lan, "alice")))

    def encode_then_delete(data):
        light = media_photos.make_card_image(data)
        if data == photo:  # this card: the author deletes the photo now
            threading.Thread(target=delete_photo, daemon=True).start()
            assert delete_read.wait(10)
        return light

    real_lock = card_trades.lock

    def lock(db):
        if threading.current_thread() is pass_thread:
            swap_locking.set()
        real_lock(db)

    real_remove = souvenirs.remove_upload

    def remove_once_read(url, subdir=None):
        # withdraw() has read the card and deletes its image: hold on here
        # until the pass goes for the lock, and long enough for its swap to
        # land if nothing kept it out.
        if threading.current_thread() is not pass_thread and not delete_read.is_set():
            delete_read.set()
            assert swap_locking.wait(10)
            time.sleep(0.3)
        real_remove(url, subdir)

    monkeypatch.setattr(souvenirs, "make_card_image", encode_then_delete)
    monkeypatch.setattr(card_trades, "lock", lock)
    monkeypatch.setattr(souvenirs, "remove_upload", remove_once_read)
    souvenirs.lighten_card_images()
    deadline = time.monotonic() + 10
    while not deleted and time.monotonic() < deadline:
        time.sleep(0.02)

    assert [r.status_code for r in deleted] == [200]
    deck = _ok(_api(client, lan, "founder", "get", f"/decks/{eid}"))
    assert next(c for c in deck["cards"] if c["face_id"] == face)["image_url"] is None
    assert _cards_dir() == sorted(os.path.basename(c["image_url"]) for c in deck["cards"] if c["image_url"])


# ── Boosters ──────────────────────────────────────────────────────────────────

def test_each_attendee_gets_one_souvenir_booster(client, lan):
    _locked(client, lan)
    b = _souvenir_booster(client, lan, "alice")
    assert (b["kind"], b["size"], b["epic_rate"]) == ("souvenirs", SOUVENIR_BOOSTER_SIZE, EPIC_RATES["souvenir"])
    assert [x for x in _me(client, lan, "alice")["boosters"] if x["source_type"] == "souvenir"] == [b]
    # nina wasn't at the LAN.
    assert all(x["source_type"] != "souvenir" for x in _me(client, lan, "nina")["boosters"])

    opened = _ok(_open(client, lan, "alice", b["id"]))
    faces = [c["face_id"] for c in opened["cards"]]
    assert len(set(faces)) == SOUVENIR_BOOSTER_SIZE
    assert all(c["face"]["kind"] == "souvenir" and c["face"]["user_id"] is None for c in opened["cards"])
    assert sorted(opened["new_face_ids"]) == sorted(faces) and opened["new_member_ids"] == []


def test_a_souvenirs_booster_is_five_cards_and_excludes_nobody(client, lan, monkeypatch):
    # A trophy's card first in the deck: its winner can draw it.
    edition = _reveal_trophy(lan, ["alice"])
    _give_avatar(lan["ids"]["alice"])
    eid = lan["event_id"]
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}"))
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards", json={"event_trophy_id": edition}))
    ids = _photos(lan, SOUVENIR_DECK_MAX - 1)
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards/bulk", json={"media_ids": ids}))
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/lock"))

    monkeypatch.setattr(cards, "_rng", _Rng(0.99))  # the deck's first five
    opened = _ok(_open(client, lan, "alice", _souvenir_booster(client, lan, "alice")["id"]))
    assert [c["face"]["number"] for c in opened["cards"]] == [1, 2, 3, 4, 5]
    trophy = opened["cards"][0]["face"]
    assert trophy["trophy"] == {"name": "Clutch", "emoji": "🎯", "winners": ["alice"]}
    assert trophy["caption"] == "Clutch" and trophy["emoji"] == "🎯"  # the winners come from the edition
    assert trophy["image_url"].startswith("/uploads/cards/")  # the winner's avatar, copied at the lock

    monkeypatch.setattr(cards, "_rng", _Rng(0.0))
    got = _ok(_open(client, lan, "bob", _souvenir_booster(client, lan, "bob")["id"]))["cards"]
    assert [c["rarity"] for c in got] == ["common"] * 4 + ["epic"]
    feed = client.get("/api/activity/", headers=_h(lan, "carol")).json()
    assert any(a["description"] == "pulled an Epic Souvenir card of LAN #2" for a in feed)


def _xp_for(client, lan, who, trophies):
    _set(client, lan["tok"]["founder"], "xp_enabled", "true")
    _set(client, lan["tok"]["founder"], "trophies_enabled", "true")
    for i in range(trophies):  # 50 XP each
        _reveal_trophy(lan, [who], name=f"Trophy {who} {i}")


def test_anyone_can_buy_souvenirs_within_the_shared_weekly_cap(client, lan):
    deck, _ = _locked(client, lan)
    _xp_for(client, lan, "nina", 6)  # nina wasn't at the LAN
    buy = lambda body=None: _api(client, lan, "nina", "post", "/boosters/buy", json=body)  # noqa: E731
    assert buy({"deck_id": 999}).status_code == 404

    bought = _ok(buy({"deck_id": deck["id"]}))
    [b] = [x for x in bought["boosters"] if x["source_type"] == "purchase"]
    assert (b["kind"], b["size"], b["epic_rate"]) == ("souvenirs", SOUVENIR_BOOSTER_SIZE, EPIC_RATES["purchase"])
    assert _ok(buy())["purchases_left"] == 0  # a Players booster: the cap is shared
    assert buy({"deck_id": deck["id"]}).status_code == 400


def test_a_draft_cant_be_bought(client, lan):
    _draft(client, lan, 3)
    _xp_for(client, lan, "alice", 1)
    s = database.SessionLocal()
    try:
        deck_id = s.query(models.SouvenirDeck.id).scalar()
    finally:
        s.close()
    assert _api(client, lan, "alice", "post", "/boosters/buy", json={"deck_id": deck_id}).status_code == 404


def test_a_member_taken_out_of_the_lan_waits_for_their_souvenir_booster(client, lan):
    _locked(client, lan)
    b = _souvenir_booster(client, lan, "alice")
    resp = client.put(f"/api/events/{lan['event_id']}/rsvps/{lan['ids']['alice']}", json={"status": "out"},
                      headers=_h(lan, "founder"))
    assert resp.status_code == 200, resp.text
    assert all(x["source_type"] != "souvenir" for x in _me(client, lan, "alice")["boosters"])
    assert _open(client, lan, "alice", b["id"]).status_code == 409


# ── Albums ────────────────────────────────────────────────────────────────────

def test_an_album_shows_only_the_numbers_not_held(client, lan, monkeypatch):
    deck, _ = _locked(client, lan)
    monkeypatch.setattr(cards, "_rng", _Rng(0.99))
    _open(client, lan, "alice", _souvenir_booster(client, lan, "alice")["id"])

    col = _collection(client, lan, "bob", "alice")  # the crew reads it too
    [album] = col["decks"]
    assert (album["deck_id"], album["size"], album["collected"]) == (deck["id"], SOUVENIR_DECK_MIN, 5)
    assert [s["count"] for s in album["slots"][:6]] == [1, 1, 1, 1, 1, 0]
    assert album["slots"][5] == {"number": 6, "withdrawn": False, "count": 0, "epic_count": 0, "cards": []}
    assert album["slots"][0]["cards"][0]["face"]["number"] == 1
    # Souvenirs aren't members, but they count in the totals.
    assert all(m["user_id"] is not None for m in col["members"])
    assert col["total_cards"] == 1 + 5  # signature + the Souvenirs booster


# ── Withdrawal ────────────────────────────────────────────────────────────────

def test_withdrawal_on_request_keeps_the_number_and_stops_the_draws(client, lan, monkeypatch):
    deck, _ = _locked(client, lan)
    monkeypatch.setattr(cards, "_rng", _Rng(0.99))
    _open(client, lan, "alice", _souvenir_booster(client, lan, "alice")["id"])
    first = deck["cards"][0]
    face, image = first["face_id"], first["image_url"]

    ask = lambda who: _api(client, lan, who, "post", f"/souvenirs/{face}/withdrawal-request",  # noqa: E731
                           json={"reason": "pas ma meilleure photo"})
    assert _ok(ask("bob")) == {"ok": True}
    assert ask("bob").status_code == 409
    [req] = _ok(_api(client, lan, "founder", "get", "/withdrawal-requests"))
    assert (req["face_id"], req["number"], req["requester"]["username"]) == (face, 1, "bob")
    assert _api(client, lan, "bob", "get", "/withdrawal-requests").status_code == 403
    # Never in the feed the whole crew reads.
    feed = client.get("/api/activity/", headers=_h(lan, "carol")).json()
    assert not any("withdraw" in a["action"] or "withdraw" in (a["description"] or "") for a in feed)

    deck = _ok(_api(client, lan, "founder", "post", f"/souvenirs/{face}/withdraw"))
    assert deck["cards"][0]["withdrawn"] is True and deck["cards"][0]["image_url"] is None
    assert not os.path.exists(_card_file(image))
    assert _ok(_api(client, lan, "founder", "get", "/withdrawal-requests")) == []
    assert ask("carol").status_code == 409  # already withdrawn

    slot = _collection(client, lan, "alice", "alice")["decks"][0]["slots"][0]
    assert slot["withdrawn"] is True and slot["number"] == 1
    assert slot["cards"][0]["face"]["image_url"] is None and slot["cards"][0]["face"]["withdrawn"] is True
    # Never drawn again: the deck's first five are now numbers 2 to 6.
    got = _ok(_open(client, lan, "bob", _souvenir_booster(client, lan, "bob")["id"]))["cards"]
    assert [c["face"]["number"] for c in got] == [2, 3, 4, 5, 6]


def test_a_dismissed_request_can_be_asked_again(client, lan):
    deck, _ = _locked(client, lan)
    face = deck["cards"][1]["face_id"]
    ask = lambda: _api(client, lan, "carol", "post", f"/souvenirs/{face}/withdrawal-request", json={})  # noqa: E731
    _ok(ask())
    [req] = _ok(_api(client, lan, "founder", "get", "/withdrawal-requests"))
    assert _ok(_api(client, lan, "founder", "post", f"/withdrawal-requests/{req['id']}/dismiss")) == {"ok": True}
    assert _api(client, lan, "founder", "post", f"/withdrawal-requests/{req['id']}/dismiss").status_code == 409
    _ok(ask())
    assert len(_ok(_api(client, lan, "founder", "get", f"/decks/{lan['event_id']}"))["requests"]) == 1


def test_two_requests_at_once_file_one(client, lan):
    deck, _ = _locked(client, lan)
    face = deck["cards"][0]["face_id"]
    ask = lambda: _api(client, lan, "bob", "post", f"/souvenirs/{face}/withdrawal-request", json={})  # noqa: E731
    assert sorted(r.status_code for r in run_concurrently(ask, ask)) == [200, 409]


def test_deleting_a_photo_takes_its_card_out_of_a_draft(client, lan):
    _, ids = _draft(client, lan, 4)
    assert client.delete(f"/api/media/{ids[1]}", headers=_h(lan, "alice")).status_code == 200  # its uploader
    resp = client.post("/api/media/bulk-delete", json={"ids": [ids[3]]}, headers=_h(lan, "founder"))
    assert resp.status_code == 200, resp.text
    deck = _ok(_api(client, lan, "founder", "get", f"/decks/{lan['event_id']}"))
    assert [(c["media_id"], c["number"]) for c in deck["cards"]] == [(ids[0], 1), (ids[2], 2)]


def test_deleting_a_photo_withdraws_its_card_from_a_locked_deck(client, lan):
    deck, ids = _locked(client, lan)
    images = [c["image_url"] for c in deck["cards"][:2]]
    assert client.delete(f"/api/media/{ids[0]}", headers=_h(lan, "alice")).status_code == 200
    resp = client.post("/api/media/bulk-delete", json={"ids": [ids[1]]}, headers=_h(lan, "founder"))
    assert resp.status_code == 200, resp.text
    deck = _ok(_api(client, lan, "founder", "get", f"/decks/{lan['event_id']}"))
    assert len(deck["cards"]) == SOUVENIR_DECK_MIN
    assert [c["withdrawn"] for c in deck["cards"][:3]] == [True, True, False]
    assert [c["number"] for c in deck["cards"][:2]] == [1, 2]
    assert not any(os.path.exists(_card_file(u)) for u in images)


# ── Trophy cards ──────────────────────────────────────────────────────────────

def test_a_trophy_with_co_winners_needs_a_photo_and_hides_when_unrevealed(client, lan):
    edition = _reveal_trophy(lan, ["alice", "bob"])
    deck, ids = _draft(client, lan, SOUVENIR_DECK_MIN - 1)
    eid = lan["event_id"]
    deck = _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards", json={"event_trophy_id": edition}))
    card = deck["cards"][-1]
    assert (card["caption"], card["emoji"], card["preview_url"]) == ("Clutch", "🎯", None)
    assert _api(client, lan, "founder", "post", f"/decks/{eid}/cards",
                json={"event_trophy_id": edition}).status_code == 409

    resp = _api(client, lan, "founder", "post", f"/decks/{eid}/lock")
    assert resp.status_code == 400 and "several winners" in resp.json()["detail"]
    extra = _photos(lan, 1)[0]
    _ok(_api(client, lan, "founder", "patch", f"/souvenirs/{card['face_id']}", json={"media_id": extra}))
    deck = _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/lock"))
    assert deck["cards"][-1]["trophy"]["winners"] == ["alice", "bob"]

    resp = client.patch(f"/api/trophies/editions/{edition}", json={"status": "draft"}, headers=_h(lan, "founder"))
    assert resp.status_code == 200, resp.text
    deck = _ok(_api(client, lan, "founder", "get", f"/decks/{eid}"))
    last = deck["cards"][-1]
    assert last["trophy"] is None and last["caption"] == "Clutch"
    assert "alice" not in str(last) and "bob" not in str(last)  # no winner left anywhere on the card


def test_a_deleted_winner_takes_their_avatar_off_the_trophy_card(client, lan):
    edition = _reveal_trophy(lan, ["bob"])
    _give_avatar(lan["ids"]["bob"])
    eid = lan["event_id"]
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}"))
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards", json={"event_trophy_id": edition}))
    ids = _photos(lan, SOUVENIR_DECK_MIN - 1)
    _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/cards/bulk", json={"media_ids": ids}))
    image = _ok(_api(client, lan, "founder", "post", f"/decks/{eid}/lock"))["cards"][0]["image_url"]
    assert image and os.path.exists(_card_file(image))

    assert client.delete(f"/api/users/{lan['ids']['bob']}", headers=_h(lan, "founder")).status_code == 200
    card = _ok(_api(client, lan, "founder", "get", f"/decks/{eid}"))["cards"][0]
    assert card["image_url"] is None and not os.path.exists(_card_file(image))
    assert card["withdrawn"] is False  # the card stays, without the face


# ── Trades: a Souvenir card is a card ─────────────────────────────────────────

def test_souvenir_duplicates_trade_like_any_card(client, lan):
    deck, _ = _locked(client, lan)
    _set(client, lan["tok"]["founder"], "cards_trading_enabled", "true")
    a, b = deck["cards"][0]["face_id"], deck["cards"][1]["face_id"]
    s = database.SessionLocal()
    try:
        for owner, face in (("alice", a), ("alice", a), ("bob", b), ("bob", b)):
            s.add(models.Card(owner_id=lan["ids"][owner], face_id=face, rarity="common", kind="pulled"))
        s.commit()
        give = s.query(models.Card.id).filter_by(owner_id=lan["ids"]["alice"], face_id=a).first()[0]
        take = s.query(models.Card.id).filter_by(owner_id=lan["ids"]["bob"], face_id=b).first()[0]
    finally:
        s.close()
    trade = _ok(client.post("/api/cards/trades", headers=_h(lan, "alice"),
                            json={"recipient_id": lan["ids"]["bob"], "give": [give], "take": [take]}))
    assert trade["give"][0]["face"]["kind"] == "souvenir"
    assert _ok(client.post(f"/api/cards/trades/{trade['id']}/accept", headers=_h(lan, "bob")))["status"] == "accepted"


# ── S0: one's own Epic ────────────────────────────────────────────────────────

def _draws(lan, owner, rate, n):
    """n Players draws for `owner` at the LAN, straight from cards._draw_members:
    the members drawn, by slot."""
    s = database.SessionLocal()
    try:
        user = s.get(models.User, lan["ids"][owner])
        event = s.get(models.LanEvent, lan["event_id"])
        levels = cards._Levels(s)
        out = []
        for _ in range(n):
            faces, epic = cards._draw_members(s, user, event, levels, rate)
            out.append(([f.user_id for f in faces], epic))
        s.rollback()
        return out
    finally:
        s.close()


def test_a_common_is_never_ones_own_face(lan):
    for drawn, epic in _draws(lan, "alice", 0.0, 300):
        assert not epic and lan["ids"]["alice"] not in drawn and len(set(drawn)) == len(drawn)


def test_an_epic_may_be_ones_own_face_and_only_the_epic(lan):
    alice = lan["ids"]["alice"]
    draws = _draws(lan, "alice", 1.0, 400)
    own = [d for d, _ in draws if alice in d]
    # 8 others, 2 cards: the Epic is drawn among 7 others + alice, 1 in 8.
    assert 20 <= len(own) <= 90, len(own)
    assert all(d[-1] == alice and alice not in d[:-1] and len(set(d)) == len(d) for d in own)


def test_own_epic_available_even_without_lan_rsvp(lan):
    # nina has an active account (even without a LAN RSVP): she can pull her own Epic (never common).
    nina = lan["ids"]["nina"]
    draws = _draws(lan, "nina", 1.0, 400)
    own = [d for d, _ in draws if nina in d]
    assert len(own) >= 10
    assert all(d[-1] == nina and nina not in d[:-1] for d in own)


def test_ones_own_epic_is_announced_and_not_new(client, lan, monkeypatch):
    alice = lan["ids"]["alice"]

    class OwnEpic(_Rng):
        def sample(self, pool, k):
            pool = list(pool)
            if k == 1 and pool[-1].id == alice:
                return [pool[-1]]
            return pool[:k]

    # One visit grants her signature card, then draws the LAN's booster.
    monkeypatch.setattr(cards, "_rng", OwnEpic(0.0))
    opened = _ok(_open(client, lan, "alice", _me(client, lan, "alice")["boosters"][0]["id"]))
    assert opened["cards"][-1]["face"]["user_id"] == alice and opened["cards"][-1]["rarity"] == "epic"
    assert alice not in opened["new_member_ids"]
    feed = client.get("/api/activity/", headers=_h(lan, "bob")).json()
    assert any(a["description"] == "pulled their own Epic card" for a in feed)
    mine = next(m for m in _collection(client, lan, "alice", "alice")["members"] if m["user_id"] == alice)
    assert sorted(c["kind"] for c in mine["cards"]) == ["pulled", "signature"]


@pytest.mark.parametrize("bad", [{"media_id": None}, {}])
def test_a_card_needs_a_photo_or_a_trophy(client, lan, bad):
    _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}"))
    assert _api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/cards", json=bad).status_code == 400


def test_a_photo_of_another_lan_or_a_video_is_refused(client, lan):
    video = _photos(lan, 1, file_type="video")[0]
    elsewhere = _photos(lan, 1)[0]
    s = database.SessionLocal()
    try:
        other = models.LanEvent(title="LAN #3", start_date=datetime(2027, 3, 17).date(),
                                end_date=datetime(2027, 3, 21).date(), created_by=lan["ids"]["founder"])
        s.add(other)
        s.flush()
        s.get(models.MediaItem, elsewhere).event_id = other.id
        s.commit()
    finally:
        s.close()
    _ok(_api(client, lan, "founder", "post", f"/decks/{lan['event_id']}"))
    for media in (video, elsewhere):
        assert _api(client, lan, "founder", "post", f"/decks/{lan['event_id']}/cards",
                    json={"media_id": media}).status_code == 400
