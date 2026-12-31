"""Tests for the Craving Chat — /api/chat, one continuous thread since 1.6.0.

Covers: the feature flag (admins bypass it); every active member reads and
writes, with or without an RSVP, all year round; the thread spans every LAN,
by date, a page at a time; a new message belongs to the LAN in progress, else
the next, else the latest (none yet: read-only); deleting a LAN keeps its
messages; self-service deletion, replies, the 10-minute edit window, one
reaction per person, mentions of any member, one admin pin for the thread;
link previews wired up (FastAPI's TestClient runs BackgroundTasks before
returning; the fetcher itself is test_link_preview.py's).
"""
import io
from contextlib import contextmanager
from datetime import date, datetime, timedelta

import pytest

import models
import router_chat
from conftest import register, login, auth_header, make_user
from limiter import limiter


@pytest.fixture
def admin(client):
    register(client, "founder", "founder@example.com")
    return login(client, "founder")


def _member(client, username="member"):
    make_user(username, role="user")
    return login(client, username)


def _make_event(client, admin, start_offset_days=10, duration_days=2, title="Summer LAN"):
    start = date.today() + timedelta(days=start_offset_days)
    end = start + timedelta(days=duration_days)
    r = client.post(
        "/api/events/",
        json={"title": title, "start_date": start.isoformat(), "end_date": end.isoformat()},
        headers=auth_header(admin),
    )
    r.raise_for_status()
    return r.json()["id"]


def _post(client, token, content, **extra):
    return client.post("/api/chat/messages", json={"content": content, **extra}, headers=auth_header(token))


def _thread(client, token, **params):
    r = client.get("/api/chat/messages", params=params, headers=auth_header(token))
    assert r.status_code == 200, r.text
    return r.json()


# ── Who, when ────────────────────────────────────────────────────────────────

def test_feature_gate_admin_bypasses_flag(client, admin):
    member = _member(client)
    _make_event(client, admin)
    client.put("/api/settings/craving_chat_enabled", json={"value": "false"}, headers=auth_header(admin)).raise_for_status()
    assert client.get("/api/chat/messages", headers=auth_header(member)).status_code == 404
    assert client.get("/api/chat/messages", headers=auth_header(admin)).status_code == 200
    client.put("/api/settings/craving_chat_enabled", json={"value": "true"}, headers=auth_header(admin)).raise_for_status()
    assert client.get("/api/chat/messages", headers=auth_header(member)).status_code == 200


def test_every_member_writes_all_year_without_an_rsvp(client, admin):
    """CrossWax, 2026-11-25: every active member, all year. Until 1.6.0 only a
    LAN's attendees could, and only around it."""
    member = _member(client)
    _make_event(client, admin, start_offset_days=200)  # far away, never RSVP'd
    r = _post(client, member, "so hyped for this LAN")
    assert r.status_code == 201, r.text
    body = r.json()
    assert (body["content"], body["username"], body["is_mine"]) == ("so hyped for this LAN", "member", True)
    other = _member(client, "other")
    thread = _thread(client, other)
    assert [m["content"] for m in thread["messages"]] == ["so hyped for this LAN"]
    assert thread["messages"][0]["is_mine"] is False and thread["can_write"] is True


def test_without_any_lan_the_thread_is_read_only(client, admin):
    member = _member(client)
    thread = _thread(client, member)
    assert (thread["messages"], thread["lans"], thread["can_write"]) == ([], [], False)
    assert _post(client, member, "hello?").status_code == 409


def test_a_new_message_goes_to_the_lan_in_progress_else_the_next_else_the_latest(client, admin, db):
    today = date.today()

    def lan(title, start, end):
        event = models.LanEvent(title=title, start_date=today + timedelta(days=start),
                                end_date=today + timedelta(days=end), created_by=1)
        db.add(event)
        db.commit()
        return event.id

    past = lan("Past", -40, -38)
    assert router_chat.thread_event(db).id == past  # only a past LAN: the latest
    lan("Later", 60, 62)
    soon = lan("Soon", 20, 22)
    assert router_chat.thread_event(db).id == soon  # the next one
    now = lan("Now", -1, 1)
    assert router_chat.thread_event(db).id == now  # the one in progress
    assert router_chat.thread_event(db, exclude_id=now).id == soon


def test_one_thread_across_lans_with_their_dates_for_the_separators(client, admin, db):
    first = _make_event(client, admin, start_offset_days=-60, title="LAN #1")
    second = _make_event(client, admin, start_offset_days=30, title="LAN #2")
    member = _member(client)
    # A message of the first LAN's old room, then a new one.
    then = datetime.utcnow() - timedelta(days=58)
    db.add(models.ChatMessage(event_id=first, user_id=1, content="GG la #1", created_at=then, updated_at=then))
    db.commit()
    new = _post(client, member, "Vivement la #2").json()
    assert new["event_id"] == second
    thread = _thread(client, member)
    assert [m["content"] for m in thread["messages"]] == ["GG la #1", "Vivement la #2"]
    assert [(lan["id"], lan["title"]) for lan in thread["lans"]] == [(first, "LAN #1"), (second, "LAN #2")]
    assert {m["username"] for m in thread["members"]} == {"founder", "member"}


def test_the_history_comes_a_page_at_a_time(client, admin):
    _make_event(client, admin)
    member = _member(client)
    ids = [_post(client, member, f"message {n}").json()["id"] for n in range(5)]
    page = _thread(client, member, limit=2)
    assert ([m["id"] for m in page["messages"]], page["has_more"]) == (ids[3:], True)
    older = _thread(client, member, limit=2, before_id=ids[3])
    assert ([m["id"] for m in older["messages"]], older["has_more"]) == (ids[1:3], True)
    oldest = _thread(client, member, limit=2, before_id=ids[1])
    assert ([m["id"] for m in oldest["messages"]], oldest["has_more"]) == (ids[:1], False)


def test_members_listed_are_the_active_ones(client, admin, db):
    _make_event(client, admin)
    member = _member(client)
    gone = make_user("gone")
    db.get(models.User, gone).is_active = False
    db.commit()
    assert "gone" not in {m["username"] for m in _thread(client, member)["members"]}


def test_deleting_a_lan_keeps_its_messages_until_the_last_one(client, admin):
    first = _make_event(client, admin, start_offset_days=5, title="LAN A")
    member = _member(client)
    msg = _post(client, member, "écrit pendant la LAN A").json()
    assert msg["event_id"] == first
    second = _make_event(client, admin, start_offset_days=40, title="LAN B")
    assert client.delete(f"/api/events/{first}", headers=auth_header(admin)).status_code in (200, 204)
    thread = _thread(client, member)
    assert [(m["id"], m["event_id"]) for m in thread["messages"]] == [(msg["id"], second)]
    # The last LAN goes: nothing left to hold the thread, its messages go too.
    assert client.delete(f"/api/events/{second}", headers=auth_header(admin)).status_code in (200, 204)
    assert _thread(client, member)["messages"] == []


# ── Messages ─────────────────────────────────────────────────────────────────

def test_delete_own_message_only(client, admin):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    msg_id = _post(client, member, "craving pizza").json()["id"]
    assert client.delete(f"/api/chat/messages/{msg_id}", headers=auth_header(other)).status_code == 403
    assert client.delete(f"/api/chat/messages/{msg_id}", headers=auth_header(member)).status_code == 200
    assert _thread(client, member)["messages"] == []


def test_reply_preview_to_any_message_of_the_thread(client, admin):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    original = _post(client, member, "who's bringing snacks").json()
    body = _post(client, other, "I got chips", reply_to_id=original["id"]).json()
    assert (body["reply_to"]["id"], body["reply_to"]["username"], body["reply_to"]["content"]) == (
        original["id"], "member", "who's bringing snacks",
    )
    assert _post(client, other, "nope", reply_to_id=99999).status_code == 400


def test_edit_within_window_and_after_owner_only(client, admin, db):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    msg = _post(client, member, "typo pls ignroe").json()
    assert client.patch(f"/api/chat/messages/{msg['id']}", json={"content": "nope"},
                        headers=auth_header(other)).status_code == 403
    edited = client.patch(f"/api/chat/messages/{msg['id']}", json={"content": "typo pls ignore"},
                          headers=auth_header(member))
    assert edited.status_code == 200
    assert edited.json()["content"] == "typo pls ignore" and edited.json()["edited_at"] is not None
    db.get(models.ChatMessage, msg["id"]).created_at = datetime.utcnow() - timedelta(minutes=11)
    db.commit()
    assert client.patch(f"/api/chat/messages/{msg['id']}", json={"content": "too late"},
                        headers=auth_header(member)).status_code == 403


def test_reactions_one_per_person_toggle_and_replace(client, admin):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    msg_id = _post(client, member, "craving tacos").json()["id"]

    def react(token, emoji):
        return client.post(f"/api/chat/messages/{msg_id}/react", json={"emoji": emoji}, headers=auth_header(token))

    assert react(other, "🌮").json()["reactions"] == [{"emoji": "🌮", "count": 1, "mine": True, "users": ["other"]}]
    assert react(other, "🌮").json()["reactions"] == []  # same again: removed
    react(other, "🔥")
    final = react(other, "❤️").json()["reactions"]  # replaced, not stacked
    assert [(r["emoji"], r["count"], r["users"]) for r in final] == [("❤️", 1, ["other"])]
    tally = react(member, "❤️").json()["reactions"][0]
    assert (tally["emoji"], tally["count"], tally["users"]) == ("❤️", 2, ["member", "other"])


def test_link_in_message_never_gets_an_ssrf_preview(client, admin):
    """The background fetch runs (inline under TestClient) and tries the URL,
    but the target is on the SSRF blocklist: no preview, no error."""
    _make_event(client, admin)
    member = _member(client)
    posted = _post(client, member, "check this out http://127.0.0.1:1/nope")
    assert posted.status_code == 201 and posted.json()["link_preview"] is None
    assert _thread(client, member)["messages"][0]["link_preview"] is None


def test_editing_away_a_link_clears_its_preview(client, admin):
    _make_event(client, admin)
    member = _member(client)
    msg = _post(client, member, "link: http://127.0.0.1:1/nope").json()
    edited = client.patch(f"/api/chat/messages/{msg['id']}", json={"content": "never mind, no link anymore"},
                          headers=auth_header(member))
    assert edited.status_code == 200 and edited.json()["link_preview"] is None



def test_a_deleted_message_reaches_the_open_sockets(client, admin):
    """Lot 1, point 7: a deleted row leaves nothing for the updated_at poll, so
    the next tick of every open socket pushes its id."""
    _make_event(client, admin)
    member = _member(client)
    msg = _post(client, member, "oops, wrong chat").json()
    since = datetime.utcnow() - timedelta(seconds=1)
    assert client.delete(f"/api/chat/messages/{msg['id']}", headers=auth_header(member)).status_code == 200
    ok, _, _, _, gone = router_chat._poll_chat(1, 0, since, None, 1)
    # Other tests of this process may have deleted messages within that second.
    assert ok and msg["id"] in gone
    _, _, _, _, later = router_chat._poll_chat(1, 0, datetime.utcnow(), None, 1)
    assert msg["id"] not in (later or [])

# ── Mentions ─────────────────────────────────────────────────────────────────

def test_mention_notifies_only_the_mentioned_member(client, admin):
    """Any member can be mentioned now, at a LAN or not."""
    _make_event(client, admin)
    member, other, bystander = _member(client), _member(client, "other"), _member(client, "bystander")
    posted = _post(client, member, "hey @other, bring the router")
    assert [m["username"] for m in posted.json()["mentions"]] == ["other"]
    assert any(e["action"] == "chat_mention" for e in client.get("/api/activity/", headers=auth_header(other)).json())
    assert not any(e["action"] == "chat_mention"
                   for e in client.get("/api/activity/", headers=auth_header(bystander)).json())


def test_mention_matches_full_username_not_a_prefix(client, admin):
    _make_event(client, admin)
    member = _member(client)
    make_user("Cross")
    make_user("CrossWax")
    posted = _post(client, member, "yo @CrossWax you around?")
    assert [m["username"] for m in posted.json()["mentions"]] == ["CrossWax"]


def test_edit_recomputes_mentions_without_renotifying(client, admin):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    msg = _post(client, member, "no mentions yet").json()
    edited = client.patch(f"/api/chat/messages/{msg['id']}", json={"content": "actually @other check this"},
                          headers=auth_header(member))
    assert [m["username"] for m in edited.json()["mentions"]] == ["other"]
    assert not any(e["action"] == "chat_mention" for e in client.get("/api/activity/", headers=auth_header(other)).json())


# ── Pin ──────────────────────────────────────────────────────────────────────

def test_one_pin_for_the_thread_admin_only(client, admin):
    _make_event(client, admin)
    member = _member(client)
    msg = _post(client, member, "meet at the north entrance").json()
    assert client.get("/api/chat/pinned", headers=auth_header(member)).json() is None
    assert client.post(f"/api/chat/pin/{msg['id']}", headers=auth_header(member)).status_code == 403
    pinned = client.post(f"/api/chat/pin/{msg['id']}", headers=auth_header(admin))
    assert pinned.status_code == 200 and pinned.json()["content"] == "meet at the north entrance"
    assert client.get("/api/chat/pinned", headers=auth_header(member)).json()["id"] == msg["id"]
    assert client.delete("/api/chat/pin", headers=auth_header(member)).status_code == 403
    assert client.delete("/api/chat/pin", headers=auth_header(admin)).status_code == 200
    assert client.get("/api/chat/pinned", headers=auth_header(member)).json() is None


def test_deleting_the_pinned_message_unpins_it(client, admin):
    _make_event(client, admin)
    member = _member(client)
    msg = _post(client, member, "rules of the LAN").json()
    client.post(f"/api/chat/pin/{msg['id']}", headers=auth_header(admin)).raise_for_status()
    assert client.delete(f"/api/chat/messages/{msg['id']}", headers=auth_header(member)).status_code == 200
    assert client.get("/api/chat/pinned", headers=auth_header(member)).json() is None


def test_public_config_exposes_craving_chat_flag_and_no_window_any_more(client, admin):
    cfg = client.get("/api/settings/public-config", headers=auth_header(admin)).json()
    assert cfg["craving_chat_enabled"] is True  # default ON, opt-out
    assert not any(k.startswith("craving_chat_") and k != "craving_chat_enabled" for k in cfg)
    assert client.put("/api/settings/craving_chat_always_open", json={"value": "true"},
                      headers=auth_header(admin)).status_code == 400
    client.put("/api/settings/craving_chat_enabled", json={"value": "false"}, headers=auth_header(admin)).raise_for_status()
    assert client.get("/api/settings/public-config", headers=auth_header(admin)).json()["craving_chat_enabled"] is False


# ── Lot 2: unread, seen by, notifications ────────────────────────────────────

def _unread(client, token):
    return client.get("/api/chat/unread", headers=auth_header(token)).json()


def test_unread_counts_the_others_messages_and_reading_only_moves_forward(client, admin):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    assert _unread(client, member) == {"count": 0, "notify_all": False}
    first = _post(client, other, "one").json()
    second = _post(client, other, "two").json()
    _post(client, member, "mine")  # my own message never counts, and reads what came before it
    assert _unread(client, member)["count"] == 0
    third = _post(client, other, "three").json()
    assert _unread(client, member)["count"] == 1
    assert client.post("/api/chat/read", json={"message_id": third["id"]}, headers=auth_header(member)).json()["count"] == 0
    # An older tab catching up can't put me back.
    client.post("/api/chat/read", json={"message_id": first["id"]}, headers=auth_header(member))
    assert _unread(client, member)["count"] == 0
    assert _thread(client, member)["last_read_id"] == third["id"]
    assert second["id"] < third["id"]


def test_seen_by_counts_who_read_my_latest_message(client, admin):
    _make_event(client, admin)
    member, other, third = _member(client), _member(client, "other"), _member(client, "third")
    msg = _post(client, member, "who's in?").json()
    assert _thread(client, member)["seen_by"] == {"message_id": msg["id"], "count": 0}
    client.post("/api/chat/read", json={"message_id": msg["id"]}, headers=auth_header(other))
    assert _thread(client, member)["seen_by"] == {"message_id": msg["id"], "count": 1}
    assert _thread(client, third)["seen_by"] is None  # never wrote


def test_every_message_notifies_only_who_asked_and_at_most_every_ten_minutes(client, admin, db):
    _make_event(client, admin)
    member, fan, quiet = _member(client), _member(client, "fan"), _member(client, "quiet")
    assert client.put("/api/chat/notify", json={"enabled": True}, headers=auth_header(fan)).json()["notify_all"] is True

    def notified(token):
        return [e for e in client.get("/api/activity/", headers=auth_header(token)).json() if e["action"] == "chat_message"]

    _post(client, member, "ce soir ARAM ?")
    _post(client, member, "qui est chaud ?")  # within ten minutes: no second one
    assert len(notified(fan)) == 1 and notified(quiet) == []
    # Ten minutes later: the next message notifies again.
    row = db.get(models.ChatRead, db.query(models.User.id).filter(models.User.username == "fan").scalar())
    row.last_notified_at = datetime.utcnow() - router_chat.NOTIFY_EVERY - timedelta(seconds=1)
    db.commit()
    _post(client, member, "allez")
    assert len(notified(fan)) == 2
    # A mention notifies once, as a mention.
    db.get(models.ChatRead, row.user_id).last_notified_at = None
    db.commit()
    _post(client, member, "@fan tu viens ?")
    assert len(notified(fan)) == 2


# ── Lot 3: photos, GIFs, polls ───────────────────────────────────────────────

def _image(client, token, data, name="photo.jpg", mime="image/jpeg", **form):
    return client.post(
        "/api/chat/messages/image", files={"file": (name, data, mime)}, data=form, headers=auth_header(token),
    )


def _stored(url):
    import os

    import uploads
    return os.path.join(uploads.UPLOAD_DIR, "chat", os.path.basename(url))


def _gif(size=(40, 30), frames=2) -> bytes:
    import io

    from PIL import Image
    images = [Image.new("P", size, color) for color in range(frames)]
    buf = io.BytesIO()
    images[0].save(buf, "GIF", save_all=True, append_images=images[1:], duration=100, loop=0)
    return buf.getvalue()


def test_a_photo_is_reencoded_without_where_it_was_taken(client, admin):
    import os

    from PIL import Image
    from test_media_photos import _has_gps, _jpeg

    _make_event(client, admin)
    member = _member(client)
    original = _jpeg()
    assert _has_gps(original)
    r = _image(client, member, original)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["content"] == "" and body["image_url"].startswith("/uploads/chat/") and body["image_url"].endswith(".webp")
    with open(_stored(body["image_url"]), "rb") as f:
        stored = f.read()
    with Image.open(io.BytesIO(stored)) as im:
        assert im.format == "WEBP"
    assert not _has_gps(stored) and b"PhoneMaker" not in stored
    assert _thread(client, _member(client, "other"))["messages"][0]["image_url"] == body["image_url"]
    # Deleting the message deletes its file.
    assert client.delete(f"/api/chat/messages/{body['id']}", headers=auth_header(member)).status_code == 200
    assert not os.path.exists(_stored(body["image_url"]))


def test_a_gif_is_kept_as_sent_with_its_caption_and_mentions(client, admin):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    gif = _gif()
    r = _image(client, member, gif, name="lol.gif", mime="image/gif", content="  @other regarde  ")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["image_url"].endswith(".gif") and body["content"] == "@other regarde"
    assert [m["username"] for m in body["mentions"]] == ["other"]
    with open(_stored(body["image_url"]), "rb") as f:
        assert f.read() == gif
    # A reply to it says it was a picture, even without a caption.
    photo = _image(client, member, gif, name="x.gif", mime="image/gif").json()
    reply = _post(client, other, "trop bien", reply_to_id=photo["id"]).json()
    assert reply["reply_to"]["has_image"] is True and reply["reply_to"]["content"] == ""


def test_what_isnt_a_picture_or_is_too_big_is_refused(client, admin, monkeypatch):
    import os

    import uploads

    _make_event(client, admin)
    member = _member(client)
    assert _image(client, member, b"not an image at all, just text", name="x.jpg").status_code == 400
    # A GIF's screen is capped: the browsers decode every frame of it.
    big = _gif(size=(2100, 2000), frames=1)
    assert _image(client, member, big, name="big.gif", mime="image/gif").status_code == 400
    monkeypatch.setattr(uploads, "MAX_GIF_PIXELS", 10_000_000)
    assert _image(client, member, big, name="big.gif", mime="image/gif").status_code == 201
    # A caption past the limit, before anything is read or stored.
    long = _image(client, member, _gif(), name="x.gif", mime="image/gif", content="x" * 2001)
    assert long.status_code == 400
    chat_dir = os.path.join(uploads.UPLOAD_DIR, "chat")
    assert len(os.listdir(chat_dir)) == 1
    assert len(_thread(client, member)["messages"]) == 1


def test_no_picture_without_a_lan_or_with_the_chat_off(client, admin):
    member = _member(client)
    assert _image(client, member, _gif(), name="x.gif", mime="image/gif").status_code == 409
    _make_event(client, admin)
    client.put("/api/settings/craving_chat_enabled", json={"value": "false"}, headers=auth_header(admin)).raise_for_status()
    assert _image(client, member, _gif(), name="x.gif", mime="image/gif").status_code == 404


def _poll(client, token, question="ARAM ce soir ?", options=("Oui", "Non", "Peut-être")):
    r = _post(client, token, question, poll_options=list(options))
    assert r.status_code == 201, r.text
    return r.json()


def _vote(client, token, message_id, option_id):
    return client.post(f"/api/chat/messages/{message_id}/vote", json={"option_id": option_id}, headers=auth_header(token))


def test_a_poll_is_a_question_with_two_to_six_choices(client, admin):
    _make_event(client, admin)
    member = _member(client)
    poll = _poll(client, member, options=("Oui", "  Non  merci "))
    assert poll["content"] == "ARAM ce soir ?"
    assert [(o["label"], o["count"]) for o in poll["poll"]["options"]] == [("Oui", 0), ("Non merci", 0)]
    assert (poll["poll"]["total"], poll["poll"]["my_option_id"]) == (0, None)
    for bad in (["Oui"], [str(n) for n in range(7)], ["Oui", " oui "], ["Oui", ""], ["Oui", "x" * 61]):
        assert _post(client, member, "?", poll_options=bad).status_code == 422, bad
    plain = _post(client, member, "pas un sondage").json()
    assert plain["poll"] is None and plain["image_url"] is None


def test_one_vote_each_that_moves_or_is_taken_back(client, admin, db):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    poll = _poll(client, member)
    yes, no, maybe = (o["id"] for o in poll["poll"]["options"])
    before = db.get(models.ChatMessage, poll["id"]).updated_at

    body = _vote(client, other, poll["id"], yes).json()
    assert ([o["count"] for o in body["poll"]["options"]], body["poll"]["my_option_id"]) == ([1, 0, 0], yes)
    db.expire_all()
    assert db.get(models.ChatMessage, poll["id"]).updated_at > before  # every open chat gets it
    _vote(client, member, poll["id"], yes)
    body = _vote(client, other, poll["id"], no).json()  # moves
    assert ([o["count"] for o in body["poll"]["options"]], body["poll"]["total"]) == ([1, 1, 0], 2)
    body = _vote(client, other, poll["id"], no).json()  # the same again: taken back
    assert ([o["count"] for o in body["poll"]["options"]], body["poll"]["my_option_id"]) == ([1, 0, 0], None)
    # Members see counts, their own choice, and who voted for each option.
    mine = _thread(client, member)["messages"][0]["poll"]
    assert (mine["my_option_id"], mine["total"]) == (yes, 1)
    assert mine["options"][0]["voters"] == ["member"]
    assert mine["expires_at"] is None and mine["closed"] is False

    # Poll duration sets expires_at and blocks votes once expired.
    timed = _post(client, member, "Speedrun ?", poll_options=["Go", "Nope"], poll_duration_minutes=15)
    assert timed.status_code == 201, timed.text
    timed_body = timed.json()
    assert timed_body["poll"]["expires_at"] is not None and timed_body["poll"]["closed"] is False
    row = db.get(models.ChatMessage, timed_body["id"])
    row.poll_expires_at = datetime.utcnow() - timedelta(minutes=1)
    db.commit()
    assert _vote(client, other, timed_body["id"], timed_body["poll"]["options"][0]["id"]).status_code == 400
    closed_view = _thread(client, other)["messages"][-1]["poll"]
    assert closed_view["closed"] is True

    other_poll = _poll(client, other, "Pizza ?", ("Oui", "Non"))
    assert _vote(client, member, poll["id"], other_poll["poll"]["options"][0]["id"]).status_code == 400
    plain = _post(client, member, "pas un sondage").json()
    assert _vote(client, member, plain["id"], maybe).status_code == 400
    assert _vote(client, member, 9999, maybe).status_code == 404


def test_two_votes_at_once_leave_one(client, admin, db):
    from conftest import run_concurrently

    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    poll = _poll(client, member)
    yes, no, _ = (o["id"] for o in poll["poll"]["options"])
    results = run_concurrently(lambda: _vote(client, other, poll["id"], yes), lambda: _vote(client, other, poll["id"], no))
    assert [r.status_code for r in results] == [200, 200], [r.text for r in results]
    votes = db.query(models.ChatPollVote).filter(models.ChatPollVote.message_id == poll["id"]).all()
    assert len(votes) == 1 and votes[0].option_id in (yes, no)


def test_deleting_a_poll_or_the_last_lan_takes_choices_votes_and_pictures(client, admin, db):
    import os

    first = _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    poll = _poll(client, member)
    _vote(client, other, poll["id"], poll["poll"]["options"][0]["id"])
    assert client.delete(f"/api/chat/messages/{poll['id']}", headers=auth_header(member)).status_code == 200
    assert db.query(models.ChatPollOption).count() == 0 and db.query(models.ChatPollVote).count() == 0

    poll = _poll(client, member)
    _vote(client, other, poll["id"], poll["poll"]["options"][1]["id"])
    photo = _image(client, other, _gif(), name="x.gif", mime="image/gif").json()
    assert os.path.exists(_stored(photo["image_url"]))
    assert client.delete(f"/api/events/{first}", headers=auth_header(admin)).status_code in (200, 204)
    db.expire_all()
    assert db.query(models.ChatMessage).count() == 0
    assert db.query(models.ChatPollOption).count() == 0 and db.query(models.ChatPollVote).count() == 0
    assert not os.path.exists(_stored(photo["image_url"]))


# ── Second review of November 2026 (1.6.0-rc6) ───────────────────────────────

@contextmanager
def _rate_limited():
    """The limiter is off for the suite (conftest); on here, from empty buckets."""
    limiter.reset()
    limiter.enabled = True
    try:
        yield
    finally:
        limiter.enabled = False
        limiter.reset()


def test_a_read_mark_never_goes_past_the_latest_message(client, admin):
    """A mark far beyond the thread would count every future message as read:
    the badge would never come back."""
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    first = _post(client, other, "one").json()
    r = client.post("/api/chat/read", json={"message_id": 10**12}, headers=auth_header(member))
    assert r.status_code == 200 and r.json()["count"] == 0
    assert _thread(client, member)["last_read_id"] == first["id"]
    _post(client, other, "two")
    assert _unread(client, member)["count"] == 1


def test_the_socket_poll_reads_through_the_updated_at_index(client, admin, db):
    """Every open socket runs this query every 2 s: it must not walk the
    table. An ORDER BY id made SQLite do exactly that."""
    _make_event(client, admin)
    member = _member(client)
    since = datetime.utcnow() - timedelta(seconds=5)
    ids = [_post(client, member, f"message {i}").json()["id"] for i in range(3)]
    query = router_chat._changed_since(db, since).statement.compile(db.bind, compile_kwargs={"literal_binds": True})
    plan = " ".join(row[-1] for row in db.connection().exec_driver_sql(f"EXPLAIN QUERY PLAN {query}").all())
    assert "ix_chat_messages_updated_at" in plan and "SCAN" not in plan, plan
    # …and what it pushes is still in the thread's order.
    ok, _, items, _, _ = router_chat._poll_chat(1, 0, since, None, 1)
    pushed = [m["id"] for m in items if m["id"] in ids]
    assert ok and pushed == ids


def test_writing_is_rate_limited_per_account_not_per_ip(client, admin):
    """Every test request comes from the same address, like a LAN behind one
    public IP: one member over the limit leaves the others alone."""
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    limit = int(router_chat.MESSAGE_RATE.split("/")[0])
    with _rate_limited():
        for i in range(limit):
            assert _post(client, member, f"message {i}").status_code == 201
        assert _post(client, member, "one too many").status_code == 429
        assert _post(client, other, "still fine").status_code == 201


def test_reactions_votes_and_read_marks_have_a_limit_of_their_own(client, admin):
    _make_event(client, admin)
    member, other = _member(client), _member(client, "other")
    msg = _post(client, other, "react to me").json()
    limit = int(router_chat.ACTION_RATE.split("/")[0])
    read = lambda: client.post("/api/chat/read", json={"message_id": msg["id"]}, headers=auth_header(member))  # noqa: E731
    with _rate_limited():
        for _ in range(limit):
            assert read().status_code == 200
        assert read().status_code == 429
        # A bucket per route: a reaction still goes through, and so does reading the thread.
        r = client.post(f"/api/chat/messages/{msg['id']}/react", json={"emoji": "👍"}, headers=auth_header(member))
        assert r.status_code == 200
        assert client.get("/api/chat/unread", headers=auth_header(member)).status_code == 200


def test_posting_a_message_wakes_open_websocket_waiters_immediately(client, admin):
    """Any chat write signals connected WebSocket push loops immediately
    instead of waiting for the 2 s fallback tick."""
    import asyncio

    _make_event(client, admin)
    member = _member(client)
    loop = asyncio.new_event_loop()
    try:
        ev = asyncio.Event()
        waiter = (loop, ev)
        router_chat._ws_waiters.add(waiter)
        try:
            assert _post(client, member, "instant ping").status_code == 201
            # Drain callbacks scheduled via call_soon_threadsafe.
            loop.run_until_complete(asyncio.sleep(0))
            assert ev.is_set()
        finally:
            router_chat._ws_waiters.discard(waiter)
    finally:
        loop.close()


def test_whitespace_only_message_and_edit_are_rejected(client, admin):
    """2026-12/P3-9: blank whitespace-only messages and edits are rejected (422)."""
    _make_event(client, admin)
    member = _member(client)
    assert _post(client, member, "   \n\t  ").status_code == 422
    msg = _post(client, member, "valid").json()
    r = client.patch(f"/api/chat/messages/{msg['id']}", json={"content": "   "}, headers=auth_header(member))
    assert r.status_code == 422


def test_admin_can_delete_member_message_with_audit_log(client, admin, db):
    """2026-12/P3-3: admin moderation delete removes the message and writes an AuditLog entry."""
    _make_event(client, admin)
    member = _member(client)
    msg_id = _post(client, member, "oops bad image").json()["id"]
    r = client.delete(f"/api/chat/messages/{msg_id}", headers=auth_header(admin))
    assert r.status_code == 200
    assert _thread(client, admin)["messages"] == []
    audit = db.query(models.AuditLog).filter(models.AuditLog.action == "chat_message_deleted").first()
    assert audit is not None and f"#{msg_id}" in (audit.details or "")


def test_auto_welcome_message_opt_in_and_anti_flood_grouping(client, admin):
    """Opt-in auto welcome posts on registration and collapses >3 joins in 5 min."""
    router_chat.reset_welcome_burst_state()
    event_id = _make_event(client, admin)
    ev_resp = client.get(f"/api/events/{event_id}", headers=auth_header(admin))
    invite = client.post(f"/api/events/{event_id}/invite", headers=auth_header(admin)).json()["code"]
    start = ev_resp.json()["start_date"]
    end = ev_resp.json()["end_date"]

    def reg(name):
        r = client.post(
            "/api/auth/register",
            json={
                "username": name,
                "email": f"{name}@example.com",
                "password": "Password123!",
                "invite_code": invite,
                "arrival_date": start,
                "departure_date": end,
            },
        )
        assert r.status_code == 201, r.text

    # Default OFF: no welcome message posted.
    reg("quietone")
    assert _thread(client, admin)["messages"] == []

    # Turn ON: first 3 arrivals get individual welcomes; 4th & 5th collapse into 1 grouped message.
    client.put(
        "/api/settings/craving_chat_welcome_enabled",
        json={"value": "true"},
        headers=auth_header(admin),
    ).raise_for_status()
    for name in ("newbie1", "newbie2", "newbie3", "newbie4", "newbie5"):
        reg(name)

    msgs = _thread(client, admin)["messages"]
    assert len(msgs) == 4  # 3 individual + 1 collapsed burst message
    assert "@newbie1" in msgs[0]["content"]
    assert "@newbie2" in msgs[1]["content"]
    assert "@newbie3" in msgs[2]["content"]
    assert "@newbie4" in msgs[3]["content"] and "@newbie5" in msgs[3]["content"]
    router_chat.reset_welcome_burst_state()


def test_poll_question_cannot_be_edited_after_a_vote(client, admin):
    """2026-12/P3-5: once a member has voted on a poll, editing its question is refused (400)."""
    _make_event(client, admin)
    member, voter = _member(client), _member(client, "voter")
    poll = _post(client, member, "Pizza ce soir ?", poll_options=["Oui", "Non"]).json()
    # Before any vote: typo fix is allowed.
    ok_edit = client.patch(
        f"/api/chat/messages/{poll['id']}", json={"content": "Pizza ce soir ?"}, headers=auth_header(member)
    )
    assert ok_edit.status_code == 200
    # After a vote: question is locked.
    opt_id = poll["poll"]["options"][0]["id"]
    assert client.post(
        f"/api/chat/messages/{poll['id']}/vote", json={"option_id": opt_id}, headers=auth_header(voter)
    ).status_code == 200
    blocked = client.patch(
        f"/api/chat/messages/{poll['id']}", json={"content": "Qui paie la tournée ?"}, headers=auth_header(member)
    )
    assert blocked.status_code == 400


def test_mention_notifications_are_throttled_per_pair(client, admin, db):
    """2026-12/P3-2: repeated @mentions from the same sender within 10 min emit only 1 notification."""
    _make_event(client, admin)
    sender, target = _member(client, "pinger"), _member(client, "victim")
    assert _post(client, sender, "yo @victim 1").status_code == 201
    assert _post(client, sender, "yo @victim 2").status_code == 201
    assert _post(client, sender, "yo @victim 3").status_code == 201
    notifs = db.query(models.ActivityLog).filter(models.ActivityLog.action == "chat_mention").all()
    assert len(notifs) == 1
