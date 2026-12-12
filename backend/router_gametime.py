"""Game time — /api/gametime

What the crew played during a LAN, and for how long, as the members' desktop
apps see it: the app looks at the running processes, recognises a game (its
launcher's manifests, or the list served by GET /catalog), and sends a
heartbeat every minute while the game runs. Only "I'm playing X" leaves the
machine — never the process list.

Heartbeat rules (POST /heartbeat):
- time is the server's clock: a heartbeat extends the member's open session of
  that game (last one seen less than SESSION_GAP ago, same LAN) to now, or opens
  a new one. A session lasts last_seen_at − started_at, so a forged or doubled
  heartbeat can't add time that didn't pass — at worst, a member who sends
  heartbeats for a game they don't play is a member leaving a game open;
- heartbeats closer than MIN_WRITE apart for the same session aren't written
  (an app restarting in a loop costs nothing);
- a heartbeat sent while a LAN the member RSVP'd "in" to runs is filed under it
  (event_utils.lan_in_progress, same rule as the LoL capture); any other is kept
  with no event. Whether the app counts outside a LAN at all is the member's
  choice, made in the desktop app (GET /status tells it whether a LAN is on);
- at most 3 games per heartbeat, names cut to 80 characters, keys checked;
- bounded per member, whatever the app sends: HEARTBEAT_RATE heartbeats
  (keyed by account: a whole LAN shares one public IP), MAX_OPEN_GAMES games
  counting at once, MAX_GAMES_PER_LAN different games in one LAN. A game over
  a cap is refused with a 409; the other games of the same heartbeat are
  counted all the same. Heartbeats are serialized, so two sent at once can't
  both find room under a cap;
- no XP: game time pays nothing, or leaving a game open overnight would.

Stats are derived on read (GET /events/{id}), added up by SQLite: the page
reads a few lines per member and game, never the LAN's sessions one by one.
"Now playing" lists only the sessions whose member left "show what I'm
playing" on.

Gated by the `gametime` feature flag (default OFF, see router_settings).
"""
import json
import math
from collections import defaultdict
from datetime import datetime, time, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import distinct, func, text
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from event_utils import _instance_tz, lan_in_progress
from limiter import account_key, limiter
from models import Game, GameSession, LanEvent, User
from router_settings import is_feature_enabled, require_feature
from schemas import (
    GametimeBeatIn, GametimeBeatOut, GametimeCatalogOut, GametimeEventOut, GametimeGameLine,
    GametimeHeatCell, GametimeLongest, GametimeMemberGame, GametimeMemberLine, GametimeNowPlaying,
    GametimeStatusOut,
)

router = APIRouter()

# The desktop app sends one heartbeat a minute; a session survives a few
# missed ones (a slow network, the app restarting) before a new one starts.
SESSION_GAP = timedelta(minutes=3)
MIN_WRITE = timedelta(seconds=20)

# The app sends one heartbeat every 60 s (gametime.rs, TICK), plus one right
# away when its loop restarts (a new login, counting switched back on, at
# most every 15 s): 5 a minute is never reached by an app, and still caps the
# writes a member can cause.
HEARTBEAT_RATE = "5/minute"
# Games counting at once for a member — what one heartbeat may list. A game
# seen less than SESSION_GAP ago still counts; a new one waits for a slot, so
# parallel sessions can't multiply a member's time beyond this.
MAX_OPEN_GAMES = 3
# Different games one member may log during one LAN. The served list knows
# a few dozen games and a member plays a handful in a weekend: never reached
# in play, and it caps the lines a member adds to the LAN's page.
MAX_GAMES_PER_LAN = 50

CATALOG_PATH = Path(__file__).resolve().parent / "gametime_catalog.json"


@lru_cache(maxsize=1)
def load_catalog() -> dict:
    with open(CATALOG_PATH, encoding="utf-8") as f:
        return json.load(f)


def _catalog_names() -> Dict[str, str]:
    """game key → the shared catalog's name for it, from the served list."""
    return {g["key"]: g.get("catalog") or g["name"] for g in load_catalog()["games"]}


def _clean_name(name: str) -> str:
    name = "".join(ch for ch in name if ch.isprintable())
    return " ".join(name.split())[:80]


def _catalog_game_id(db: Session, key: str, name: str) -> Optional[int]:
    """The shared catalog's row for this game — looked up, never created:
    detection must not fill the catalog with whatever happens to run."""
    lookup = _catalog_names().get(key, name)
    row = db.query(Game.id).filter(func.lower(Game.name) == lookup.lower()).first()
    return row[0] if row else None


# ── What the desktop app asks and sends ──────────────────────────────────────

@router.get("/status", response_model=GametimeStatusOut)
def status(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Asked by a member's desktop app every few minutes, like the LoL
    capture's /capture-status: is the feature on, and is a LAN they attend
    running. Plain auth rather than require_feature: an admin's app must also
    see `enabled: false`."""
    return GametimeStatusOut(
        enabled=is_feature_enabled(db, "gametime"),
        lan_in_progress=lan_in_progress(db, user) is not None,
    )


@router.get("/catalog", response_model=GametimeCatalogOut)
def catalog(_: User = Depends(get_current_user)):
    """The games the app recognises by executable name, and what it must
    ignore. Served rather than built into the app, so the list grows with a
    server update instead of a new MSI."""
    data = load_catalog()
    return GametimeCatalogOut(
        games=data["games"], ignore_exes=data["ignore_exes"], ignore_steam_apps=data["ignore_steam_apps"],
    )


def _lock(db: Session) -> None:
    """SQLite's write lock, taken before reading what the caps count."""
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


@router.post("/heartbeat", response_model=GametimeBeatOut)
@limiter.limit(HEARTBEAT_RATE, key_func=account_key)
def heartbeat(
    request: Request,
    data: GametimeBeatIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    # Not require_feature: an admin's app must not count with the feature off
    # either (it isn't sent then, see /status — this is the server's own check).
    if not is_feature_enabled(db, "gametime"):
        raise HTTPException(404, "This feature is not enabled")

    event = lan_in_progress(db, user)
    event_id = event.id if event else None
    _lock(db)
    now = datetime.utcnow()
    # The member's open sessions, the latest of each game: at most
    # MAX_OPEN_GAMES games, and only the last few minutes' rows.
    current: Dict[str, GameSession] = {}
    for s in (
        db.query(GameSession)
        .filter(GameSession.user_id == user.id, GameSession.last_seen_at >= now - SESSION_GAP)
        .order_by(GameSession.last_seen_at.desc(), GameSession.id.desc())
    ):
        current.setdefault(s.game_key, s)
    lan_games: Optional[int] = None  # counted on first need
    counted = 0
    refused: Optional[str] = None
    seen = set()
    for game in data.games:
        if game.key in seen:
            continue
        seen.add(game.key)
        name = _clean_name(game.name)
        if not name:
            continue
        session = current.get(game.key)
        # A LAN that starts (or ends) mid-game starts a new session, so a
        # session's time is always counted for one LAN or for none.
        if session and session.event_id == event_id:
            if now - session.last_seen_at >= MIN_WRITE:
                session.last_seen_at = now
            session.visible = data.visible
            counted += 1
            continue
        # A new session. One that takes over the same game's (across a LAN
        # boundary) adds no game counting at once; any other needs a slot.
        if session is None and len(current) >= MAX_OPEN_GAMES:
            refused = refused or f"At most {MAX_OPEN_GAMES} games count at once"
            continue
        if event_id is not None and not _played_at_lan(db, user.id, event_id, game.key):
            if lan_games is None:
                lan_games = _games_at_lan(db, user.id, event_id)
            if lan_games >= MAX_GAMES_PER_LAN:
                refused = refused or f"At most {MAX_GAMES_PER_LAN} different games per LAN"
                continue
            lan_games += 1
        current[game.key] = GameSession(
            user_id=user.id, event_id=event_id, game_id=_catalog_game_id(db, game.key, name),
            game_key=game.key, game_name=name, visible=data.visible,
            started_at=now, last_seen_at=now,
        )
        db.add(current[game.key])
        counted += 1
    db.commit()
    if refused:
        # After the commit: the games that fit keep counting. Refusing the
        # whole heartbeat would cost them this minute, and after a few
        # refusals their session.
        raise HTTPException(409, refused)
    return GametimeBeatOut(counted=counted, event_id=event_id)


def _played_at_lan(db: Session, user_id: int, event_id: int, key: str) -> bool:
    return db.query(GameSession.id).filter(
        GameSession.user_id == user_id, GameSession.event_id == event_id, GameSession.game_key == key,
    ).first() is not None


def _games_at_lan(db: Session, user_id: int, event_id: int) -> int:
    return db.query(func.count(distinct(GameSession.game_key))).filter(
        GameSession.user_id == user_id, GameSession.event_id == event_id,
    ).scalar()


# ── Stats ────────────────────────────────────────────────────────────────────
# Added up by SQLite, never loaded row by row: a LAN's page is read every
# minute by every member while it runs.
#
# `spans` is one LAN's sessions with their start and end as integer
# microseconds since the epoch. SQLite keeps a DateTime as text
# ('YYYY-MM-DD HH:MM:SS.ffffff'): the whole seconds go through strftime on the
# first 19 characters (given the fraction, it rounds to the millisecond and
# can carry into the next second) and the microseconds are read off the text.
# Integer arithmetic from there, so a session's seconds are truncated the way
# int(timedelta.total_seconds()) truncates them; julianday's floating point
# would make a 2-hour session 7199 s. A session lasts last_seen_at − started_at,
# never less than 0.
_SPANS = """
    spans AS (
        SELECT id, user_id, game_key, game_name,
               CAST(strftime('%s', substr(started_at, 1, 19)) AS INTEGER) * 1000000
                   + CAST(substr(started_at, 21, 6) AS INTEGER) AS t0,
               CAST(strftime('%s', substr(last_seen_at, 1, 19)) AS INTEGER) * 1000000
                   + CAST(substr(last_seen_at, 21, 6) AS INTEGER) AS t1
        FROM game_sessions
        WHERE event_id = :event_id
    )"""
_SECONDS = "MAX(0, (t1 - t0) / 1000000)"

# Seconds per member and game, with the game's name and catalog row as its
# member's first session of it carries them.
_LINES_SQL = text(f"""
    WITH {_SPANS},
    lines AS (
        SELECT user_id, game_key, SUM({_SECONDS}) AS seconds, MIN(id) AS first_id
        FROM spans GROUP BY user_id, game_key
    )
    SELECT lines.user_id, lines.game_key, lines.seconds, lines.first_id, s.game_name, s.game_id
    FROM lines JOIN game_sessions AS s ON s.id = lines.first_id
""")

# The longest session; between equals, the first one.
_LONGEST_SQL = text(f"""
    WITH {_SPANS}
    SELECT user_id, game_name, {_SECONDS} AS seconds FROM spans
    ORDER BY seconds DESC, id LIMIT 1
""")

# Seconds per slot of :slot microseconds since the epoch: each session cut at
# the slot boundaries, every piece truncated to whole seconds.
_HEAT_SQL = text(f"""
    WITH RECURSIVE {_SPANS},
    pieces(t, t1) AS (
        SELECT t0, t1 FROM spans WHERE t1 > t0
        UNION ALL
        SELECT (t / :slot + 1) * :slot, t1 FROM pieces WHERE (t / :slot + 1) * :slot < t1
    )
    SELECT t / :slot AS n, SUM((MIN((t / :slot + 1) * :slot, t1) - t) / 1000000) AS seconds
    FROM pieces GROUP BY n
""")


def _heat_slot(event: LanEvent, tz) -> int:
    """The slot sessions are cut into, in seconds: an hour, whose boundaries
    are local hours wherever the offset is whole hours; less where the
    instance's timezone is off the hour during the LAN (India's +5:30, Nepal's
    +5:45), so that every slot falls within one local hour."""
    slot = 3600
    for day in (event.start_date, event.end_date):
        offset = tz.utcoffset(datetime.combine(day, time(12)))
        slot = math.gcd(slot, int(offset.total_seconds()))
    return max(slot, 900)


def _heatmap(db: Session, event: LanEvent, tz) -> List[GametimeHeatCell]:
    """Seconds played per local day and hour: each session is cut at the hour
    boundaries of the instance's timezone."""
    slot = _heat_slot(event, tz)
    cells: Dict[tuple, int] = defaultdict(int)
    for n, secs in db.execute(_HEAT_SQL, {"event_id": event.id, "slot": slot * 1_000_000}):
        local = datetime.fromtimestamp(n * slot, timezone.utc).astimezone(tz)
        cells[(local.date(), local.hour)] += secs
    return [
        GametimeHeatCell(day=day, hour=hour, seconds=secs)
        for (day, hour), secs in sorted(cells.items()) if secs > 0
    ]


@router.get("/events/{event_id}", response_model=GametimeEventOut)
def event_gametime(
    event_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_feature("gametime")),
):
    event = db.query(LanEvent).filter(LanEvent.id == event_id).first()
    if not event:
        raise HTTPException(404, "Event not found")
    # One line per member and game (at most MAX_GAMES_PER_LAN a member), in
    # the order of their first sessions: a game is named by its first one,
    # and between equals the sorts below keep that order.
    lines = sorted(db.execute(_LINES_SQL, {"event_id": event_id}).all(), key=lambda line: line.first_id)
    user_ids = {line.user_id for line in lines}
    users = {u.id: u for u in db.query(User).filter(User.id.in_(user_ids)).all()} if user_ids else {}

    by_game: Dict[str, dict] = {}
    by_member: Dict[int, List[GametimeMemberGame]] = defaultdict(list)
    for line in lines:
        g = by_game.setdefault(line.game_key, {"name": line.game_name, "game_id": line.game_id, "seconds": 0, "players": 0})
        g["seconds"] += line.seconds
        g["players"] += 1
        by_member[line.user_id].append(
            GametimeMemberGame(game_key=line.game_key, game_name=line.game_name, seconds=line.seconds)
        )

    games = sorted(
        (GametimeGameLine(game_key=k, game_name=g["name"], game_id=g["game_id"], seconds=g["seconds"],
                          players=g["players"]) for k, g in by_game.items()),
        key=lambda line: (-line.seconds, line.game_name.lower()),
    )
    members = []
    for user_id, played in by_member.items():
        u = users.get(user_id)
        if not u:
            continue
        played.sort(key=lambda line: -line.seconds)
        members.append(GametimeMemberLine(
            user_id=u.id, username=u.username, avatar_url=u.avatar_url,
            seconds=sum(line.seconds for line in played), games=played,
        ))
    members.sort(key=lambda m: (-m.seconds, m.username.lower()))

    # At most MAX_OPEN_GAMES sessions a member are this recent.
    cutoff = datetime.utcnow() - SESSION_GAP
    now_playing = []
    for s in (
        db.query(GameSession)
        .filter(GameSession.event_id == event_id, GameSession.last_seen_at >= cutoff, GameSession.visible.is_(True))
        .order_by(GameSession.started_at, GameSession.id)
    ):
        u = users.get(s.user_id)
        if u and u.is_active:
            now_playing.append(GametimeNowPlaying(
                user_id=u.id, username=u.username, avatar_url=u.avatar_url,
                game_name=s.game_name, since=s.started_at,
            ))

    longest_out = None
    longest = db.execute(_LONGEST_SQL, {"event_id": event_id}).first()
    if longest and longest.seconds > 0 and longest.user_id in users:
        u = users[longest.user_id]
        longest_out = GametimeLongest(
            user_id=u.id, username=u.username, game_name=longest.game_name, seconds=longest.seconds,
        )

    return GametimeEventOut(
        event_id=event_id,
        total_seconds=sum(g.seconds for g in games),
        games=games,
        members=members,
        heatmap=_heatmap(db, event, _instance_tz(db)),
        now_playing=now_playing,
        longest=longest_out,
    )
