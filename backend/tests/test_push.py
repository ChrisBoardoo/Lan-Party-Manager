"""Web Push (1.6.0, roadmap piste M): push.py and router_push.py.

Nothing reaches the network: push.post, the one network call, is replaced by
a recorder answering what each test asks (and the suite runs with
--network none anyway). The sender thread itself runs for real;
push.wait_idle() waits until it has handled what was queued. Each payload is
decrypted with the test device's own key, as the browser would.
"""
import base64
import json
import os
import queue
import stat
import time
from datetime import date, timedelta
from types import SimpleNamespace

import http_ece
import httpx
import jwt
import py_vapid
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy.exc import IntegrityError

import database
import models
import push
from activity import add_activity
from conftest import auth_header, login, make_user
from limiter import limiter

FCM = "https://fcm.googleapis.com/fcm/send/"


class Device:
    """A browser's subscription: an endpoint, and the key pair + auth secret
    its payloads are encrypted to."""

    def __init__(self, endpoint: str):
        self.endpoint = endpoint
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.secret = os.urandom(16)

    @property
    def keys(self) -> dict:
        point = self.key.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
        return {"p256dh": push.b64url_encode(point), "auth": push.b64url_encode(self.secret)}

    def subscription(self, **extra) -> dict:
        return {"endpoint": self.endpoint, "keys": self.keys, **extra}

    def read(self, content: bytes) -> dict:
        plain = http_ece.decrypt(content, private_key=self.key, auth_secret=self.secret, version="aes128gcm")
        assert len(plain) <= push.PAYLOAD_MAX_BYTES
        return json.loads(plain)


def device(name: str) -> Device:
    return Device(f"{FCM}{name}-{os.urandom(4).hex()}")


class Sent:
    """Stands in for push.post: records each push, answers 201 unless told
    otherwise for an endpoint."""

    def __init__(self):
        self.calls = []
        self.status = {}

    def __call__(self, client, endpoint, content, headers):
        self.calls.append(SimpleNamespace(endpoint=endpoint, content=content, headers=headers))
        return self.status.get(endpoint, 201), ""

    def to(self, dev: Device) -> list:
        return [c for c in self.calls if c.endpoint == dev.endpoint]


@pytest.fixture
def sent(monkeypatch):
    recorder = Sent()
    monkeypatch.setattr(push, "post", recorder)
    yield recorder
    # Before the recorder goes: nothing may reach the real post() afterwards.
    assert push.wait_idle(10)


@pytest.fixture
def crew(client):
    ids = {name: make_user(name, role="admin" if name == "boss" else "user") for name in ("boss", "alice", "bob")}
    headers = {name: auth_header(login(client, name)) for name in ids}
    return SimpleNamespace(ids=ids, h=headers)


def switch(client, crew, on: bool = True):
    client.put(
        "/api/settings/push_enabled", json={"value": "true" if on else "false"}, headers=crew.h["boss"]
    ).raise_for_status()


@pytest.fixture
def on(client, crew):
    switch(client, crew)
    return crew


def subscribe(client, crew, who: str, dev: Device, **extra):
    r = client.post("/api/push/subscriptions", json=dev.subscription(**extra), headers=crew.h[who])
    assert r.status_code == 201, r.text
    return r.json()


def rows(**filters) -> list:
    s = database.SessionLocal()
    try:
        return s.query(models.PushSubscription).filter_by(**filters).order_by(models.PushSubscription.id).all()
    finally:
        s.close()


def notify(recipient: int, actor: int, description="mentioned you in Summer LAN's chat",
           action="chat_mention", entity_type="chat_message", entity_id=7):
    s = database.SessionLocal()
    try:
        add_activity(s, actor, action, description, entity_type, entity_id, recipient_user_id=recipient)
        s.commit()
    finally:
        s.close()


# ── the switch ────────────────────────────────────────────────────────────────

def test_everything_but_the_public_key_is_404_while_push_is_off(client, crew):
    dev = device("a")
    for who in ("alice", "boss"):  # admins too: there's nothing to manage here
        h = crew.h[who]
        assert client.get("/api/push/public-key", headers=h).json() == {"public_key": None, "enabled": False}
        assert client.post("/api/push/subscriptions", json=dev.subscription(), headers=h).status_code == 404
        assert client.patch("/api/push/subscriptions", json={"endpoint": dev.endpoint, "announcements": True},
                            headers=h).status_code == 404
        assert client.request("DELETE", "/api/push/subscriptions", json={"endpoint": dev.endpoint},
                              headers=h).status_code == 404
        assert client.post("/api/push/test", headers=h).status_code == 404
    assert client.get("/api/settings/public-config", headers=crew.h["alice"]).json()["push_enabled"] is False
    assert client.get("/api/push/public-key").status_code in (401, 403)  # signed in only

    switch(client, crew)
    assert client.get("/api/settings/public-config", headers=crew.h["alice"]).json()["push_enabled"] is True
    body = client.get("/api/push/public-key", headers=crew.h["alice"]).json()
    assert body["enabled"] is True and body["public_key"] == push.vapid_keys().public_key
    point = push.b64url_decode(body["public_key"])
    assert len(point) == 65 and point[0] == 4  # what pushManager.subscribe() takes


def test_nothing_is_queued_while_push_is_off(client, crew, monkeypatch):
    queued = []
    monkeypatch.setattr(push, "enqueue", queued.append)
    s = database.SessionLocal()
    try:
        add_activity(s, crew.ids["bob"], "chat_mention", "mentioned you", "chat_message", 1,
                     recipient_user_id=crew.ids["alice"])
        assert push._PENDING not in s.info
        s.commit()
    finally:
        s.close()
    r = client.post("/api/announcements/", json={"message": "Pizza is here", "level": "info"}, headers=crew.h["boss"])
    assert r.status_code == 200
    assert queued == []


# ── subscriptions ─────────────────────────────────────────────────────────────

def test_subscribe_refresh_patch_and_delete_ones_own(client, on):
    dev = device("phone")
    r = client.post("/api/push/subscriptions", json={**dev.subscription(), "expirationTime": None},
                    headers={**on.h["alice"], "User-Agent": "Mozilla/5.0 (Linux; Android 15) " + "x" * 300})
    assert r.status_code == 201
    assert r.json() == {"endpoint": dev.endpoint, "announcements": False}
    [row] = rows()
    assert (row.user_id, row.kind, row.announcements) == (on.ids["alice"], "webpush", False)
    assert row.user_agent.startswith("Mozilla/5.0 (Linux; Android 15)") and len(row.user_agent) == push.USER_AGENT_MAX_CHARS

    # The same device again: one row, its choice kept unless it says otherwise.
    assert subscribe(client, on, "alice", dev, announcements=True)["announcements"] is True
    assert subscribe(client, on, "alice", dev)["announcements"] is True
    assert len(rows()) == 1

    # Someone else's device can't be changed or removed…
    patch = {"endpoint": dev.endpoint, "announcements": False}
    assert client.patch("/api/push/subscriptions", json=patch, headers=on.h["bob"]).status_code == 404
    assert client.request("DELETE", "/api/push/subscriptions", json={"endpoint": dev.endpoint},
                          headers=on.h["bob"]).status_code == 204
    assert rows()[0].announcements is True

    # …but its owner can.
    r = client.patch("/api/push/subscriptions", json=patch, headers=on.h["alice"])
    assert r.status_code == 200 and r.json() == {"endpoint": dev.endpoint, "announcements": False}
    r = client.request("DELETE", "/api/push/subscriptions", json={"endpoint": dev.endpoint}, headers=on.h["alice"])
    assert r.status_code == 204 and r.content == b""
    assert rows() == []
    assert client.request("DELETE", "/api/push/subscriptions", json={"endpoint": dev.endpoint},
                          headers=on.h["alice"]).status_code == 204  # already gone: still fine


def test_a_device_someone_else_signs_in_on_becomes_theirs(client, on):
    dev = device("shared-laptop")
    subscribe(client, on, "alice", dev, announcements=True)
    assert subscribe(client, on, "bob", dev)["announcements"] is False  # bob's choice, not alice's
    [row] = rows()
    assert row.user_id == on.ids["bob"]


@pytest.mark.parametrize("endpoint", [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com/wp/abc",
    "https://FCM.googleapis.com:443/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABl",
    "https://web.push.apple.com/QGuQyavXutnMH",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAABq%2bAbC%3d",
])
def test_known_push_services_are_accepted(endpoint):
    assert push.endpoint_error(endpoint) is None


@pytest.mark.parametrize("endpoint", [
    "http://fcm.googleapis.com/fcm/send/abc",           # not https
    "ftp://fcm.googleapis.com/fcm/send/abc",
    "https://192.168.1.10/fcm/send/abc",                 # the LAN
    "https://10.0.0.1:8000/admin",
    "https://127.0.0.1/x",
    "https://localhost/x",
    "https://[::1]/x",
    "https://backend:8000/api/users",                   # the backend's own container name
    "https://example.com/push",                          # an unknown host
    "https://fcm.googleapis.com.evil.tld/fcm/send/abc",  # look-alikes
    "https://evilfcm.googleapis.com/fcm/send/abc",
    "https://push.apple.com.evil.tld/x",
    "https://evilpush.apple.com/x",
    "https://evilnotify.windows.com/w/?token=x",
    "https://web.push.apple.com.evil.tld/x",
    "https://notify.windows.com/w/?token=x",
    "https://evil.tld/?https://fcm.googleapis.com/",
    "https://fcm.googleapis.com@evil.tld/x",             # userinfo tricks
    "https://user:pass@fcm.googleapis.com/x",
    "https://fcm.googleapis.com\\@evil.tld/x",
    "https://fcm.googleapis.com%40evil.tld/x",
    "https://fcm.googleapis.com:8443/x",                 # another port
    "https://fcm.googleapis.com./x",                     # trailing dot
    "https://fcm.googleapis.com/x#fragment",
    "https://fcm.googleapis.com/x y",
    "https://fcm.googleapis.com/é",
    "https://fcm.googleapis.com/" + "a" * push.ENDPOINT_MAX_CHARS,
    "fcm.googleapis.com/fcm/send/abc",
    "",
])
def test_anything_else_is_refused_with_422(client, on, endpoint):
    assert push.endpoint_error(endpoint) is not None
    r = client.post("/api/push/subscriptions", json={"endpoint": endpoint, "keys": device("x").keys},
                    headers=on.h["alice"])
    assert r.status_code == 422, endpoint
    assert rows() == []


def test_unusable_keys_are_refused_with_422(client, on):
    good = device("k").keys
    not_on_curve = push.b64url_encode(b"\x04" + b"\x01" * 64)
    for keys in (
        {**good, "auth": push.b64url_encode(os.urandom(15))},
        {**good, "p256dh": push.b64url_encode(os.urandom(65)[1:])},
        {**good, "p256dh": not_on_curve},
        {**good, "auth": "not base64!"},
        {"p256dh": good["p256dh"]},
    ):
        r = client.post("/api/push/subscriptions", json={"endpoint": f"{FCM}k", "keys": keys}, headers=on.h["alice"])
        assert r.status_code == 422, keys
    assert rows() == []


def test_ten_devices_per_member_the_oldest_leaving(client, on):
    devices = [device(f"d{i}") for i in range(push.MAX_PER_USER + 1)]
    for dev in devices:
        subscribe(client, on, "alice", dev)
    kept = {row.endpoint for row in rows(user_id=on.ids["alice"])}
    assert kept == {d.endpoint for d in devices[1:]}
    subscribe(client, on, "bob", device("bob"))  # another member's count is their own
    assert len(rows(user_id=on.ids["alice"])) == push.MAX_PER_USER


# ── what is sent, and when ────────────────────────────────────────────────────

def test_an_addressed_activity_goes_to_each_device_of_its_recipient(client, on, sent):
    client.put("/api/settings/app_base_url", json={"value": "https://lan.example.org/lpm"}, headers=on.h["boss"])
    phone, laptop, other = device("phone"), device("laptop"), device("bob")
    subscribe(client, on, "alice", phone)
    subscribe(client, on, "alice", laptop)
    subscribe(client, on, "bob", other)

    notify(on.ids["alice"], on.ids["bob"])
    assert push.wait_idle()

    assert len(sent.calls) == 2 and sent.to(other) == []
    public_key = client.get("/api/push/public-key", headers=on.h["alice"]).json()["public_key"]
    for dev in (phone, laptop):
        [call] = sent.to(dev)
        assert dev.read(call.content) == {
            "title": "LAN Party Manager",
            "body": "bob mentioned you in Summer LAN's chat",
            "url": "/craving-chat",
            "tag": "chat_mention-7",
        }
        h = call.headers
        assert (h["Content-Encoding"], h["TTL"], h["Urgency"]) == ("aes128gcm", str(push.TTL_S), "high")
        assert py_vapid.Vapid02.verify(h["Authorization"])
        token, key = h["Authorization"].removeprefix("vapid t=").split(",k=")
        assert key == public_key
        claims = jwt.decode(token, options={"verify_signature": False})
        assert claims["aud"] == "https://fcm.googleapis.com"
        assert claims["sub"] == "https://lan.example.org"
        assert claims["exp"] <= time.time() + 24 * 3600  # Apple refuses more than a day
    assert all(row.last_used_at is not None for row in rows(user_id=on.ids["alice"]))
    assert rows(user_id=on.ids["bob"])[0].last_used_at is None


def test_a_chat_mention_through_the_api(client, on, sent):
    phone = device("phone")
    subscribe(client, on, "alice", phone)
    start = date.today() + timedelta(days=10)
    end = start + timedelta(days=2)
    ev = client.post("/api/events/", json={"title": "Summer LAN", "start_date": start.isoformat(),
                                           "end_date": end.isoformat()}, headers=on.h["boss"]).json()["id"]
    for who in ("boss", "alice"):
        client.post(f"/api/events/{ev}/rsvp", json={"arrival_date": start.isoformat(),
                                                    "departure_date": end.isoformat()},
                    headers=on.h[who]).raise_for_status()
    r = client.post("/api/chat/messages", json={"content": "@alice bring the router"}, headers=on.h["boss"])
    assert r.status_code == 201
    assert push.wait_idle()
    [call] = sent.to(phone)
    assert phone.read(call.content) == {
        "title": "LAN Party Manager", "body": "boss mentioned you in the Craving Chat",
        "url": "/craving-chat", "tag": f"chat_mention-{r.json()['id']}",
    }


def test_a_push_leaves_only_after_the_commit(client, on, sent):
    phone = device("phone")
    subscribe(client, on, "alice", phone)
    s = database.SessionLocal()
    try:
        add_activity(s, on.ids["bob"], "chat_mention", "mentioned you", "chat_message", 1,
                     recipient_user_id=on.ids["alice"])
        assert len(s.info[push._PENDING]) == 1  # held on the session…
        assert push._queue.unfinished_tasks == 0 and sent.calls == []  # …not queued
        s.commit()
        assert push.wait_idle() and len(sent.calls) == 1

        # Rolled back: dropped with the activity row.
        add_activity(s, on.ids["bob"], "chat_mention", "mentioned you", "chat_message", 2,
                     recipient_user_id=on.ids["alice"])
        s.rollback()
        s.commit()
        assert push.wait_idle() and len(sent.calls) == 1
    finally:
        s.close()

    # A commit that fails (here: a row the foreign keys refuse) sends nothing.
    s = database.SessionLocal()
    try:
        add_activity(s, on.ids["bob"], "chat_mention", "mentioned you", "chat_message", 3,
                     recipient_user_id=on.ids["alice"])
        s.add(models.PushSubscription(user_id=999_999, endpoint=f"{FCM}orphan", p256dh="p", auth="a"))
        with pytest.raises(IntegrityError):
            s.commit()
        s.rollback()
        s.commit()
    finally:
        s.close()
    assert push.wait_idle() and len(sent.calls) == 1

    # Closed without a commit: nothing, even if the session is used again.
    s = database.SessionLocal()
    try:
        add_activity(s, on.ids["bob"], "chat_mention", "mentioned you", "chat_message", 3,
                     recipient_user_id=on.ids["alice"])
        s.close()
        s.query(models.User).count()
        s.commit()
    finally:
        s.close()
    assert push.wait_idle() and len(sent.calls) == 1


def test_a_savepoint_released_waits_for_the_outer_commit(client, on, sent):
    subscribe(client, on, "alice", device("phone"))
    s = database.SessionLocal()
    try:
        s.query(models.User).count()
        with s.begin_nested():
            add_activity(s, on.ids["bob"], "chat_mention", "mentioned you", "chat_message", 1,
                         recipient_user_id=on.ids["alice"])
        assert push.wait_idle() and sent.calls == []
        s.commit()
    finally:
        s.close()
    assert push.wait_idle() and len(sent.calls) == 1


def test_announcements_reach_only_the_devices_that_opted_in(client, on, sent):
    fan, quiet, author = device("alice"), device("bob"), device("boss")
    subscribe(client, on, "alice", fan, announcements=True)
    subscribe(client, on, "bob", quiet)
    subscribe(client, on, "boss", author, announcements=True)

    r = client.post("/api/announcements/", json={"message": "Pizza is here 🍕", "level": "info"},
                    headers=on.h["boss"])
    assert r.status_code == 200
    assert push.wait_idle()
    assert [c.endpoint for c in sent.calls] == [fan.endpoint]  # not the author's own devices
    assert fan.read(sent.calls[0].content) == {
        "title": "LAN Party Manager", "body": "Pizza is here 🍕", "url": "/",
        "tag": f"announcement-{r.json()['id']}",
    }


@pytest.mark.parametrize("status", [404, 410])
def test_a_subscription_its_push_service_says_is_gone_is_dropped(client, on, sent, status):
    dead, alive = device("dead"), device("alive")
    subscribe(client, on, "alice", dead)
    subscribe(client, on, "alice", alive)
    sent.status[dead.endpoint] = status
    notify(on.ids["alice"], on.ids["bob"])
    assert push.wait_idle()
    assert [row.endpoint for row in rows()] == [alive.endpoint]


def test_any_other_error_is_logged_and_the_subscription_kept(client, on, sent, caplog):
    dev = device("busy")
    subscribe(client, on, "alice", dev)
    sent.status[dev.endpoint] = 429
    notify(on.ids["alice"], on.ids["bob"])
    assert push.wait_idle()
    assert len(rows()) == 1 and rows()[0].last_used_at is None
    assert "refused: HTTP 429" in caplog.text
    assert dev.endpoint not in caplog.text  # only the host is logged


def test_a_stored_endpoint_off_the_list_is_never_contacted(client, on, sent):
    s = database.SessionLocal()
    try:  # a row the API would refuse, written straight to the database
        s.add(models.PushSubscription(user_id=on.ids["alice"], endpoint="https://192.168.1.1/x", **{
            k: v for k, v in device("x").keys.items()}))
        s.commit()
    finally:
        s.close()
    notify(on.ids["alice"], on.ids["bob"])
    assert push.wait_idle()
    assert sent.calls == [] and rows() == []


def test_a_full_queue_drops_and_logs_without_holding_the_request(client, on, sent, caplog, monkeypatch):
    subscribe(client, on, "alice", device("phone"), announcements=True)
    with monkeypatch.context() as m:
        stuck: queue.Queue = queue.Queue(maxsize=1)
        m.setattr(push, "_queue", stuck)
        m.setattr(push, "_start_worker", lambda: None)  # nothing empties it
        m.setattr(push, "_dropped", 0)
        started = time.monotonic()
        for i in range(3):
            r = client.post("/api/announcements/", json={"message": f"Round {i}", "level": "info"},
                            headers=on.h["boss"])
            assert r.status_code == 200
        assert time.monotonic() - started < 5
        assert stuck.qsize() == 1 and push._dropped == 2
    assert "is full (500 max), a push was dropped" in caplog.text
    assert sent.calls == []


def test_a_departed_member_gets_nothing_and_loses_their_devices(client, on, sent):
    for who in ("alice", "bob"):
        subscribe(client, on, who, device(f"{who}-1"))
        subscribe(client, on, who, device(f"{who}-2"))

    # Deactivated without the route (an older row): the sender still skips them.
    s = database.SessionLocal()
    try:
        s.get(models.User, on.ids["alice"]).is_active = False
        s.commit()
    finally:
        s.close()
    notify(on.ids["alice"], on.ids["bob"])
    assert push.wait_idle() and sent.calls == []

    s = database.SessionLocal()
    try:
        s.get(models.User, on.ids["alice"]).is_active = True
        s.commit()
    finally:
        s.close()
    assert client.put(f"/api/users/{on.ids['alice']}/deactivate", headers=on.h["boss"]).status_code == 200
    assert rows(user_id=on.ids["alice"]) == []
    assert client.delete(f"/api/users/{on.ids['bob']}", headers=on.h["boss"]).status_code == 200
    assert rows() == []


def test_the_test_push_is_rate_limited_per_account(client, on, sent):
    phone = device("phone")
    subscribe(client, on, "alice", phone)
    limiter.reset()
    limiter.enabled = True
    try:
        for _ in range(3):
            r = client.post("/api/push/test", headers=on.h["alice"])
            assert r.status_code == 200 and r.json() == {"devices": 1, "queued": True}
        assert client.post("/api/push/test", headers=on.h["alice"]).status_code == 429
        # Same IP, another account: its own bucket.
        assert client.post("/api/push/test", headers=on.h["bob"]).json() == {"devices": 0, "queued": False}
    finally:
        limiter.enabled = False
        limiter.reset()
    assert push.wait_idle()
    calls = sent.to(phone)
    assert len(calls) == 3
    payload = phone.read(calls[0].content)
    assert (payload["url"], payload["tag"]) == ("/profile", "lpm-test")
    assert calls[0].headers["TTL"] == str(push.TEST_TTL_S)


def test_a_redirect_is_not_followed(client, on):
    seen = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(301, headers={"Location": "http://192.168.1.1/admin"})

    dev = device("moved")
    with push.new_client(transport=httpx.MockTransport(answer)) as http:
        s = database.SessionLocal()
        try:
            subject = push.vapid_subject(s)
        finally:
            s.close()
        outcome = push._send(http, dev.endpoint, dev.keys["p256dh"], dev.keys["auth"],
                             push.encode_payload("t", "b", "/", "x"), subject, 60)
    assert outcome == "failed"
    assert [str(r.url) for r in seen] == [dev.endpoint]
    assert dev.read(seen[0].content)["body"] == "b"


# ── the VAPID key pair ────────────────────────────────────────────────────────

def _fresh_key_file(monkeypatch, path):
    monkeypatch.setattr(push, "VAPID_KEY_FILE", str(path))
    monkeypatch.setattr(push, "_vapid", None)
    monkeypatch.setattr(push, "_tokens", {})


def test_the_key_pair_is_made_once_kept_private_and_reused(monkeypatch, tmp_path):
    path = tmp_path / "data" / "vapid_private_key.pem"
    _fresh_key_file(monkeypatch, path)
    first = push.vapid_keys()
    pem = path.read_bytes()
    assert pem.startswith(b"-----BEGIN PRIVATE KEY-----")
    if os.name != "nt":  # Windows has no such mode bits
        assert stat.S_IMODE(path.stat().st_mode) == 0o600

    monkeypatch.setattr(push, "_vapid", None)  # a restart
    again = push.vapid_keys()
    assert again.public_key == first.public_key and path.read_bytes() == pem


def test_a_broken_key_file_leaves_the_app_up(client, on, monkeypatch, tmp_path, caplog):
    path = tmp_path / "vapid_private_key.pem"
    path.write_text("not a key")
    _fresh_key_file(monkeypatch, path)
    push.prepare()  # doesn't raise
    assert "can't be used" in caplog.text
    r = client.get("/api/push/public-key", headers=on.h["alice"])
    assert r.status_code == 503


def test_no_response_ever_carries_the_private_key(client, on, sent):
    keys = push.vapid_keys()
    scalar = keys.private_key.private_numbers().private_value.to_bytes(32, "big")
    secrets = [push.b64url_encode(scalar), base64.b64encode(scalar).decode(), scalar.hex(), "PRIVATE KEY"]
    dev = device("phone")
    responses = [
        client.get("/api/push/public-key", headers=on.h["alice"]),
        client.post("/api/push/subscriptions", json=dev.subscription(), headers=on.h["alice"]),
        client.patch("/api/push/subscriptions", json={"endpoint": dev.endpoint, "announcements": True},
                     headers=on.h["alice"]),
        client.post("/api/push/test", headers=on.h["alice"]),
        client.get("/api/settings/", headers=on.h["boss"]),
        client.get("/api/settings/public-config", headers=on.h["alice"]),
    ]
    assert push.wait_idle()
    for r in responses:
        assert r.status_code < 300, r.text
        assert not any(secret in r.text for secret in secrets), r.request.url
    for call in sent.calls:  # nor the pushes themselves
        assert not any(secret.encode() in call.content or secret in str(call.headers) for secret in secrets)


# ── what a notification says ──────────────────────────────────────────────────

@pytest.mark.parametrize("action, entity_type, entity_id, url", [
    ("chat_mention", "chat_message", 12, "/craving-chat"),
    ("card_trade_offered", "card_trade", 3, "/collection#trades"),
    ("card_trade_accepted", "card_trade", 3, "/collection#trades"),
    ("lan_countdown", "event", 5, "/events/5"),
    ("rsvp_adjusted", "event", 5, "/events/5"),
    ("settlement_plan_changed", "event", 5, "/events/5"),
    ("transfer_recorded", "event", 5, "/events/5"),
    ("trophy_vote_open", "event", 5, "/"),
    ("trophy_vote_nudge", "event", 5, "/"),
    ("cloud_backup_failed", None, None, "/settings"),
    ("tournament_created", "tournament", 9, "/tournaments/9/bracket"),
    ("match_completed", "match", 4, "/tournaments"),
    ("media_upload", "media", 4, "/media"),
    ("something_new", "unknown_thing", 1, "/"),
])
def test_each_activity_opens_its_screen(action, entity_type, entity_id, url):
    assert push.url_for(action, entity_type, entity_id) == url


def test_the_body_reads_like_the_feed_and_stays_small():
    assert push.activity_body("bob", "offered you a card trade") == "bob offered you a card trade"
    assert push.activity_body("boss", "Cloud backup failed: see Settings → Backup") == \
        "Cloud backup failed: see Settings → Backup"
    assert push.activity_body("boss", "3 trophy votes still waiting for you") == "3 trophy votes still waiting for you"
    long = push.activity_body("bob", "said " + "é" * 500)
    assert len(long) == push.BODY_MAX_CHARS and long.endswith("…")
    raw = push.encode_payload(push.TITLE, "🍕" * 5000, "/", "x")
    assert len(raw) <= push.PAYLOAD_MAX_BYTES and set(json.loads(raw)) == {"title", "body", "url", "tag"}
    assert push.tag_for("lan_countdown", 5) == "lan_countdown-5" and push.tag_for("cloud_backup_failed", None) == \
        "cloud_backup_failed"


def test_the_vapid_subject_follows_the_instance(client, crew):
    def subject():
        s = database.SessionLocal()
        try:
            return push.vapid_subject(s)
        finally:
            s.close()

    def put(key, value):
        client.put(f"/api/settings/{key}", json={"value": value}, headers=crew.h["boss"]).raise_for_status()

    assert subject() == push.FALLBACK_SUBJECT
    put("smtp_from_address", "LAN crew <lan@example.org>")
    assert subject() == "mailto:lan@example.org"
    put("app_base_url", "http://192.168.1.20:3001")  # not https: not a subject
    assert subject() == "mailto:lan@example.org"
    put("app_base_url", "https://lan.example.org:8443/lpm/")
    assert subject() == "https://lan.example.org"


def test_a_password_change_drops_the_devices_of_the_old_sessions(client, on, sent):
    """Changing your password is what you do when someone else has it: a phone
    they subscribed with that session stops receiving your notifications too
    (auth.revoke_sessions), not only their token. Another member's devices
    stay."""
    stolen, bobs = device("stolen"), device("bobs")
    subscribe(client, on, "alice", stolen)
    subscribe(client, on, "bob", bobs)
    r = client.post(
        f"/api/users/{on.ids['alice']}/change-password",
        json={"current_password": "password123", "new_password": "a-new-password-2026"},
        headers=on.h["alice"],
    )
    assert r.status_code == 200, r.text
    assert rows(user_id=on.ids["alice"]) == []
    assert [s.endpoint for s in rows(user_id=on.ids["bob"])] == [bobs.endpoint]

    notify(on.ids["alice"], on.ids["bob"])
    assert push.wait_idle() and sent.to(stolen) == []
