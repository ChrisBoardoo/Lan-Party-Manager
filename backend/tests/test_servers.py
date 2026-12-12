"""Game servers (router_servers.py; 1.6.0, roadmap piste S).

An admin types the crew's servers in Settings; members read them on a LAN's
page, with the game server's password; the kiosk shows them without it. The
panel is off by default, the list is capped, every write is audited without the
password, and a LAN's own servers go with it.
"""
from datetime import date, timedelta

import pytest

import database
import models
from conftest import auth_header, login, make_user
from router_servers import MAX_SERVERS, normalize_address


def _set(client, admin, key, value):
    client.put(f"/api/settings/{key}", json={"value": value}, headers=auth_header(admin)).raise_for_status()


def _event(created_by, title="October LAN", start_offset=0):
    """An event; start_offset=0 makes it the current one (current_event())."""
    session = database.SessionLocal()
    try:
        start = date.today() + timedelta(days=start_offset)
        event = models.LanEvent(title=title, start_date=start, end_date=start + timedelta(days=2), created_by=created_by)
        session.add(event)
        session.commit()
        return event.id
    finally:
        session.close()


@pytest.fixture
def crew(client):
    admin_id = make_user("founder", role="admin")
    make_user("alice")
    return {
        "admin_id": admin_id,
        "admin": login(client, "founder"),
        "alice": login(client, "alice"),
    }


def _add(client, token, **fields):
    body = {"game_name": "Counter-Strike 2", "address": "192.168.1.20", "port": 27015, **fields}
    return client.post("/api/servers/", json=body, headers=auth_header(token))


def _audit():
    session = database.SessionLocal()
    try:
        return [(a.action, a.details) for a in session.query(models.AuditLog).order_by(models.AuditLog.id)]
    finally:
        session.close()


def test_off_by_default_members_get_404_admins_fill_it_first(client, crew):
    assert client.get("/api/settings/public-config", headers=auth_header(crew["alice"])).json()["servers_enabled"] is False
    assert client.get("/api/servers/", headers=auth_header(crew["alice"])).status_code == 404
    assert _add(client, crew["admin"]).status_code == 201  # before switching it on
    assert len(client.get("/api/servers/", headers=auth_header(crew["admin"])).json()) == 1

    _set(client, crew["admin"], "servers_enabled", "true")
    assert client.get("/api/settings/public-config", headers=auth_header(crew["alice"])).json()["servers_enabled"] is True
    assert len(client.get("/api/servers/", headers=auth_header(crew["alice"])).json()) == 1


def test_only_an_admin_writes(client, crew):
    _set(client, crew["admin"], "servers_enabled", "true")
    assert _add(client, crew["alice"]).status_code == 403
    server = _add(client, crew["admin"]).json()
    body = {"game_name": "Team Fortress 2", "address": "10.0.0.5", "port": 27016}
    assert client.put(f"/api/servers/{server['id']}", json=body, headers=auth_header(crew["alice"])).status_code == 403
    assert client.delete(f"/api/servers/{server['id']}", headers=auth_header(crew["alice"])).status_code == 403
    assert client.get("/api/servers/all", headers=auth_header(crew["alice"])).status_code == 403


def test_a_member_reads_the_password_and_the_lans_own_servers(client, crew):
    _set(client, crew["admin"], "servers_enabled", "true")
    october = _event(crew["admin_id"])
    march = _event(crew["admin_id"], title="March LAN", start_offset=120)
    _add(client, crew["admin"], name="Compé", password="gg-wp", steam_join=True)  # permanent
    _add(client, crew["admin"], game_name="Team Fortress 2", port=27016, event_id=october)
    _add(client, crew["admin"], game_name="Day of Defeat: Source", port=27017, event_id=march)

    rows = client.get(f"/api/servers/?event_id={october}", headers=auth_header(crew["alice"])).json()
    assert [(r["game_name"], r["port"]) for r in rows] == [("Counter-Strike 2", 27015), ("Team Fortress 2", 27016)]
    cs2 = rows[0]
    assert (cs2["name"], cs2["password"], cs2["steam_join"], cs2["event_id"]) == ("Compé", "gg-wp", True, None)
    assert rows[1]["event_title"] == "October LAN"
    # Without a LAN: the permanent ones only.
    assert [r["port"] for r in client.get("/api/servers/", headers=auth_header(crew["alice"])).json()] == [27015]
    # The admin's list: all three.
    assert len(client.get("/api/servers/all", headers=auth_header(crew["admin"])).json()) == 3


def test_the_game_comes_from_the_catalog_and_a_new_title_joins_it(client, crew):
    first = _add(client, crew["admin"], game_name="counter-strike 2").json()
    second = _add(client, crew["admin"], game_name="Counter-Strike 2", port=27016).json()
    assert first["game_id"] == second["game_id"]  # case-insensitive, one catalog row
    custom = _add(client, crew["admin"], game_name="  Crew Mod 2027 ").json()
    assert custom["game_name"] == "Crew Mod 2027"
    session = database.SessionLocal()
    try:
        game = session.query(models.Game).filter(models.Game.id == custom["game_id"]).one()
        assert game.is_custom is True
    finally:
        session.close()


@pytest.mark.parametrize("typed,stored", [
    ("192.168.1.20", "192.168.1.20"),
    (" 10.0.0.5 ", "10.0.0.5"),
    ("[fe80::1]", "fe80::1"),
    ("2001:DB8::10", "2001:db8::10"),
    ("CSM.local", "csm.local"),
    ("lan-server", "lan-server"),
    ("play.example.org.", "play.example.org"),
])
def test_addresses_it_takes(typed, stored):
    assert normalize_address(typed) == stored


@pytest.mark.parametrize("typed", [
    "http://192.168.1.20", "192.168.1.20:27015", "192.168.1.20/game", "two words", "999.1.1.1",
    "-bad.example", "a" * 64 + ".example", "",
])
def test_addresses_it_refuses(client, crew, typed):
    assert _add(client, crew["admin"], address=typed).status_code == 422


def test_a_refusal_says_why_in_plain_words(client, crew):
    """The admin's toast shows the first message of a 422: the sentence itself,
    not pydantic's "Value error, " prefix."""
    msg = _add(client, crew["admin"], address="http://192.168.1.20").json()["detail"][0]["msg"]
    assert msg == "Enter an IP address or a host name, without http:// or a port"


@pytest.mark.parametrize("fields", [
    {"port": 0}, {"port": 65536}, {"game_name": "   "}, {"name": "x" * 61}, {"password": "p" * 65},
    {"password": "line\nbreak"},
])
def test_fields_it_refuses(client, crew, fields):
    assert _add(client, crew["admin"], **fields).status_code == 422


def test_blank_optional_fields_are_stored_as_none(client, crew):
    server = _add(client, crew["admin"], name="  ", password="").json()
    assert server["name"] is None and server["password"] is None


def test_an_unknown_lan_is_refused(client, crew):
    assert _add(client, crew["admin"], event_id=999).status_code == 404


def test_the_list_is_capped(client, crew, monkeypatch):
    import router_servers

    monkeypatch.setattr(router_servers, "MAX_SERVERS", 2)
    assert _add(client, crew["admin"]).status_code == 201
    assert _add(client, crew["admin"], port=27016).status_code == 201
    assert _add(client, crew["admin"], port=27017).status_code == 409
    assert MAX_SERVERS == 50


def test_every_write_is_audited_without_the_password(client, crew):
    october = _event(crew["admin_id"])
    server = _add(client, crew["admin"], name="Compé", password="s3cret-pass").json()
    body = {
        "game_name": "Counter-Strike 2", "name": "Compé", "address": "192.168.1.21", "port": 27015,
        "password": "an0ther-pass", "event_id": october,
    }
    client.put(f"/api/servers/{server['id']}", json=body, headers=auth_header(crew["admin"])).raise_for_status()
    client.delete(f"/api/servers/{server['id']}", headers=auth_header(crew["admin"])).raise_for_status()

    lines = _audit()
    assert [a for a, _ in lines] == ["server_added", "server_updated", "server_deleted"]
    assert lines[0][1] == "Counter-Strike 2 (Compé) — 192.168.1.20:27015, every LAN"
    assert lines[1][1] == (
        "Counter-Strike 2 (Compé) — 192.168.1.20:27015, every LAN"
        " → Counter-Strike 2 (Compé) — 192.168.1.21:27015, LAN: October LAN (password changed)"
    )
    assert lines[2][1] == "Counter-Strike 2 (Compé) — 192.168.1.21:27015, LAN: October LAN"
    assert not any("s3cret" in d or "an0ther" in d for _, d in lines)


def test_an_update_that_changes_nothing_says_so_once(client, crew):
    server = _add(client, crew["admin"], password="same").json()
    body = {"game_name": "Counter-Strike 2", "address": "192.168.1.20", "port": 27015, "password": "same"}
    client.put(f"/api/servers/{server['id']}", json=body, headers=auth_header(crew["admin"])).raise_for_status()
    assert _audit()[-1] == ("server_updated", "Counter-Strike 2 — 192.168.1.20:27015, every LAN")


def test_deleting_a_lan_takes_its_own_servers_not_the_permanent_ones(client, crew):
    october = _event(crew["admin_id"])
    _add(client, crew["admin"])  # permanent
    _add(client, crew["admin"], port=27016, event_id=october)
    client.delete(f"/api/events/{october}", headers=auth_header(crew["admin"])).raise_for_status()
    rows = client.get("/api/servers/all", headers=auth_header(crew["admin"])).json()
    assert [(r["port"], r["event_id"]) for r in rows] == [(27015, None)]


def test_the_kiosk_shows_the_servers_never_their_password(client, crew):
    october = _event(crew["admin_id"])
    other = _event(crew["admin_id"], title="March LAN", start_offset=120)
    _add(client, crew["admin"], name="Compé", password="kiosk-must-not-show")
    _add(client, crew["admin"], game_name="Team Fortress 2", port=27016, event_id=october)
    _add(client, crew["admin"], game_name="Day of Defeat: Source", port=27017, event_id=other)
    _set(client, crew["admin"], "kiosk_enabled", "true")
    token = client.post("/api/kiosk/admin/token", headers=auth_header(crew["admin"])).json()["token"]

    def summary():
        resp = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": token})
        resp.raise_for_status()
        return resp

    assert summary().json()["servers"] == []  # the panel is off
    _set(client, crew["admin"], "servers_enabled", "true")
    resp = summary()
    assert resp.json()["servers"] == [
        {"game": "Counter-Strike 2", "name": "Compé", "address": "192.168.1.20", "port": 27015},
        {"game": "Team Fortress 2", "name": None, "address": "192.168.1.20", "port": 27016},
    ]
    assert "kiosk-must-not-show" not in resp.text
