"""Discord SSO: config gate, signed state, and the callback flows
(register-by-invite, auto-link by verified email, link/unlink)."""

from datetime import date, timedelta

import pytest

import database
import models
import oauth_discord
from auth import create_access_token, get_password_hash, UNUSABLE_PASSWORD
from conftest import register, auth_header


def _token_for(user_id):
    """A session token for `user_id`, carrying its current token_version."""
    s = database.SessionLocal()
    try:
        return create_access_token(s.get(models.User, user_id))
    finally:
        s.close()


# ── helpers ────────────────────────────────────────────────────────────────────

def _set_settings(**kv):
    s = database.SessionLocal()
    try:
        for k, v in kv.items():
            row = s.query(models.AppSetting).filter_by(key=k).first()
            if row:
                row.value = v
            else:
                s.add(models.AppSetting(key=k, value=v))
        s.commit()
    finally:
        s.close()


def _enable_discord():
    _set_settings(
        discord_oauth_enabled="true",
        discord_oauth_client_id="cid",
        discord_oauth_client_secret="secret",
        app_base_url="https://lan.example",
    )


def _make_event_with_invite(code="INVITE"):
    s = database.SessionLocal()
    try:
        admin = s.query(models.User).first()
        ev = models.LanEvent(
            title="LAN",
            start_date=date.today(),
            end_date=date.today() + timedelta(days=2),
            created_by=admin.id,
        )
        s.add(ev)
        s.flush()
        s.add(models.EventInvite(event_id=ev.id, code=code, created_by=admin.id))
        s.commit()
        return ev.id
    finally:
        s.close()


def _patch_discord(monkeypatch, profile):
    monkeypatch.setattr(oauth_discord, "exchange_code", lambda *a, **k: {"access_token": "tok"})
    monkeypatch.setattr(oauth_discord, "fetch_user", lambda token: profile)


def _get_user(discord_id=None, username=None):
    s = database.SessionLocal()
    try:
        q = s.query(models.User)
        if discord_id:
            q = q.filter(models.User.discord_id == discord_id)
        if username:
            q = q.filter(models.User.username == username)
        return q.first()
    finally:
        s.close()


# ── config + state ─────────────────────────────────────────────────────────────

def test_config_disabled_by_default(client):
    assert client.get("/api/auth/discord/config").json() == {"enabled": False}


def test_config_enabled_when_configured(client):
    _enable_discord()
    assert client.get("/api/auth/discord/config").json() == {"enabled": True}


def test_authorize_404_when_disabled(client):
    assert client.get("/api/auth/discord/authorize").status_code == 404


def test_authorize_returns_url_when_enabled(client):
    _enable_discord()
    body = client.get("/api/auth/discord/authorize?code=ABC").json()
    assert body["authorize_url"].startswith("https://discord.com/oauth2/authorize?")
    assert "redirect_uri=https%3A%2F%2Flan.example%2Fapi%2Fauth%2Fdiscord%2Fcallback" in body["authorize_url"]


def test_state_roundtrip_and_tamper_rejected():
    token = oauth_discord.sign_state({"flow": "login", "invite_code": "X"})
    assert oauth_discord.verify_state(token)["invite_code"] == "X"
    with pytest.raises(oauth_discord.DiscordOAuthError):
        oauth_discord.verify_state(token + "tampered")


# ── callback: register flow ────────────────────────────────────────────────────

def test_callback_creates_user_and_rsvp_with_valid_invite(client, monkeypatch):
    register(client, "founder", "founder@example.com")
    event_id = _make_event_with_invite("INVITE")
    _enable_discord()
    _patch_discord(monkeypatch, {
        "id": "999", "username": "ghost", "global_name": "Ghost",
        "email": "ghost@discord.test", "verified": True,
    })
    state = oauth_discord.sign_state({"flow": "login", "invite_code": "INVITE"})

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert resp.status_code == 303
    assert "/auth/discord/complete#token=" in resp.headers["location"]

    user = _get_user(discord_id="999")
    assert user is not None
    assert user.hashed_password == UNUSABLE_PASSWORD
    s = database.SessionLocal()
    try:
        rsvp = s.query(models.EventRSVP).filter_by(user_id=user.id, event_id=event_id, status="in").first()
        assert rsvp is not None
    finally:
        s.close()


def test_callback_without_invite_redirects_to_register_error(client, monkeypatch):
    register(client, "founder", "founder@example.com")  # not first -> invite required
    _enable_discord()
    _patch_discord(monkeypatch, {"id": "999", "username": "ghost", "verified": True, "email": "g@d.test"})
    state = oauth_discord.sign_state({"flow": "login", "invite_code": None})

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert resp.status_code == 303
    assert "/register?discord=invite_required" in resp.headers["location"]
    assert _get_user(discord_id="999") is None


def test_callback_bad_state_redirects_error(client):
    _enable_discord()
    resp = client.get("/api/auth/discord/callback?code=abc&state=garbage", follow_redirects=False)
    assert resp.status_code == 303
    assert "/login?discord=error" in resp.headers["location"]


# ── callback: auto-link by verified email ──────────────────────────────────────

def test_callback_does_not_autolink_existing_account_by_email(client, monkeypatch):
    # LPM never verified the e-mail typed at registration: linking on a match
    # would hand the Discord user's sessions to whoever registered it first.
    register(client, "founder", "founder@example.com")
    _enable_discord()
    _patch_discord(monkeypatch, {
        "id": "555", "username": "f", "email": "FOUNDER@example.com", "verified": True,
    })
    state = oauth_discord.sign_state({"flow": "login", "invite_code": None})

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert resp.status_code == 303
    assert "/login?discord=link_required" in resp.headers["location"]
    assert _get_user(discord_id="555") is None


def test_callback_unverified_email_does_not_autolink(client, monkeypatch):
    register(client, "founder", "founder@example.com")
    _enable_discord()
    _patch_discord(monkeypatch, {
        "id": "556", "username": "f", "email": "founder@example.com", "verified": False,
    })
    state = oauth_discord.sign_state({"flow": "login", "invite_code": None})

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    # No invite + no auto-link -> account creation is blocked
    assert "/register?discord=" in resp.headers["location"]
    assert _get_user(discord_id="556") is None


# ── callback: link flow + unlink ───────────────────────────────────────────────

def test_link_flow_attaches_discord_to_user(client, monkeypatch):
    register(client, "founder", "founder@example.com")
    admin = _get_user(username="founder")
    _enable_discord()
    _patch_discord(monkeypatch, {"id": "777", "username": "founderDiscord", "verified": True})
    state = oauth_discord.sign_state({"flow": "link", "user_id": admin.id})

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert resp.status_code == 303
    assert "/profile?discord=linked" in resp.headers["location"]
    assert _get_user(username="founder").discord_id == "777"


def test_link_flow_rejects_discord_id_already_linked(client, monkeypatch):
    register(client, "founder", "founder@example.com")
    admin = _get_user(username="founder")
    # someone else already owns discord id 777
    s = database.SessionLocal()
    try:
        other = models.User(username="other", email="other@x.test",
                            hashed_password=get_password_hash("password123"), discord_id="777")
        s.add(other)
        s.commit()
    finally:
        s.close()
    _enable_discord()
    _patch_discord(monkeypatch, {"id": "777", "username": "dup", "verified": True})
    state = oauth_discord.sign_state({"flow": "link", "user_id": admin.id})

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert "/profile?discord=already_linked" in resp.headers["location"]
    assert _get_user(username="founder").discord_id is None


def test_unlink_blocked_for_passwordless_account(client):
    # Discord-only account (no usable password)
    s = database.SessionLocal()
    try:
        u = models.User(username="discorduser", email="d@x.test",
                        hashed_password=UNUSABLE_PASSWORD, discord_id="888")
        s.add(u)
        s.commit()
        uid = u.id
    finally:
        s.close()
    token = _token_for(uid)
    resp = client.request("DELETE", "/api/auth/discord/link", headers=auth_header(token))
    assert resp.status_code == 400
    assert _get_user(discord_id="888") is not None  # still linked


def test_unlink_succeeds_for_password_account(client):
    register(client, "founder", "founder@example.com")
    admin = _get_user(username="founder")
    s = database.SessionLocal()
    try:
        u = s.query(models.User).get(admin.id)
        u.discord_id = "999"
        s.commit()
    finally:
        s.close()
    token = _token_for(admin.id)
    resp = client.request("DELETE", "/api/auth/discord/link", headers=auth_header(token))
    assert resp.status_code == 200
    assert _get_user(username="founder").discord_id is None


# ── desktop app: loopback callback nonce (S13) ─────────────────────────────────
#
# The desktop app's loopback listener accepts any local connection, so the server
# hands back the nonce the app generated; the app ignores a callback without it.

NONCE = "a1" * 32  # the app sends 32 random bytes, hex-encoded


def _state_from(authorize_url):
    from urllib.parse import parse_qs, urlparse
    return oauth_discord.verify_state(parse_qs(urlparse(authorize_url).query)["state"][0])


def test_authorize_signs_the_desktop_nonce_into_state(client):
    _enable_discord()
    body = client.get(
        "/api/auth/discord/authorize", params={"desktop_port": 5555, "desktop_nonce": NONCE}
    ).json()
    st = _state_from(body["authorize_url"])
    assert st["desktop_port"] == 5555 and st["desktop_nonce"] == NONCE


def test_authorize_rejects_a_malformed_nonce(client):
    _enable_discord()
    for bad in ("short", "x" * 129, "not/hex&target=evil" + "a" * 20):
        resp = client.get("/api/auth/discord/authorize", params={"desktop_port": 5555, "desktop_nonce": bad})
        assert resp.status_code == 422, bad


def test_desktop_callback_carries_the_nonce_back(client, monkeypatch):
    register(client, "founder", "founder@example.com")
    admin = _get_user(username="founder")
    _enable_discord()
    _patch_discord(monkeypatch, {"id": "778", "username": "d", "verified": True})
    state = oauth_discord.sign_state(
        {"flow": "link", "user_id": admin.id, "desktop_port": 5555, "desktop_nonce": NONCE}
    )

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert resp.status_code == 303
    assert resp.headers["location"] == (
        f"http://127.0.0.1:5555/callback?target=%2Fprofile%3Fdiscord%3Dlinked&nonce={NONCE}"
    )


def test_desktop_callback_from_an_older_app_has_no_nonce(client, monkeypatch):
    """Desktop 1.3.1 and older never send one — their flow must keep working."""
    register(client, "founder", "founder@example.com")
    admin = _get_user(username="founder")
    _enable_discord()
    _patch_discord(monkeypatch, {"id": "779", "username": "d", "verified": True})
    state = oauth_discord.sign_state({"flow": "link", "user_id": admin.id, "desktop_port": 5555})

    resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert resp.headers["location"] == "http://127.0.0.1:5555/callback?target=%2Fprofile%3Fdiscord%3Dlinked"


def test_desktop_relink_after_unlink_end_to_end(client, monkeypatch):
    """The whole chain the desktop app runs, as it runs it: password login,
    unlink, password ticket, `/discord/link` called by Rust with the ticket in
    `code` plus desktop_port/desktop_nonce and the bearer token, then
    Discord's redirect to the callback carrying the state from the authorize
    URL. Every other test signs the state by hand."""
    from conftest import login

    register(client, "founder", "founder@example.com")
    admin = _get_user(username="founder")
    s = database.SessionLocal()
    try:
        s.get(models.User, admin.id).discord_id = "777"
        s.commit()
    finally:
        s.close()
    _enable_discord()
    _patch_discord(monkeypatch, {"id": "777", "username": "founderDiscord", "verified": True})

    headers = auth_header(login(client, "founder"))
    assert client.request("DELETE", "/api/auth/discord/link", headers=headers).status_code == 200

    ticket = client.post(
        "/api/auth/discord/link-ticket", json={"password": "password123"}, headers=headers
    ).json()["ticket"]
    # Rust's start_oauth_auth: no browser, so no bind cookie either.
    client.cookies.clear()
    resp = client.get(
        "/api/auth/discord/link",
        params={"desktop_port": 5555, "desktop_nonce": NONCE, "code": ticket},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    from urllib.parse import parse_qs, urlparse
    state = parse_qs(urlparse(resp.json()["authorize_url"]).query)["state"][0]

    # The system browser, which never saw any LPM cookie.
    client.cookies.clear()
    cb = client.get(
        "/api/auth/discord/callback", params={"code": "abc", "state": state}, follow_redirects=False
    )
    assert cb.headers["location"] == (
        f"http://127.0.0.1:5555/callback?target=%2Fprofile%3Fdiscord%3Dlinked&nonce={NONCE}"
    )
    assert _get_user(username="founder").discord_id == "777"


# ── desktop app: one-time code instead of the JWT (K-1, 2026-10-20 review) ────
#
# The loopback redirect is the system browser's final URL, kept in its history:
# a desktop app that asks for it gets a code there, traded once for the token.

def _desktop_login_redirect(client, monkeypatch, discord_id, *, exchange=True):
    """Rust's start_oauth_auth (no browser cookie), then Discord's redirect
    to the callback with the state from the authorize URL."""
    from urllib.parse import parse_qs, urlparse

    register(client, "founder", "founder@example.com")
    _enable_discord()
    _patch_discord(monkeypatch, {"id": discord_id, "username": "d", "verified": True})
    s = database.SessionLocal()
    try:
        s.query(models.User).filter_by(username="founder").one().discord_id = discord_id
        s.commit()
    finally:
        s.close()
    params = {"desktop_port": 5555, "desktop_nonce": NONCE}
    if exchange:
        params["desktop_exchange"] = "true"
    client.cookies.clear()
    authorize_url = client.get("/api/auth/discord/authorize", params=params).json()["authorize_url"]
    state = parse_qs(urlparse(authorize_url).query)["state"][0]
    resp = client.get(
        "/api/auth/discord/callback", params={"code": "abc", "state": state}, follow_redirects=False
    )
    assert resp.status_code == 303
    location = resp.headers["location"]
    return location, parse_qs(urlparse(location).query)


def test_desktop_login_gets_a_code_not_the_token(client, monkeypatch):
    import desktop_exchange
    desktop_exchange.clear()
    location, query = _desktop_login_redirect(client, monkeypatch, "880")
    assert "token" not in location and "eyJ" not in location  # no JWT anywhere in the URL
    assert query["target"] == ["/auth/discord/complete"] and query["nonce"] == [NONCE]

    traded = client.post("/api/auth/desktop/exchange", json={"code": query["code"][0], "nonce": NONCE})
    assert traded.status_code == 200, traded.text
    token = traded.json()["token"]
    assert client.get("/api/auth/me", headers=auth_header(token)).json()["username"] == "founder"

    again = client.post("/api/auth/desktop/exchange", json={"code": query["code"][0], "nonce": NONCE})
    assert again.status_code == 400  # good once


def test_desktop_code_needs_its_own_nonce_and_dies_on_a_wrong_one(client, monkeypatch):
    import desktop_exchange
    desktop_exchange.clear()
    _, query = _desktop_login_redirect(client, monkeypatch, "881")
    code = query["code"][0]
    wrong = client.post("/api/auth/desktop/exchange", json={"code": code, "nonce": "b2" * 32})
    assert wrong.status_code == 400
    # A wrong nonce means someone else holds the code: it's gone for everyone.
    assert client.post("/api/auth/desktop/exchange", json={"code": code, "nonce": NONCE}).status_code == 400


def test_desktop_code_expires(client, monkeypatch):
    import desktop_exchange
    desktop_exchange.clear()
    _, query = _desktop_login_redirect(client, monkeypatch, "882")
    real = desktop_exchange.time.monotonic
    monkeypatch.setattr(desktop_exchange.time, "monotonic", lambda: real() + desktop_exchange.CODE_TTL + 1)
    resp = client.post("/api/auth/desktop/exchange", json={"code": query["code"][0], "nonce": NONCE})
    assert resp.status_code == 400


def test_an_older_desktop_app_still_gets_the_token(client, monkeypatch):
    """Desktop 1.5.0 doesn't know the exchange: until the crew has the 1.6.0
    MSI, its Discord sign-in must keep working against a 1.6 server."""
    _, query = _desktop_login_redirect(client, monkeypatch, "883", exchange=False)
    assert query["target"][0].startswith("/auth/discord/complete#token=")
    assert "code" not in query


def test_a_browser_asking_for_the_exchange_gets_nothing_different(client, monkeypatch):
    """`desktop_exchange` without `desktop_port` is ignored: the web flow
    redirects to the frontend with the token in the fragment, as always."""
    register(client, "founder", "founder@example.com")
    _enable_discord()
    body = client.get("/api/auth/discord/authorize", params={"desktop_exchange": "true"}).json()
    assert _state_from(body["authorize_url"])["desktop_exchange"] is False


def test_desktop_codes_are_bounded(monkeypatch):
    import desktop_exchange
    desktop_exchange.clear()
    monkeypatch.setattr(desktop_exchange, "MAX_CODES", 3)
    codes = [desktop_exchange.issue(f"jwt{i}", NONCE) for i in range(5)]
    assert len(desktop_exchange._codes) == 3
    assert desktop_exchange.redeem(codes[0], NONCE) is None  # the oldest went first
    assert desktop_exchange.redeem(codes[4], NONCE) == "jwt4"


def test_callback_logs_why_discord_failed(client, monkeypatch, caplog):
    """The player only sees "sign-in failed"; the reason has to reach the log."""
    register(client, "founder", "founder@example.com")
    admin = _get_user(username="founder")
    _enable_discord()

    def refuse(*a, **k):
        raise oauth_discord.DiscordOAuthError("Discord token exchange failed (401)")

    monkeypatch.setattr(oauth_discord, "exchange_code", refuse)
    state = oauth_discord.sign_state(
        {"flow": "link", "user_id": admin.id, "desktop_port": 5555, "desktop_nonce": NONCE}
    )
    with caplog.at_level("WARNING", logger="router_auth"):
        resp = client.get(f"/api/auth/discord/callback?code=abc&state={state}", follow_redirects=False)
    assert "target=%2Fprofile%3Fdiscord%3Derror" in resp.headers["location"]
    assert "Discord link callback failed: Discord token exchange failed (401)" in caplog.text
    assert "abc" not in caplog.text  # the authorization code never lands in the log
