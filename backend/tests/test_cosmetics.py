"""Avatar frames bought with spendable XP — /api/cosmetics (cosmetics.py, since
1.6.0, decided by CrossWax on 2026-11-25, md/2.features/xp_usages.md §5).

The rules pinned here:
- behind `avatar_frames_enabled`, off by default, and it needs XP;
- holo 200, gold 250, rainbow 300 spendable XP; bought once, kept; the level
  never moves;
- bought, a frame is worn at once; only what's owned can be worn;
- any frame owned unlocks a name colour from the palette (cosmetics.NAME_COLORS,
  2026-11-27), turned on apart; the gradient effects of rc1–rc3 read as the
  nearest colour;
- the crew's styles list who wears what, only what they own, nobody who left;
  the kiosk, which has no member session, gets the frames in its summary;
- two purchases at once can't spend the same XP twice.
"""
import threading
from datetime import date, timedelta

import cards
import cosmetics
import database
import models
import xp
from conftest import auth_header, login, make_user, run_concurrently


def _set(client, token, key, value):
    resp = client.put(f"/api/settings/{key}", json={"value": value}, headers=auth_header(token))
    assert resp.status_code == 200, resp.text


def _attended(user_id, n):
    """`n` LANs over, attended: 100 XP each."""
    s = database.SessionLocal()
    try:
        for i in range(n):
            end = date.today() - timedelta(days=10 + 10 * i)
            event = models.LanEvent(title=f"LAN {i}", start_date=end - timedelta(days=2), end_date=end,
                                    created_by=user_id)
            s.add(event)
            s.flush()
            s.add(models.EventRSVP(event_id=event.id, user_id=user_id, status="in"))
        s.commit()
    finally:
        s.close()


def _crew(client):
    boss, alice = make_user("boss", role="admin"), make_user("alice")
    tok = {"boss": login(client, "boss"), "alice": login(client, "alice")}
    for key in ("xp_enabled", "avatar_frames_enabled"):
        _set(client, tok["boss"], key, "true")
    _attended(alice, 3)  # 300 XP
    return {"boss": boss, "alice": alice}, tok


def _h(tok, who):
    return auth_header(tok[who])


def _buy(client, tok, who, frame):
    return client.post(f"/api/cosmetics/frames/{frame}/buy", headers=_h(tok, who))


def test_off_by_default_and_needs_xp(client):
    make_user("boss", role="admin")
    make_user("alice")
    boss, alice = login(client, "boss"), login(client, "alice")
    assert client.get("/api/cosmetics/me", headers=auth_header(alice)).status_code == 404
    assert client.get("/api/settings/public-config", headers=auth_header(alice)).json()["avatar_frames_enabled"] is False
    _set(client, boss, "avatar_frames_enabled", "true")  # XP still off
    assert client.get("/api/cosmetics/me", headers=auth_header(alice)).status_code == 404
    _set(client, boss, "xp_enabled", "true")
    assert client.get("/api/cosmetics/me", headers=auth_header(alice)).status_code == 200
    assert client.get("/api/settings/public-config", headers=auth_header(alice)).json()["avatar_frames_enabled"] is True


def test_buying_a_frame_spends_xp_wears_it_and_never_moves_the_level(client):
    ids, tok = _crew(client)
    shop = client.get("/api/cosmetics/me", headers=_h(tok, "alice")).json()
    assert shop["balance"] == 300
    assert [(f["key"], f["price"], f["owned"]) for f in shop["frames"]] == [
        ("holo", 200, False), ("orange_holo", 220, False), ("cyan_holo", 220, False),
        ("green_holo", 220, False), ("red_holo", 220, False),
        ("gold", 250, False), ("nova_2027", 270, False), ("rainbow", 300, False),
        ("damascus", 400, False), ("chroma_tron", 500, False),
    ]
    resp = _buy(client, tok, "alice", "holo")
    assert resp.status_code == 200, resp.text
    shop = resp.json()
    assert (shop["balance"], shop["frame"], shop["name_color"]) == (100, "holo", None)
    assert [f["owned"] for f in shop["frames"]] == [True, False, False, False, False, False, False, False, False, False]
    s = database.SessionLocal()
    try:
        assert xp.user_xp(s, ids["alice"]).total == 300  # the level follows XP earned
        assert cards.xp_spent(s, ids["alice"]) == 200
    finally:
        s.close()

    assert _buy(client, tok, "alice", "holo").status_code == 409
    assert _buy(client, tok, "alice", "gold").status_code == 400  # 100 left
    assert _buy(client, tok, "alice", "neon").status_code == 400


def _wear(client, tok, who, body):
    return client.put("/api/cosmetics/wear", json=body, headers=_h(tok, who))


def test_wearing_only_what_is_owned(client):
    ids, tok = _crew(client)
    # No frame yet: no name colour either.
    assert _wear(client, tok, "alice", {"name_color": "mint"}).status_code == 400
    _buy(client, tok, "alice", "holo")
    resp = _wear(client, tok, "alice", {"frame": "holo", "name_color": "mint"})
    assert (resp.json()["frame"], resp.json()["name_color"]) == ("holo", "mint")
    assert _wear(client, tok, "alice", {"frame": "gold"}).status_code == 400
    # The colour stays with the frame taken off: any frame owned unlocks it.
    resp = _wear(client, tok, "alice", {"frame": None, "name_color": "gold"})
    assert (resp.json()["frame"], resp.json()["name_color"]) == (None, "gold")
    resp = _wear(client, tok, "alice", {"frame": "holo", "name_color": None})
    assert (resp.json()["frame"], resp.json()["name_color"]) == ("holo", None)


def test_only_the_palette_s_colours(client):
    """A free pick could hide a name on the dark background (CrossWax,
    2026-11-27): anything off the palette is refused, a hex code included."""
    ids, tok = _crew(client)
    _buy(client, tok, "alice", "holo")
    for bad in ("#101010", "black", "holo", "rainbow", ""):
        assert _wear(client, tok, "alice", {"frame": "holo", "name_color": bad}).status_code == 422, bad
    assert cosmetics.NAME_COLORS == ("gold", "coral", "rose", "lilac", "sky", "cyan", "mint", "lime")


def test_a_gradient_effect_from_rc3_reads_as_its_colour(client):
    """rc1–rc3 stored the frame's own gradient in users.name_effect: holo reads
    as lilac, gold as gold, rainbow as coral, until the member picks again.
    Without a frame owned, it shows nothing."""
    ids, tok = _crew(client)
    _buy(client, tok, "alice", "holo")
    s = database.SessionLocal()
    try:
        s.get(models.User, ids["alice"]).name_effect = "holo"
        s.get(models.User, ids["boss"]).name_effect = "rainbow"  # owns no frame
        s.commit()
    finally:
        s.close()
    assert client.get("/api/cosmetics/me", headers=_h(tok, "alice")).json()["name_color"] == "lilac"
    crew = client.get("/api/cosmetics/crew", headers=_h(tok, "boss")).json()
    assert crew == {str(ids["alice"]): {"frame": "holo", "name_color": "lilac"}}
    assert {key: cosmetics.name_color(key) for key in ("holo", "gold", "rainbow", "neon", None)} == {
        "holo": "lilac", "gold": "gold", "rainbow": "coral", "neon": None, None: None,
    }
    # Picking again writes the new key.
    _wear(client, tok, "alice", {"frame": "holo", "name_color": "sky"})
    s = database.SessionLocal()
    try:
        assert s.get(models.User, ids["alice"]).name_effect == "sky"
    finally:
        s.close()


def test_the_crew_sees_who_wears_what_and_nothing_while_off(client):
    ids, tok = _crew(client)
    assert client.get("/api/cosmetics/crew", headers=_h(tok, "boss")).json() == {}
    _buy(client, tok, "alice", "holo")
    crew = client.get("/api/cosmetics/crew", headers=_h(tok, "boss")).json()
    assert crew == {str(ids["alice"]): {"frame": "holo", "name_color": None}}

    # Something worn but not owned (set by hand) shows nothing.
    s = database.SessionLocal()
    try:
        s.get(models.User, ids["boss"]).avatar_frame = "rainbow"
        s.commit()
    finally:
        s.close()
    assert set(client.get("/api/cosmetics/crew", headers=_h(tok, "boss")).json()) == {str(ids["alice"])}

    _set(client, tok["boss"], "avatar_frames_enabled", "false")
    assert client.get("/api/cosmetics/crew", headers=_h(tok, "boss")).json() == {}
    # Switched back on: nothing was lost.
    _set(client, tok["boss"], "avatar_frames_enabled", "true")
    assert client.get("/api/cosmetics/crew", headers=_h(tok, "boss")).json()[str(ids["alice"])]["frame"] == "holo"


def test_a_deleted_member_wears_nothing(client):
    ids, tok = _crew(client)
    _buy(client, tok, "alice", "holo")
    assert client.delete(f"/api/users/{ids['alice']}", headers=_h(tok, "boss")).status_code == 200
    s = database.SessionLocal()
    try:
        user = s.get(models.User, ids["alice"])
        assert (user.avatar_frame, user.name_effect) == (None, None)
        assert cosmetics.crew_styles(s) == {}
    finally:
        s.close()


def test_two_purchases_at_once_never_spend_the_same_xp(client, monkeypatch):
    """300 XP, holo (200) and gold (250) bought in the same instant: one goes
    through, the other is 400. Each waits, right after reading the balance, for
    the other to have read it too: with the write lock the second can't even
    start, the gate times out, and it then reads what's left."""
    ids, tok = _crew(client)
    real_balance = cards.xp_balance
    gate = threading.Barrier(2, timeout=2)

    def balance_then_wait(*args, **kwargs):
        value = real_balance(*args, **kwargs)
        try:
            gate.wait()
        except threading.BrokenBarrierError:
            pass
        return value

    monkeypatch.setattr(cards, "xp_balance", balance_then_wait)
    results = run_concurrently(
        lambda: _buy(client, tok, "alice", "holo").status_code,
        lambda: _buy(client, tok, "alice", "gold").status_code,
    )
    assert sorted(results) == [200, 400]
    s = database.SessionLocal()
    try:
        assert s.query(models.UserCosmetic).count() == 1
        assert real_balance(s, s.get(models.User, ids["alice"])) >= 0
    finally:
        s.close()


def test_the_kiosk_gets_the_frames(client):
    """The kiosk has no member session (no /cosmetics/crew): its summary carries
    the frame of each attendee."""
    ids, tok = _crew(client)
    _buy(client, tok, "alice", "holo")
    s = database.SessionLocal()
    try:
        today = date.today()
        event = models.LanEvent(title="LAN now", start_date=today, end_date=today + timedelta(days=2),
                                created_by=ids["boss"])
        s.add(event)
        s.flush()
        for uid in ids.values():
            s.add(models.EventRSVP(event_id=event.id, user_id=uid, status="in"))
        s.commit()
    finally:
        s.close()
    _set(client, tok["boss"], "kiosk_enabled", "true")
    token = client.post("/api/kiosk/admin/token", headers=_h(tok, "boss")).json()["token"]
    body = client.get("/api/kiosk/summary", headers={"X-Kiosk-Token": token}).json()
    frames = {a["username"]: a["frame"] for a in body["arrivals"]["attendees"]}
    assert frames == {"alice": "holo", "boss": None}
