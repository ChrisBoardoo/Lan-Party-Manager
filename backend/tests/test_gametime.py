"""Game time — /api/gametime: the desktop app's heartbeats, the sessions they
build, and what a LAN's page reads back (totals, members, heatmap, now playing)."""
import json
import random
from collections import defaultdict
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

import database
import models
import router_gametime
from conftest import register, login, auth_header, make_user, run_concurrently
from limiter import limiter
from schemas import (
    GametimeEventOut, GametimeGameLine, GametimeHeatCell, GametimeLongest, GametimeMemberGame,
    GametimeMemberLine, GametimeNowPlaying,
)


def _lan(user_ids, *, start=-1, end=1, status="in"):
    today = date.today()
    s = database.SessionLocal()
    try:
        event = models.LanEvent(
            title="LAN", start_date=today + timedelta(days=start), end_date=today + timedelta(days=end),
            created_by=1,
        )
        s.add(event)
        s.commit()
        for uid in user_ids:
            s.add(models.EventRSVP(event_id=event.id, user_id=uid, status=status))
        s.commit()
        return event.id
    finally:
        s.close()


@pytest.fixture
def crew(client):
    register(client, "founder", "founder@example.com")  # first user = admin (id 1)
    admin = login(client, "founder")
    client.put("/api/settings/gametime_enabled", json={"value": "true"},
               headers=auth_header(admin)).raise_for_status()
    ids, tokens = {}, {}
    for name in ("cross", "bob"):
        ids[name] = make_user(name)
        tokens[name] = login(client, name)
    event_id = _lan(ids.values())
    return SimpleNamespace(admin=admin, ids=ids, tokens=tokens, event_id=event_id)


def _beat(client, token, *games, visible=True):
    body = {"games": [{"key": k, "name": n} for k, n in games], "visible": visible}
    return client.post("/api/gametime/heartbeat", json=body, headers=auth_header(token))


def _sessions(**filters):
    s = database.SessionLocal()
    try:
        return s.query(models.GameSession).filter_by(**filters).order_by(models.GameSession.id).all()
    finally:
        s.close()


def _shift(minutes, **filters):
    """Move sessions back in time, as if their heartbeats had come earlier."""
    s = database.SessionLocal()
    try:
        for gs in s.query(models.GameSession).filter_by(**filters).all():
            gs.started_at -= timedelta(minutes=minutes)
            gs.last_seen_at -= timedelta(minutes=minutes)
        s.commit()
    finally:
        s.close()


def _stats(client, token, event_id):
    r = client.get(f"/api/gametime/events/{event_id}", headers=auth_header(token))
    r.raise_for_status()
    return r.json()


CS2 = ("exe:cs2", "Counter-Strike 2")
LOL = ("exe:lol", "League of Legends")


# ── The flag ─────────────────────────────────────────────────────────────────

def test_feature_is_off_by_default(client):
    register(client, "founder", "founder@example.com")
    make_user("cross")
    token = login(client, "cross")
    assert _beat(client, token, CS2).status_code == 404
    status = client.get("/api/gametime/status", headers=auth_header(token)).json()
    assert status == {"enabled": False, "lan_in_progress": False}


def test_an_admin_heartbeat_is_refused_with_the_feature_off(client):
    """Admins pass require_feature everywhere else; here they must not, or an
    admin's app would count with the feature turned off."""
    register(client, "founder", "founder@example.com")
    admin = login(client, "founder")
    assert _beat(client, admin, CS2).status_code == 404
    assert _sessions() == []


def test_status_during_and_outside_a_lan(client, crew):
    status = client.get("/api/gametime/status", headers=auth_header(crew.tokens["cross"])).json()
    assert status == {"enabled": True, "lan_in_progress": True}
    s = database.SessionLocal()
    try:
        s.query(models.EventRSVP).filter(models.EventRSVP.user_id == crew.ids["cross"]).update({"status": "out"})
        s.commit()
    finally:
        s.close()
    status = client.get("/api/gametime/status", headers=auth_header(crew.tokens["cross"])).json()
    assert status == {"enabled": True, "lan_in_progress": False}


def test_endpoints_need_a_login(client):
    assert client.get("/api/gametime/status").status_code == 401
    assert client.get("/api/gametime/catalog").status_code == 401
    assert client.post("/api/gametime/heartbeat", json={"games": []}).status_code == 401


# ── Heartbeats and sessions ──────────────────────────────────────────────────

def test_first_heartbeat_opens_a_session_under_the_running_lan(client, crew):
    r = _beat(client, crew.tokens["cross"], CS2)
    assert r.status_code == 200
    assert r.json() == {"counted": 1, "event_id": crew.event_id}
    [gs] = _sessions()
    assert (gs.user_id, gs.event_id, gs.game_key, gs.game_name) == (crew.ids["cross"], crew.event_id, *CS2)
    assert gs.started_at == gs.last_seen_at


def test_next_heartbeat_extends_the_session_on_the_server_clock(client, crew):
    _beat(client, crew.tokens["cross"], CS2)
    _shift(2)  # the first heartbeat came two minutes ago
    _beat(client, crew.tokens["cross"], CS2)
    [gs] = _sessions()
    played = gs.last_seen_at - gs.started_at
    assert timedelta(minutes=2) - timedelta(seconds=5) <= played <= timedelta(minutes=2, seconds=5)


def test_a_gap_longer_than_three_minutes_starts_a_new_session(client, crew):
    _beat(client, crew.tokens["cross"], CS2)
    _shift(10)
    _beat(client, crew.tokens["cross"], CS2)
    assert len(_sessions()) == 2


def test_heartbeats_closer_than_twenty_seconds_are_not_written(client, crew):
    _beat(client, crew.tokens["cross"], CS2)
    [before] = _sessions()
    _beat(client, crew.tokens["cross"], CS2)
    [after] = _sessions()
    assert after.last_seen_at == before.last_seen_at


def test_a_flood_of_heartbeats_adds_no_time(client, crew):
    for _ in range(20):
        _beat(client, crew.tokens["cross"], CS2).raise_for_status()
    [gs] = _sessions()
    assert gs.last_seen_at - gs.started_at < timedelta(seconds=5)


def test_two_games_at_once_are_two_sessions_and_duplicates_count_once(client, crew):
    r = _beat(client, crew.tokens["cross"], CS2, LOL, CS2)
    assert r.json()["counted"] == 2
    assert sorted(gs.game_key for gs in _sessions()) == ["exe:cs2", "exe:lol"]


def test_outside_a_lan_the_session_has_no_event(client, crew):
    s = database.SessionLocal()
    try:
        s.query(models.LanEvent).update({"start_date": date.today() + timedelta(days=5),
                                         "end_date": date.today() + timedelta(days=7)})
        s.commit()
    finally:
        s.close()
    assert _beat(client, crew.tokens["cross"], CS2).json() == {"counted": 1, "event_id": None}
    assert _stats(client, crew.tokens["cross"], crew.event_id)["total_seconds"] == 0


def test_a_lan_starting_mid_game_starts_a_new_session(client, crew):
    s = database.SessionLocal()
    try:
        s.query(models.EventRSVP).filter(models.EventRSVP.user_id == crew.ids["cross"]).update({"status": "out"})
        s.commit()
        _beat(client, crew.tokens["cross"], CS2)
        _shift(1)
        s.query(models.EventRSVP).filter(models.EventRSVP.user_id == crew.ids["cross"]).update({"status": "in"})
        s.commit()
    finally:
        s.close()
    _beat(client, crew.tokens["cross"], CS2)
    assert [gs.event_id for gs in _sessions()] == [None, crew.event_id]


@pytest.mark.parametrize("game", [
    {"key": "CS2", "name": "x"},            # upper case
    {"key": "exe cs2", "name": "x"},        # space
    {"key": "", "name": "x"},
    {"key": "a" * 65, "name": "x"},
    {"key": "exe:cs2", "name": ""},
    {"key": "exe:cs2", "name": "x" * 81},
])
def test_malformed_games_are_422(client, crew, game):
    r = client.post("/api/gametime/heartbeat", json={"games": [game]}, headers=auth_header(crew.tokens["cross"]))
    assert r.status_code == 422


def test_more_than_three_games_is_422(client, crew):
    games = [(f"exe:g{i}", f"Game {i}") for i in range(4)]
    assert _beat(client, crew.tokens["cross"], *games).status_code == 422


def test_names_lose_control_characters_and_extra_spaces(client, crew):
    _beat(client, crew.tokens["cross"], ("exe:x", "  Star\u0007   Citizen\n "))
    assert _sessions()[0].game_name == "Star Citizen"


def test_a_name_with_nothing_printable_is_not_counted(client, crew):
    assert _beat(client, crew.tokens["cross"], ("exe:x", "\u0007\u0008")).json()["counted"] == 0
    assert _sessions() == []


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


def test_heartbeats_are_rate_limited_per_account_not_per_ip(client, crew):
    """Every test request comes from the same client address, like a LAN
    behind one public IP: one member over the limit leaves the others alone."""
    with _rate_limited():
        for _ in range(5):
            assert _beat(client, crew.tokens["cross"], CS2).status_code == 200
        assert _beat(client, crew.tokens["cross"], CS2).status_code == 429
        assert _beat(client, crew.tokens["bob"], CS2).status_code == 200


A, B, C, D = (("exe:a", "A"), ("exe:b", "B"), ("exe:c", "C"), ("exe:d", "D"))


def test_at_most_three_games_count_at_once(client, crew):
    assert _beat(client, crew.tokens["cross"], A, B, C).status_code == 200
    r = _beat(client, crew.tokens["cross"], D)
    assert r.status_code == 409
    assert "3 games" in r.json()["detail"]
    assert sorted(gs.game_key for gs in _sessions()) == ["exe:a", "exe:b", "exe:c"]
    # Another member has slots of their own.
    assert _beat(client, crew.tokens["bob"], D).status_code == 200


def test_a_refused_game_does_not_cost_the_others_their_time(client, crew):
    _beat(client, crew.tokens["cross"], A, B, C)
    _shift(1)
    assert _beat(client, crew.tokens["cross"], A, B, D).status_code == 409
    by_key = {gs.game_key: gs for gs in _sessions()}
    assert "exe:d" not in by_key
    for key in ("exe:a", "exe:b"):
        assert by_key[key].last_seen_at - by_key[key].started_at >= timedelta(seconds=55)
    assert by_key["exe:c"].last_seen_at == by_key["exe:c"].started_at


def test_a_slot_frees_up_once_a_game_has_stopped(client, crew):
    _beat(client, crew.tokens["cross"], A, B, C)
    _shift(4)  # longer ago than SESSION_GAP: those three are over
    assert _beat(client, crew.tokens["cross"], D).status_code == 200


def test_a_lan_starting_while_three_games_run_takes_them_over(client, crew):
    """The same games under the LAN replace their sessions outside it: no
    extra slot needed."""
    s = database.SessionLocal()
    try:
        s.query(models.EventRSVP).filter(models.EventRSVP.user_id == crew.ids["cross"]).update({"status": "out"})
        s.commit()
        _beat(client, crew.tokens["cross"], A, B, C)
        _shift(1)
        s.query(models.EventRSVP).filter(models.EventRSVP.user_id == crew.ids["cross"]).update({"status": "in"})
        s.commit()
    finally:
        s.close()
    assert _beat(client, crew.tokens["cross"], A, B, C).status_code == 200
    assert sorted((gs.event_id or 0, gs.game_key) for gs in _sessions())[-3:] == [
        (crew.event_id, "exe:a"), (crew.event_id, "exe:b"), (crew.event_id, "exe:c"),
    ]


def test_heartbeats_sent_at_once_do_not_open_more_than_three_games(client, crew):
    beats = [
        (lambda i=i: _beat(client, crew.tokens["cross"], *[(f"exe:g{i}{j}", f"G{i}{j}") for j in range(3)]))
        for i in range(5)
    ]
    statuses = sorted(r.status_code for r in run_concurrently(*beats))
    assert statuses == [200, 409, 409, 409, 409], statuses
    assert len(_sessions()) == 3


def _logged_games(user_id, event_id, n):
    """n different games, each played (and over) at this LAN."""
    t0 = datetime.utcnow() - timedelta(days=1)
    s = database.SessionLocal()
    try:
        s.add_all(models.GameSession(
            user_id=user_id, event_id=event_id, game_key=f"exe:old{i}", game_name=f"Old {i}",
            started_at=t0, last_seen_at=t0 + timedelta(minutes=5),
        ) for i in range(n))
        s.commit()
    finally:
        s.close()


def test_a_member_logs_at_most_fifty_games_per_lan(client, crew):
    _logged_games(crew.ids["cross"], crew.event_id, router_gametime.MAX_GAMES_PER_LAN - 1)
    assert _beat(client, crew.tokens["cross"], A).status_code == 200  # the 50th
    _shift(10)
    r = _beat(client, crew.tokens["cross"], B)
    assert r.status_code == 409
    assert "50 different games" in r.json()["detail"]
    # A game already played at this LAN still counts; another member isn't concerned.
    assert _beat(client, crew.tokens["cross"], ("exe:old7", "Old 7")).status_code == 200
    assert _beat(client, crew.tokens["bob"], B).status_code == 200
    assert len({gs.game_key for gs in _sessions(user_id=crew.ids["cross"])}) == 50


def test_the_per_lan_cap_leaves_play_outside_a_lan_alone(client, crew):
    _logged_games(crew.ids["cross"], crew.event_id, router_gametime.MAX_GAMES_PER_LAN)
    s = database.SessionLocal()
    try:
        s.query(models.EventRSVP).filter(models.EventRSVP.user_id == crew.ids["cross"]).update({"status": "out"})
        s.commit()
    finally:
        s.close()
    assert _beat(client, crew.tokens["cross"], B).json() == {"counted": 1, "event_id": None}


def test_a_game_links_to_the_catalog_but_never_creates_a_row(client, crew):
    s = database.SessionLocal()
    try:
        s.add(models.Game(name="Counter-Strike 2 / CS:S", is_custom=False))
        s.commit()
        cs_id = s.query(models.Game.id).filter_by(name="Counter-Strike 2 / CS:S").scalar()
    finally:
        s.close()
    _beat(client, crew.tokens["cross"], CS2, ("steam:999", "Some Indie Game"))
    by_key = {gs.game_key: gs for gs in _sessions()}
    assert by_key["exe:cs2"].game_id == cs_id  # through the served list's `catalog` name
    assert by_key["steam:999"].game_id is None
    s = database.SessionLocal()
    try:
        assert s.query(models.Game).count() == 1
    finally:
        s.close()


# ── What a LAN reads back ────────────────────────────────────────────────────

def _played(user_id, event_id, key, name, start, minutes, visible=True):
    s = database.SessionLocal()
    try:
        s.add(models.GameSession(
            user_id=user_id, event_id=event_id, game_key=key, game_name=name, visible=visible,
            started_at=start, last_seen_at=start + timedelta(minutes=minutes),
        ))
        s.commit()
    finally:
        s.close()


def test_event_totals_members_and_longest(client, crew):
    t0 = datetime(2026, 10, 15, 18, 0)
    _played(crew.ids["cross"], crew.event_id, *CS2, t0, 120)
    _played(crew.ids["cross"], crew.event_id, *CS2, t0 + timedelta(hours=3), 60)
    _played(crew.ids["cross"], crew.event_id, *LOL, t0, 30)
    _played(crew.ids["bob"], crew.event_id, *LOL, t0, 90)
    _played(crew.ids["bob"], None, *LOL, t0, 500)  # outside the LAN: not counted here

    out = _stats(client, crew.tokens["bob"], crew.event_id)
    assert out["total_seconds"] == (120 + 60 + 30 + 90) * 60
    assert [(g["game_name"], g["seconds"], g["players"]) for g in out["games"]] == [
        ("Counter-Strike 2", 180 * 60, 1),
        ("League of Legends", 120 * 60, 2),
    ]
    assert [(m["username"], m["seconds"]) for m in out["members"]] == [("cross", 210 * 60), ("bob", 90 * 60)]
    assert [g["game_name"] for g in out["members"][0]["games"]] == ["Counter-Strike 2", "League of Legends"]
    assert out["longest"] == {"user_id": crew.ids["cross"], "username": "cross",
                              "game_name": "Counter-Strike 2", "seconds": 120 * 60}


def test_heatmap_cuts_sessions_at_local_hours(client, crew):
    s = database.SessionLocal()
    try:
        s.add(models.AppSetting(key="app_timezone", value="Europe/Paris"))
        s.commit()
    finally:
        s.close()
    # 22:30 → 00:15 UTC on 15/10 = 00:30 → 02:15 in Paris (UTC+2) on 16/10.
    _played(crew.ids["cross"], crew.event_id, *CS2, datetime(2026, 10, 15, 22, 30), 105)
    out = _stats(client, crew.tokens["cross"], crew.event_id)
    assert [(c["day"], c["hour"], c["seconds"]) for c in out["heatmap"]] == [
        ("2026-10-16", 0, 30 * 60),
        ("2026-10-16", 1, 60 * 60),
        ("2026-10-16", 2, 15 * 60),
    ]
    assert sum(c["seconds"] for c in out["heatmap"]) == out["total_seconds"]


def test_now_playing_lists_recent_visible_sessions_only(client, crew):
    now = datetime.utcnow()
    _played(crew.ids["cross"], crew.event_id, *CS2, now - timedelta(minutes=30), 29)
    _played(crew.ids["bob"], crew.event_id, *LOL, now - timedelta(minutes=30), 29, visible=False)
    _played(crew.ids["bob"], crew.event_id, *CS2, now - timedelta(hours=3), 60)  # over
    out = _stats(client, crew.tokens["cross"], crew.event_id)
    assert [(p["username"], p["game_name"]) for p in out["now_playing"]] == [("cross", "Counter-Strike 2")]
    # Hidden from "now playing", still counted.
    assert out["total_seconds"] == (29 + 29 + 60) * 60


def test_hiding_takes_effect_on_the_next_heartbeat(client, crew):
    _beat(client, crew.tokens["cross"], CS2)
    _shift(1)
    _beat(client, crew.tokens["cross"], CS2, visible=False)
    assert _stats(client, crew.tokens["cross"], crew.event_id)["now_playing"] == []


def test_event_stats_are_404_with_the_feature_off_except_for_admins(client, crew):
    client.put("/api/settings/gametime_enabled", json={"value": "false"},
               headers=auth_header(crew.admin)).raise_for_status()
    r = client.get(f"/api/gametime/events/{crew.event_id}", headers=auth_header(crew.tokens["cross"]))
    assert r.status_code == 404
    assert client.get(f"/api/gametime/events/{crew.event_id}", headers=auth_header(crew.admin)).status_code == 200


def test_unknown_event_is_404(client, crew):
    r = client.get("/api/gametime/events/999", headers=auth_header(crew.tokens["cross"]))
    assert r.status_code == 404


def test_deleting_the_event_keeps_its_sessions_outside_any_lan(client, crew):
    _beat(client, crew.tokens["cross"], CS2)
    client.delete(f"/api/events/{crew.event_id}", headers=auth_header(crew.admin)).raise_for_status()
    [gs] = _sessions()
    assert gs.event_id is None


# ── The same page, added up in SQL ───────────────────────────────────────────
# The page used to load every session of the LAN and add them up in Python.
# `_row_by_row` is that computation, kept as the reference: the SQL version
# must give the very same page, orderings and second truncations included.

def _row_by_row(event_id, tz):
    def seconds(s):
        return max(0, int((s.last_seen_at - s.started_at).total_seconds()))

    def heatmap(sessions):
        cells = defaultdict(int)
        for s in sessions:
            cur = s.started_at.replace(tzinfo=timezone.utc)
            end = s.last_seen_at.replace(tzinfo=timezone.utc)
            while cur < end:
                local = cur.astimezone(tz)
                hour_start = local.replace(minute=0, second=0, microsecond=0).astimezone(timezone.utc)
                nxt = min(hour_start + timedelta(hours=1), end)
                cells[(local.date(), local.hour)] += int((nxt - cur).total_seconds())
                cur = nxt
        return [GametimeHeatCell(day=d, hour=h, seconds=v) for (d, h), v in sorted(cells.items()) if v > 0]

    db = database.SessionLocal()
    try:
        sessions = (
            db.query(models.GameSession).filter(models.GameSession.event_id == event_id)
            .order_by(models.GameSession.id).all()
        )
        users = {u.id: u for u in db.query(models.User).filter(models.User.id.in_({s.user_id for s in sessions}))}
        by_game, by_member, longest = {}, defaultdict(dict), None
        for s in sessions:
            secs = seconds(s)
            g = by_game.setdefault(s.game_key, {"name": s.game_name, "game_id": s.game_id, "seconds": 0, "players": set()})
            g["seconds"] += secs
            g["players"].add(s.user_id)
            m = by_member[s.user_id].setdefault(s.game_key, [s.game_name, 0])
            m[1] += secs
            if longest is None or secs > seconds(longest):
                longest = s
        games = sorted(
            (GametimeGameLine(game_key=k, game_name=g["name"], game_id=g["game_id"], seconds=g["seconds"],
                              players=len(g["players"])) for k, g in by_game.items()),
            key=lambda line: (-line.seconds, line.game_name.lower()),
        )
        members = []
        for user_id, played in by_member.items():
            u = users[user_id]
            lines = sorted((GametimeMemberGame(game_key=k, game_name=n, seconds=v) for k, (n, v) in played.items()),
                           key=lambda line: -line.seconds)
            members.append(GametimeMemberLine(user_id=u.id, username=u.username, avatar_url=u.avatar_url,
                                              seconds=sum(line.seconds for line in lines), games=lines))
        members.sort(key=lambda m: (-m.seconds, m.username.lower()))
        cutoff = datetime.utcnow() - router_gametime.SESSION_GAP
        now_playing = [
            GametimeNowPlaying(user_id=s.user_id, username=users[s.user_id].username,
                               avatar_url=users[s.user_id].avatar_url, game_name=s.game_name, since=s.started_at)
            for s in sorted(sessions, key=lambda s: s.started_at)
            if s.last_seen_at >= cutoff and s.visible and users[s.user_id].is_active
        ]
        longest_out = None
        if longest and seconds(longest) > 0:
            u = users[longest.user_id]
            longest_out = GametimeLongest(user_id=u.id, username=u.username, game_name=longest.game_name,
                                          seconds=seconds(longest))
        return GametimeEventOut(
            event_id=event_id, total_seconds=sum(g.seconds for g in games), games=games, members=members,
            heatmap=heatmap(sessions), now_playing=now_playing, longest=longest_out,
        ).model_dump(mode="json")
    finally:
        db.close()


def _set_timezone(name):
    s = database.SessionLocal()
    try:
        s.add(models.AppSetting(key="app_timezone", value=name))
        s.commit()
    finally:
        s.close()


def _a_weekend_of_play(crew):
    """Four members, eight games (one key under two names), three days in
    microseconds, the night Paris leaves summer time included; sessions of
    another LAN and outside any LAN; ties for every ordering; some playing
    now, shown, hidden or deactivated since."""
    rng = random.Random(2026)
    carol, dave = make_user("carol"), make_user("dave")
    members = [crew.ids["cross"], crew.ids["bob"], carol, dave]
    other_lan = _lan([carol])
    games = [
        CS2, ("exe:cs2", "CS2"), LOL, ("steam:252950", "Rocket League"), ("epic:fortnite", "Fortnite"),
        ("steam:945360", "Among Us"), ("exe:tf2", "Team Fortress 2"), ("steam:1966720", "Lethal Company"),
    ]
    base = datetime(2026, 10, 23, 14, 0)  # Friday 16:00 in Paris; Sunday 25 at 03:00 the clocks go back
    rows = []
    for _ in range(240):
        key, name = rng.choice(games)
        start = base + timedelta(microseconds=rng.randrange(3 * 86400 * 10**6))
        length = 0 if rng.random() < 0.1 else rng.randrange(10**6, 5 * 3600 * 10**6)
        rows.append(models.GameSession(
            user_id=rng.choice(members), event_id=rng.choices([crew.event_id, None, other_lan], [8, 1, 1])[0],
            game_key=key, game_name=name, visible=rng.random() < 0.8,
            started_at=start, last_seen_at=start + timedelta(microseconds=length),
        ))

    def played(user_id, key, name, start, length, event_id=crew.event_id, visible=True):
        rows.append(models.GameSession(user_id=user_id, event_id=event_id, game_key=key, game_name=name,
                                       visible=visible, started_at=start, last_seen_at=start + length))

    t = datetime(2026, 10, 24, 9, 0, 0, 250_000)
    # Two games with the same time: by name. Same name too: the first one seen.
    played(carol, "tie:b", "Zeta", t, timedelta(hours=2))
    played(carol, "tie:a", "alpha", t, timedelta(hours=2))
    played(crew.ids["bob"], "tie:c", "Same", t, timedelta(hours=1))
    played(crew.ids["bob"], "tie:d", "Same", t, timedelta(hours=1))
    # Two sessions share the longest: the first one is the record.
    played(crew.ids["bob"], *CS2, t, timedelta(hours=10))
    played(crew.ids["cross"], *LOL, t, timedelta(hours=10))
    now = datetime.utcnow()
    played(crew.ids["cross"], *CS2, now - timedelta(minutes=40), timedelta(minutes=39, seconds=30))
    played(crew.ids["bob"], *LOL, now - timedelta(minutes=20), timedelta(minutes=19, seconds=30), visible=False)
    played(dave, "exe:tf2", "Team Fortress 2", now - timedelta(minutes=5), timedelta(minutes=4, seconds=30))
    played(carol, *CS2, now - timedelta(minutes=8), timedelta(minutes=7, seconds=30), event_id=other_lan)
    played(crew.ids["cross"], *LOL, now - timedelta(minutes=30), timedelta(minutes=20))  # over

    s = database.SessionLocal()
    try:
        s.add_all(rows)
        s.query(models.User).filter(models.User.id == dave).update({"is_active": False})
        s.commit()
    finally:
        s.close()


def test_the_page_added_up_in_sql_is_the_row_by_row_page(client, crew):
    _set_timezone("Europe/Paris")
    _a_weekend_of_play(crew)
    out = _stats(client, crew.tokens["cross"], crew.event_id)
    assert out == _row_by_row(crew.event_id, ZoneInfo("Europe/Paris"))
    # Read off the row-by-row page before the switch to SQL. (The heatmap's
    # sum isn't pinned: the sessions playing now are cut at hour boundaries
    # that depend on the clock, a second either way.)
    assert out["total_seconds"] == 1735812
    assert [(g["game_key"], g["game_name"], g["seconds"], g["players"]) for g in out["games"]] == [
        ("exe:cs2", "CS2", 391548, 4), ("exe:lol", "League of Legends", 315960, 4),
        ("exe:tf2", "Team Fortress 2", 255889, 4), ("steam:945360", "Among Us", 218438, 4),
        ("epic:fortnite", "Fortnite", 214758, 4), ("steam:252950", "Rocket League", 213652, 4),
        ("steam:1966720", "Lethal Company", 103967, 4), ("tie:a", "alpha", 7200, 1), ("tie:b", "Zeta", 7200, 1),
        ("tie:c", "Same", 3600, 1), ("tie:d", "Same", 3600, 1),
    ]
    assert [(m["username"], m["seconds"]) for m in out["members"]] == [
        ("cross", 547929), ("bob", 404371), ("carol", 395517), ("dave", 387995),
    ]
    assert [g["game_key"] for g in out["members"][2]["games"]][-2:] == ["tie:b", "tie:a"]
    assert out["longest"] == {"user_id": crew.ids["bob"], "username": "bob",
                              "game_name": "Counter-Strike 2", "seconds": 10 * 3600}
    assert [(p["username"], p["game_name"]) for p in out["now_playing"]] == [("cross", "Counter-Strike 2")]


def test_heatmap_follows_a_half_hour_timezone(client, crew):
    """Kolkata is UTC+5:30: its hours start at half past in UTC."""
    _set_timezone("Asia/Kolkata")
    # 12:00 → 13:15 UTC = 17:30 → 18:45 in Kolkata.
    _played(crew.ids["cross"], crew.event_id, *CS2, datetime(2026, 10, 15, 12, 0), 75)
    out = _stats(client, crew.tokens["cross"], crew.event_id)
    assert [(c["day"], c["hour"], c["seconds"]) for c in out["heatmap"]] == [
        ("2026-10-15", 17, 30 * 60),
        ("2026-10-15", 18, 45 * 60),
    ]
    assert out == _row_by_row(crew.event_id, ZoneInfo("Asia/Kolkata"))


# ── The served list ──────────────────────────────────────────────────────────

def test_catalog_is_served_and_its_keys_pass_the_heartbeat_check(client, crew):
    out = client.get("/api/gametime/catalog", headers=auth_header(crew.tokens["cross"])).json()
    assert out["games"] and out["ignore_exes"] and out["ignore_steam_apps"]
    keys = [g["key"] for g in out["games"]]
    assert len(keys) == len(set(keys))
    exes = [e.lower() for g in out["games"] for e in g["exes"]]
    assert len(exes) == len(set(exes)), "one executable, one game"
    for g in out["games"]:
        assert _beat(client, crew.tokens["cross"], (g["key"], g["name"])).status_code == 200
        _shift(10)  # one game after the other, each over before the next


def test_catalog_names_exist_in_the_seed():
    """A `catalog` name that isn't in the seed would silently never link."""
    with open(router_gametime.CATALOG_PATH.parent / "games_catalog_seed.json", encoding="utf-8") as f:
        seed = {g["name"] for g in json.load(f)}
    for g in router_gametime.load_catalog()["games"]:
        if g.get("catalog"):
            assert g["catalog"] in seed, g
