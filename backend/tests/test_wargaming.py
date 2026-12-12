"""The Wargaming API client (wargaming.py): ship names for World of Warships.

No network here: every call goes to an httpx.MockTransport. What's pinned:
the key travels in a POST body and never in a URL, never comes back out of an
endpoint nor into a copy of the database; only the realm's own host is called,
redirects aren't followed, answers are bounded; names stay in memory, and a
request never waits for them (a refresh runs behind, one at a time, not more
than once an hour unless an admin just saved a key).
"""
import io
import json
import tarfile
import time
from urllib.parse import parse_qs

import httpx
import pytest

import router_backup
import wargaming
from conftest import _db_path, auth_header, login, make_user
from models import AppSetting, AuditLog

KEY = "0123456789abcdef0123456789abcdef"  # invented, shaped like an application_id
OTHER_KEY = "fedcba9876543210fedcba9876543210"


def _ships(first_id: int, count: int) -> dict:
    return {
        str(first_id + i): {"name": f"Testship {first_id + i}", "tier": 1 + i % 11, "type": "Destroyer",
                            "nation": "testland"}
        for i in range(count)
    }


class FakeApi:
    """Wargaming's encyclopedia/ships, as the client is expected to see it
    (the real endpoint is unverified, see wargaming.py's docstring)."""

    def __init__(self, pages=None, error=None, status=200, raw=None, raise_=None):
        self.pages = pages if pages is not None else [_ships(4100000000, 3)]
        self.error, self.status, self.raw, self.raise_ = error, status, raw, raise_
        self.requests = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        self.requests.append((request.method, str(request.url), form))
        if self.raise_:
            raise self.raise_
        if self.raw is not None:
            return httpx.Response(self.status, content=self.raw)
        if self.status != 200:
            return httpx.Response(self.status, headers={"Location": "https://elsewhere.example/"})
        if self.error:
            # The shape seen live (2026-11-11): the name in `message`, a number
            # in `code`, and `value` echoing what was sent.
            return httpx.Response(200, json={"status": "error", "error": {
                "code": 407, "message": self.error, "field": "application_id", "value": form.get("application_id"),
            }})
        page = int(form.get("page_no", "1"))
        data = self.pages[page - 1] if page <= len(self.pages) else {}
        return httpx.Response(200, json={
            "status": "ok", "meta": {"count": len(data), "page_total": len(self.pages), "page": page},
            "data": data,
        })


@pytest.fixture
def api(monkeypatch):
    fake = FakeApi()
    real = wargaming.new_client
    monkeypatch.setattr(wargaming, "new_client", lambda: real(transport=httpx.MockTransport(lambda r: fake(r))))
    return fake


@pytest.fixture(autouse=True)
def spawned(monkeypatch):
    """A fresh in-memory state; a refresh runs in the calling thread, recorded."""
    monkeypatch.setattr(wargaming, "_state", wargaming._State())
    monkeypatch.setattr(wargaming, "_worker", None)
    calls = []

    def spawn(target):
        calls.append(target)
        target()
        return None

    monkeypatch.setattr(wargaming, "_spawn", spawn)
    return calls


@pytest.fixture
def admin(client):
    make_user("boss", role="admin")
    return auth_header(login(client, "boss"))


def _put(client, admin, **body):
    return client.put("/api/tracking/wargaming", json=body, headers=admin)


# ── The calls ────────────────────────────────────────────────────────────────

def test_the_key_goes_in_a_post_body_never_in_the_url(api):
    assert wargaming.check_key(KEY, "eu") is None
    method, url, form = api.requests[0]
    assert method == "POST"
    assert url == "https://api.worldofwarships.eu/wows/encyclopedia/ships/"  # no query string at all
    assert form == {"application_id": KEY, "fields": "name", "limit": "1", "page_no": "1"}


@pytest.mark.parametrize("realm, host", [
    ("eu", "api.worldofwarships.eu"), ("na", "api.worldofwarships.com"), ("asia", "api.worldofwarships.asia"),
])
def test_each_realm_has_its_own_host(api, realm, host):
    wargaming.fetch_ships(KEY, realm)
    assert {httpx.URL(url).host for _, url, _ in api.requests} == {host}


def test_every_page_is_fetched_up_to_the_caps(api, monkeypatch):
    api.pages = [_ships(4100000000, 100), _ships(4100000100, 100), _ships(4100000200, 40)]
    ships = wargaming.fetch_ships(KEY, "eu")
    assert len(ships) == 240 and [f["page_no"] for _, _, f in api.requests] == ["1", "2", "3"]
    assert api.requests[0][2]["fields"] == "name,tier,type,nation" and api.requests[0][2]["limit"] == "100"
    assert ships["4100000001"] == {"label": "Testship 4100000001", "tier": 2, "class": "Destroyer", "nation": "testland"}

    api.requests.clear()
    monkeypatch.setattr(wargaming, "MAX_PAGES", 2)
    assert len(wargaming.fetch_ships(KEY, "eu")) == 200 and len(api.requests) == 2
    monkeypatch.setattr(wargaming, "MAX_SHIPS", 150)
    assert len(wargaming.fetch_ships(KEY, "eu")) == 150


def test_odd_entries_are_skipped_and_values_bounded(api):
    api.pages = [{
        "4100000001": None,
        "4100000002": {"name": "", "tier": 5},
        "4100000003": {"name": "x" * 200, "tier": 99, "type": "y" * 40, "nation": 7},
        "not-a-number": {"name": "Odd"},
        "4100000004": {"name": "Fine", "tier": True},
    }]
    ships = wargaming.fetch_ships(KEY, "eu")
    assert ships == {"4100000003": {"label": "x" * 64}, "4100000004": {"label": "Fine"}}


@pytest.mark.parametrize("fake, code", [
    (FakeApi(error="INVALID_APPLICATION_ID"), "INVALID_APPLICATION_ID"),
    (FakeApi(error="INVALID_IP_ADDRESS"), "INVALID_IP_ADDRESS"),
    (FakeApi(error="REQUEST_LIMIT_EXCEEDED"), "REQUEST_LIMIT_EXCEEDED"),
    (FakeApi(error="<b>not a code</b>"), "BAD_RESPONSE"),
    (FakeApi(status=302), "HTTP_ERROR"),  # a redirect is not followed
    (FakeApi(status=500, raw=b"oops"), "HTTP_ERROR"),
    (FakeApi(raw=b"<html>"), "BAD_RESPONSE"),
    (FakeApi(raw=b"[1, 2]"), "BAD_RESPONSE"),
    (FakeApi(raw=json.dumps({"status": "ok"}).encode()), "BAD_RESPONSE"),
    (FakeApi(raw=b"x" * (wargaming.MAX_BODY_BYTES + 10)), "TOO_LARGE"),
    (FakeApi(raise_=httpx.ConnectError("Temporary failure in name resolution")), "UNREACHABLE"),
    (FakeApi(raise_=httpx.ReadTimeout("slow")), "UNREACHABLE"),
])
def test_failures_come_back_as_a_code(monkeypatch, fake, code):
    real = wargaming.new_client
    monkeypatch.setattr(wargaming, "new_client", lambda: real(transport=httpx.MockTransport(lambda r: fake(r))))
    assert wargaming.check_key(KEY, "eu") == code
    assert len(fake.requests) == 1  # one call, no redirect followed, no retry


# ── The list in memory ───────────────────────────────────────────────────────

def _store_key(db, key=KEY, realm="eu"):
    wargaming.store(db, key, realm)
    db.commit()


def test_a_refresh_loads_the_names_in_memory_only(api, db, client):
    _store_key(db)
    wargaming._refresh_job()
    known = wargaming.ship_labels("pick", {"4100000000", "4100000002"})
    assert known == {
        "4100000000": {"label": "Testship 4100000000", "tier": 1, "class": "Destroyer", "nation": "testland"},
        "4100000002": {"label": "Testship 4100000002", "tier": 3, "class": "Destroyer", "nation": "testland"},
    }
    assert wargaming._state.last_error is None and wargaming._state.loaded_at_utc is not None
    # Never in the database (Wargaming's terms: no permanent copy).
    rows = db.query(AppSetting).all()
    assert not [r for r in rows if r.value and "Testship" in r.value]
    assert wargaming.ship_labels("map", {"4100000000"}) == {}  # only picks are labelled


def test_a_failed_refresh_keeps_the_names_it_had_and_says_why(api, db, client, caplog):
    _store_key(db)
    wargaming._refresh_job()
    api.error = "SOURCE_NOT_AVAILABLE"
    with caplog.at_level("WARNING", logger="wargaming"):
        wargaming._refresh_job()
    assert wargaming._state.last_error == "SOURCE_NOT_AVAILABLE"
    assert "SOURCE_NOT_AVAILABLE" in caplog.text and KEY not in caplog.text
    assert len(wargaming._state.ships) == 3


def test_no_key_no_call(api, db, client):
    wargaming._refresh_job()
    assert api.requests == [] and wargaming._state.configured is False


def test_a_request_never_waits_and_refreshes_at_most_once_an_hour(monkeypatch):
    started = []
    monkeypatch.setattr(wargaming, "_spawn", lambda target: started.append(target))
    state = wargaming._state

    state.configured = None  # not known (prepare() didn't run): nothing starts
    assert wargaming.ship_labels("pick", {"1"}) == {} and started == []

    state.configured = True  # never loaded: one refresh, then none within the hour
    wargaming.ship_labels("pick", {"1"})
    wargaming.ship_labels("pick", {"1"})
    assert len(started) == 1

    # Loaded and fresh, everything known: nothing to do.
    state.ships = {"1": {"label": "One"}}
    state.loaded_at = time.monotonic()
    state.last_attempt = time.monotonic() - wargaming.RETRY_S - 1
    assert wargaming.ship_labels("pick", {"1"}) == {"1": {"label": "One"}} and len(started) == 1
    # An id it doesn't know: a refresh, behind; the answer is what's known.
    assert wargaming.ship_labels("pick", {"1", "2"}) == {"1": {"label": "One"}} and len(started) == 2
    assert wargaming.ship_labels("pick", {"3"}) == {} and len(started) == 2  # not twice in the hour
    # A day old: refreshed again.
    state.loaded_at = time.monotonic() - wargaming.MAX_AGE_S - 1
    state.last_attempt = time.monotonic() - wargaming.RETRY_S - 1
    wargaming.ship_labels("pick", {"1"})
    assert len(started) == 3


def test_one_refresh_at_a_time(monkeypatch):
    class Alive:
        def is_alive(self):
            return True

    monkeypatch.setattr(wargaming, "_worker", Alive())
    assert wargaming.start_refresh(force=True) is False
    assert wargaming.refreshing() is True


def test_startup_fetches_behind_only_with_a_key(api, db, client, spawned):
    wargaming.prepare()
    assert spawned == [] and wargaming._state.configured is False
    _store_key(db)
    wargaming.prepare()
    assert len(spawned) == 1 and len(wargaming._state.ships) == 3


# ── The admin endpoints ──────────────────────────────────────────────────────

def test_only_an_admin_sees_the_status_and_never_the_key(client, admin, api, db):
    make_user("bob")
    bob = auth_header(login(client, "bob"))
    assert client.get("/api/tracking/wargaming", headers=bob).status_code == 403
    assert _put(client, bob, application_id=KEY).status_code == 403
    status = client.get("/api/tracking/wargaming", headers=admin).json()
    assert status == {
        "configured": False, "realm": "eu", "realms": ["eu", "na", "asia"], "ships_known": 0,
        "last_refresh_at": None, "last_error": None, "refreshing": False,
    }

    r = _put(client, admin, application_id=f"  {KEY} ", realm="eu")
    assert r.status_code == 200, r.text
    assert KEY not in r.text
    assert r.json()["configured"] is True and r.json()["ships_known"] == 3  # fetched behind (here: at once)
    again = client.get("/api/tracking/wargaming", headers=admin)
    assert KEY not in again.text and again.json()["configured"] is True
    db.expire_all()
    assert wargaming.application_id(db) == KEY


def test_the_key_is_out_of_the_settings_api(client, admin):
    listed = {s["key"] for s in client.get("/api/settings/", headers=admin).json()}
    assert not {wargaming.KEY_APP_ID, wargaming.KEY_REALM} & listed
    r = client.put(f"/api/settings/{wargaming.KEY_APP_ID}", json={"value": KEY}, headers=admin)
    assert r.status_code == 400


def test_a_refused_key_is_not_saved_and_says_why(client, admin, api, db):
    api.error = "INVALID_APPLICATION_ID"
    r = _put(client, admin, application_id=KEY)
    assert r.status_code == 400 and r.json()["detail"] == "INVALID_APPLICATION_ID"
    api.error = "INVALID_IP_ADDRESS"  # a "Server" application, bound to other IPs
    assert _put(client, admin, application_id=KEY).json()["detail"] == "INVALID_IP_ADDRESS"
    assert wargaming.application_id(db) is None
    assert db.query(AuditLog).count() == 0


def test_a_malformed_key_is_refused_without_a_call(client, admin, api):
    for bad in ("short", "has spaces in it 0123456789", "x" * 65, "0123456789abcdef0123456789abcde!"):
        r = _put(client, admin, application_id=bad)
        assert r.status_code == 400 and r.json()["detail"] == "INVALID_APPLICATION_ID", bad
    assert api.requests == []


def test_saving_is_audited_without_the_key(client, admin, api, db):
    assert _put(client, admin, application_id=KEY).status_code == 200
    audit = db.query(AuditLog).one()
    assert audit.action == "wargaming_key_set" and KEY not in (audit.details or "")


def test_the_realm_alone_and_keeping_the_key(client, admin, api, db):
    # No key yet: the realm is saved without a call.
    r = _put(client, admin, realm="na")
    assert r.status_code == 200 and r.json()["realm"] == "na" and api.requests == []
    assert _put(client, admin, realm="mars").status_code == 400

    assert _put(client, admin, application_id=KEY).status_code == 200
    calls = len(api.requests)
    # An empty key keeps the one there is; nothing changed, nothing asked.
    assert _put(client, admin, application_id="").json()["configured"] is True
    assert _put(client, admin, application_id=None, realm="na").status_code == 200
    assert len(api.requests) == calls
    # The key on another realm is checked there, then the list is fetched again.
    r = _put(client, admin, realm="asia")
    assert r.status_code == 200 and r.json()["realm"] == "asia"
    assert {httpx.URL(url).host for _, url, _ in api.requests[calls:]} == {"api.worldofwarships.asia"}
    db.expire_all()
    assert wargaming.application_id(db) == KEY and wargaming.realm(db) == "asia"
    actions = [a.action for a in db.query(AuditLog).order_by(AuditLog.id)]
    assert actions == ["wargaming_realm_set", "wargaming_key_set", "wargaming_realm_set"]


def test_clearing_the_key(client, admin, api, db):
    assert _put(client, admin, application_id=KEY).status_code == 200
    assert _put(client, admin, application_id=OTHER_KEY, clear=True).status_code == 400
    r = _put(client, admin, clear=True)
    assert r.status_code == 200 and r.json()["configured"] is False and r.json()["ships_known"] == 0
    db.expire_all()
    assert wargaming.application_id(db) is None
    assert db.query(AuditLog).order_by(AuditLog.id.desc()).first().action == "wargaming_key_cleared"
    assert wargaming.ship_labels("pick", {"4100000000"}) == {}


# ── Copies of the database ───────────────────────────────────────────────────

def test_every_copy_of_the_database_clears_the_key():
    assert router_backup.SNAPSHOT_SETTINGS[wargaming.KEY_APP_ID] is None


def test_an_export_leaves_the_key_behind(client, admin, api, db, monkeypatch, tmp_path):
    assert _put(client, admin, application_id=KEY, realm="na").status_code == 200
    monkeypatch.setattr(router_backup, "DB_PATH", _db_path)
    r = client.get("/api/backup/export", headers=admin)
    assert r.status_code == 200
    with tarfile.open(fileobj=io.BytesIO(r.content), mode="r:gz") as tar:
        raw = tar.extractfile("lanparty.db").read()
    assert KEY.encode() not in raw  # not even in the file's free space
    import sqlite3

    path = tmp_path / "copy.db"
    path.write_bytes(raw)
    conn = sqlite3.connect(str(path))
    try:
        settings = dict(conn.execute("SELECT key, value FROM app_settings WHERE key LIKE 'wargaming_%'"))
    finally:
        conn.close()
    assert settings == {wargaming.KEY_APP_ID: None, wargaming.KEY_REALM: "na"}
    db.expire_all()
    assert wargaming.application_id(db) == KEY  # the live one stays
