"""Tracked games beyond LoL — /api/tracking (1.6.0, roadmap item 1.1).

The same rules as router_lol, for every game in the registry
(tracked_games.py); its docstring has the reasoning, in short:

* a member's desktop app sends the game's own data (POST /{game}/matches),
  the game's parser turns it into a match, tracked_games.validate bounds it;
* the sender must be one of the players — recognised by their Steam link or
  the game account on their profile, per the game's `identity`;
* the match is filed under the LAN the sender RSVP'd "in" to that runs today,
  or under no LAN (global stats only);
* the same match sent again (every player's app sends it) answers 200 with
  `created: false`, and every sender is recorded — with their own line, if
  the first copy dropped it (they set their account in between). A game without a match id
  of its own (same_match_within_s, World of Warships) is matched by its
  fingerprint and start time, under SQLite's write lock: two members sending
  the same battle at once must not both pass the lookup;
* players are matched to members by identity. A private match keeps its
  unlinked players (they may link later and get it back); a matchmade one
  never stores strangers;
* 30 captures an hour per member at most, all games together (CAPTURE_RATE,
  keyed by account: a whole LAN shares one public IP); each game has its own
  flag (`tracking_<key>_enabled`, default OFF).

Stats are derived on read (tracked_games.player_boards / match_records); a
game's `labels` hook names what each player played as (a ship) on read too.

The Wargaming API key (wargaming.py, ship names for World of Warships) is set
here too, by an admin: /wargaming. It is write-only.
"""
import logging
import re
from datetime import datetime, timedelta
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

import tracked_games
import wargaming
from activity import add_audit, clip
from auth import get_current_user, require_admin
from database import get_db
from event_utils import lan_in_progress
from limiter import account_key, limiter
from models import CapturedMatch, CapturedMatchPlayer, CapturedMatchSubmitter, Game, GameAccount, User
from router_settings import is_feature_enabled
from tracked_games import CaptureError, TrackedGame

router = APIRouter()
logger = logging.getLogger(__name__)

# Per member, keyed by account (a whole LAN shares one public IP), as
# router_lol's: a member's app sends each match they play once, and the
# shortest matches (a Rocket League game, five minutes) make a dozen an hour.
# One budget for all games: a bucket per game would be a bucket per path,
# and any path opens one, a game that doesn't exist included.
CAPTURE_RATE = "30/hour"
# The match list comes in pages of at most this many, newest first.
MATCHES_PAGE = 100
# The admin list of declared accounts: a crew has a few dozen, this is a bound.
MEMBER_ACCOUNTS_MAX = 500
# Cap unlinked roster rows stored per private match and linked rows scanned by /stats.
MAX_PRIVATE_UNLINKED = 24
STATS_LINES_MAX = 20_000


# ── Schemas ──────────────────────────────────────────────────────────────────

class StatFieldOut(BaseModel):
    key: str
    kind: str
    total: bool
    record: bool


class TrackedGameOut(BaseModel):
    key: str
    name: str
    enabled: bool
    identity: str
    regions: list[str]
    categories: list[str]
    stats: list[StatFieldOut]
    sort: str
    catalog_game_id: Optional[int]


class CaptureStatusOut(BaseModel):
    lan_in_progress: bool
    games: dict[str, bool]


class CaptureIn(BaseModel):
    data: Any  # the game's own data, untouched; the game's parser reads it


class CaptureResultOut(BaseModel):
    match_id: int
    created: bool


class PlayerResultIn(BaseModel):
    result: Optional[Literal["win", "loss", "draw"]] = None
    stats: dict[str, float] = Field(default_factory=dict)


class TopPickOut(BaseModel):
    pick: str
    games: int
    info: Optional[dict[str, Any]]  # the game's labels hook: {label, …}, None when unknown


class BoardOut(BaseModel):
    user_id: int
    username: str
    avatar_url: Optional[str]
    games: int
    wins: int
    losses: int
    draws: int
    win_rate: Optional[float]
    totals: dict[str, float]
    averages: dict[str, float]
    top_picks: list[TopPickOut]  # the member's most played, at most tracked_games.TOP_PICKS


class RecordOut(BaseModel):
    stat: str
    value: float
    user_id: int
    username: str
    avatar_url: Optional[str]
    match_id: int


class StatsOut(BaseModel):
    game_key: str
    matches: int
    players: list[BoardOut]
    records: list[RecordOut]


class MatchPlayerOut(BaseModel):
    user_id: Optional[int]
    username: Optional[str]
    player_name: str
    team: Optional[int]
    result: Optional[str]
    stats: dict[str, float]
    pick: Optional[str]
    pick_info: Optional[dict[str, Any]]


class MatchOut(BaseModel):
    id: int
    event_id: Optional[int]
    category: Optional[str]
    mode: Optional[str]
    map: Optional[str]
    duration_s: Optional[int]
    private: bool
    played_at: Optional[datetime]
    submitted_by: Optional[str]
    players: list[MatchPlayerOut]


class AccountIn(BaseModel):
    name: str
    region: Optional[str] = None


class AccountOut(BaseModel):
    game_key: str
    account_name: str
    region: Optional[str]


class MemberAccountOut(BaseModel):
    user_id: int
    username: str
    game_key: str
    account_name: str
    region: Optional[str]


class WargamingOut(BaseModel):
    configured: bool  # never the key itself
    realm: str
    realms: list[str]
    ships_known: int
    last_refresh_at: Optional[datetime]
    last_error: Optional[str]
    refreshing: bool


class WargamingIn(BaseModel):
    # Empty or null: keep the key there is (unless `clear`).
    application_id: Optional[str] = None
    realm: Optional[str] = None
    clear: bool = False


# ── Helpers ──────────────────────────────────────────────────────────────────

def _flag(game_key: str) -> str:
    return f"tracking_{game_key}"


def _game_or_404(game_key: str) -> TrackedGame:
    game = tracked_games.get(game_key)
    if game is None:
        raise HTTPException(404, "Unknown game")
    return game


def _usable_game(db: Session, game_key: str, user: User) -> TrackedGame:
    """The game, if its tracking is on — or for an admin, who may look at a
    game before switching it on (same rule as require_feature)."""
    game = _game_or_404(game_key)
    if user.role != "admin" and not is_feature_enabled(db, _flag(game.key)):
        raise HTTPException(404, "This feature is not enabled")
    return game


def _identity(db: Session, game: TrackedGame, user: User) -> Optional[str]:
    """The sender's player key for this game, or None if they haven't linked one."""
    if game.identity == "steam":
        return user.steam_id or None
    account = db.query(GameAccount).filter_by(user_id=user.id, game_key=game.key).first()
    return account.account_key if account else None


def _members(db: Session, game: TrackedGame, keys: list[str]) -> dict[str, int]:
    """player key -> member id, for the keys that belong to a member."""
    if game.identity == "steam":
        rows = db.query(User.steam_id, User.id).filter(User.steam_id.in_(keys)).all()
    else:
        rows = (
            db.query(GameAccount.account_key, GameAccount.user_id)
            .filter(GameAccount.game_key == game.key, GameAccount.account_key.in_(keys))
            .all()
        )
    return {key: uid for key, uid in rows}


def _add_own_line(db: Session, match_id: int, match, me: str, user_id: int) -> None:
    """The sender's own line, when the match was stored without it: they set
    their account after the first copy came in, so they were a stranger then
    and their line was dropped. They are one of its players (checked before),
    so the line is theirs now. In the caller's transaction (_note_submitter
    commits it)."""
    if db.query(CapturedMatchPlayer.id).filter_by(match_id=match_id, player_key=me).first():
        return
    p = next(p for p in match.players if p.player_key == me)
    db.add(CapturedMatchPlayer(
        match_id=match_id, user_id=user_id, player_key=p.player_key, player_name=p.name, team=p.team,
        result=p.result, stats=p.stats, pick=p.pick,
    ))


def _note_submitter(db: Session, match_id: int, user_id: int) -> None:
    """Ends the transaction either way (it may hold SQLite's write lock)."""
    if db.query(CapturedMatchSubmitter.match_id).filter_by(match_id=match_id, user_id=user_id).first():
        db.commit()
        return
    db.add(CapturedMatchSubmitter(match_id=match_id, user_id=user_id))
    try:
        db.commit()
    except IntegrityError:  # the same app, twice at once
        db.rollback()


def _lock(db: Session) -> None:
    """SQLite's write lock, taken before the lookup (router_gametime's)."""
    if db.bind.dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def _same_match(db: Session, game: TrackedGame, match) -> Optional[CapturedMatch]:
    """The match already stored that this one is: the same external id, or
    for a game without ids of its own, the same fingerprint started within
    the game's window (the earliest such match)."""
    existing = db.query(CapturedMatch).filter_by(game_key=game.key, external_id=match.external_id).first()
    if existing or not game.same_match_within_s:
        return existing
    window = timedelta(seconds=game.same_match_within_s)
    return (
        db.query(CapturedMatch)
        .filter(
            CapturedMatch.game_key == game.key,
            CapturedMatch.fingerprint == match.fingerprint,
            CapturedMatch.source_started_at >= match.source_started_at - window,
            CapturedMatch.source_started_at <= match.source_started_at + window,
        )
        .order_by(CapturedMatch.id)
        .first()
    )


def _labels(game: TrackedGame, kind: str, values) -> dict:
    """The game's labels for these values (only those it knows). A hook that
    fails costs the labels, never the page."""
    values = {v for v in values if v}
    if game.labels is None or not values:
        return {}
    try:
        found = game.labels(kind, values)
    except Exception:
        logger.exception("Tracked game %s: its %s labels failed", game.key, kind)
        return {}
    return found if isinstance(found, dict) else {}


def link_players(db: Session, user: User, game_keys: Optional[list[str]] = None) -> None:
    """Hand a member the unclaimed lines carrying their identity — called when
    they link Steam (router_auth) or set a game account. Lines already linked
    to someone stay theirs: whoever held the identity then played them."""
    games = [g for g in tracked_games.REGISTRY.values() if game_keys is None or g.key in game_keys]
    for game in games:
        key = _identity(db, game, user)
        if not key:
            continue
        matches = select(CapturedMatch.id).where(CapturedMatch.game_key == game.key)
        db.query(CapturedMatchPlayer).filter(
            CapturedMatchPlayer.player_key == key,
            CapturedMatchPlayer.user_id.is_(None),
            CapturedMatchPlayer.match_id.in_(matches),
        ).update({CapturedMatchPlayer.user_id: user.id}, synchronize_session=False)


def _catalog_game_id(db: Session, name: str) -> Optional[int]:
    return db.query(Game.id).filter(func.lower(Game.name) == name.lower()).scalar()


def _users(db: Session, ids) -> dict[int, User]:
    ids = {i for i in ids if i}
    return {u.id: u for u in db.query(User).filter(User.id.in_(ids)).all()} if ids else {}


def _matches(
    db: Session, game: TrackedGame, event_id: Optional[int], category: Optional[str],
    limit: Optional[int] = None, offset: int = 0,
):
    q = (
        db.query(CapturedMatch)
        .options(selectinload(CapturedMatch.players))
        .filter(CapturedMatch.game_key == game.key)
    )
    if event_id is not None:
        q = q.filter(CapturedMatch.event_id == event_id)
    if category is not None:
        q = q.filter(CapturedMatch.category == category)
    q = q.order_by(CapturedMatch.created_at.desc(), CapturedMatch.id.desc())
    if limit is not None:
        q = q.limit(limit).offset(offset)
    return q.all()


# ── The registry, for the front and the desktop app ──────────────────────────

@router.get("/games", response_model=list[TrackedGameOut])
def list_games(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return [
        TrackedGameOut(
            key=g.key, name=g.name, enabled=is_feature_enabled(db, _flag(g.key)), identity=g.identity,
            regions=list(g.regions), categories=list(g.categories),
            stats=[StatFieldOut(key=s.key, kind=s.kind, total=s.total, record=s.record) for s in g.stats],
            sort=g.sort, catalog_game_id=_catalog_game_id(db, g.name),
        )
        for g in tracked_games.REGISTRY.values()
    ]


@router.get("/capture-status", response_model=CaptureStatusOut)
def capture_status(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """What a member's desktop app asks every few minutes, for every game at
    once: which games are on, and is a LAN they attend running (same rule as
    the captures, so the app never does its own date arithmetic)."""
    return CaptureStatusOut(
        lan_in_progress=lan_in_progress(db, user) is not None,
        games={g.key: is_feature_enabled(db, _flag(g.key)) for g in tracked_games.REGISTRY.values()},
    )


# ── Capture ──────────────────────────────────────────────────────────────────

@router.post("/{game_key}/matches", response_model=CaptureResultOut, status_code=201)
@limiter.shared_limit(CAPTURE_RATE, scope="tracking-capture", key_func=account_key)
def submit_match(
    request: Request,
    game_key: str,
    data: CaptureIn,
    response: Response,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    game = _usable_game(db, game_key, user)
    try:
        match = tracked_games.validate(game, game.parse(data.data))
    except CaptureError as e:
        raise HTTPException(422, str(e))
    except Exception:  # a parser choking on a malformed payload
        raise HTTPException(422, "This doesn't look like a match of this game")

    me = _identity(db, game, user)
    if not me:
        raise HTTPException(
            400, "Link your Steam account first" if game.identity == "steam" else f"Add your {game.name} account first"
        )
    if me not in {p.player_key for p in match.players}:
        raise HTTPException(403, "You are not one of this match's players")

    if game.same_match_within_s:
        # Two members' copies of one battle carry different ids (their clocks
        # differ by a few seconds), so the unique constraint can't catch the
        # second one: without the lock, both pass the lookup and the battle is
        # stored twice. Released by the commit below (or _note_submitter's).
        _lock(db)
    # Before looking up the LAN on purpose: a match is filed once, under the
    # LAN of whoever sent it first — a retry after the LAN ended can't move it.
    existing = _same_match(db, game, match)
    if existing:
        _add_own_line(db, existing.id, match, me, user.id)
        _note_submitter(db, existing.id, user.id)
        response.status_code = 200
        return CaptureResultOut(match_id=existing.id, created=False)

    event = lan_in_progress(db, user)
    members = _members(db, game, [p.player_key for p in match.players])
    row = CapturedMatch(
        game_key=game.key, external_id=match.external_id, event_id=event.id if event else None,
        category=match.category, mode=match.mode, map=match.map, duration_s=match.duration_s,
        private=match.private, submitted_by=user.id,
        fingerprint=match.fingerprint, source_started_at=match.source_started_at,
    )
    unlinked_kept = 0
    for p in match.players:
        user_id = members.get(p.player_key)
        if user_id is None:
            if not match.private or unlinked_kept >= MAX_PRIVATE_UNLINKED:
                continue  # strangers in public matches are never stored; private lobbies are capped
            unlinked_kept += 1
        row.players.append(CapturedMatchPlayer(
            user_id=user_id, player_key=p.player_key, player_name=p.name, team=p.team,
            result=p.result, stats=p.stats, pick=p.pick,
        ))
    db.add(row)
    try:
        db.flush()
        db.add(CapturedMatchSubmitter(match_id=row.id, user_id=user.id))
        import achievements

        linked_uids = {p.user_id for p in row.players if p.user_id is not None} | {user.id}
        for u in db.query(User).filter(User.id.in_(linked_uids)).all():
            achievements.sync_user_achievements(db, u, notify=True)
        db.commit()
    except IntegrityError:
        # Every player's app sends the match at the same moment: another one
        # got in between our check and our insert. Same answer as above.
        db.rollback()
        existing = _same_match(db, game, match)
        if not existing:
            raise
        _add_own_line(db, existing.id, match, me, user.id)
        _note_submitter(db, existing.id, user.id)
        response.status_code = 200
        return CaptureResultOut(match_id=existing.id, created=False)
    if game.key == "wows":
        wargaming.schedule_battle_enrichment(
            row.id,
            row.category,
            [(p.id, p.player_name, p.pick) for p in row.players if p.user_id is not None and p.pick],
        )
    return CaptureResultOut(match_id=row.id, created=True)


# ── Stats and history ────────────────────────────────────────────────────────

@router.get("/{game_key}/stats", response_model=StatsOut)
def game_stats(
    game_key: str,
    event_id: Optional[int] = Query(None),
    category: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    game = _usable_game(db, game_key, user)
    filters = [CapturedMatch.game_key == game.key]
    if event_id is not None:
        filters.append(CapturedMatch.event_id == event_id)
    if category is not None:
        filters.append(CapturedMatch.category == category)
    match_count = db.query(func.count(CapturedMatch.id)).filter(*filters).scalar() or 0
    lines = (
        db.query(CapturedMatchPlayer)
        .join(CapturedMatch, CapturedMatch.id == CapturedMatchPlayer.match_id)
        .filter(*filters, CapturedMatchPlayer.user_id.isnot(None))
        .order_by(CapturedMatchPlayer.match_id.asc(), CapturedMatchPlayer.id.asc())
        .limit(STATS_LINES_MAX)
        .all()
    )
    boards = tracked_games.player_boards(game, lines)
    best = tracked_games.match_records(game, lines)
    users = _users(db, [b.user_id for b in boards])
    top = {b.user_id: b.top_picks() for b in boards}
    info = _labels(game, "pick", {pick for picks in top.values() for pick, _ in picks})

    players = []
    for b in boards:
        u = users.get(b.user_id)
        if not u:
            continue
        players.append(BoardOut(
            user_id=u.id, username=u.username, avatar_url=u.avatar_url, games=b.games, wins=b.wins,
            losses=b.losses, draws=b.draws, win_rate=b.win_rate,
            totals={k: v for k, v in b.totals.items() if game.stat(k).total},
            averages={k: b.average(k) for k in b.totals},
            top_picks=[TopPickOut(pick=pick, games=n, info=info.get(pick)) for pick, n in top[b.user_id]],
        ))
    records = []
    for stat in game.stats:
        line = best.get(stat.key)
        u = users.get(line.user_id) if line else None
        if line and u:
            records.append(RecordOut(
                stat=stat.key, value=line.stats[stat.key], user_id=u.id, username=u.username,
                avatar_url=u.avatar_url, match_id=line.match_id,
            ))
    return StatsOut(game_key=game.key, matches=match_count, players=players, records=records)


@router.get("/{game_key}/matches", response_model=list[MatchOut])
def list_matches(
    game_key: str,
    event_id: Optional[int] = Query(None),
    limit: int = Query(MATCHES_PAGE, ge=1, le=MATCHES_PAGE),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    game = _usable_game(db, game_key, user)
    matches = _matches(db, game, event_id, None, limit=limit, offset=offset)
    users = _users(db, [ln.user_id for m in matches for ln in m.players] + [m.submitted_by for m in matches])
    info = _labels(game, "pick", {ln.pick for m in matches for ln in m.players})
    return [
        MatchOut(
            id=m.id, event_id=m.event_id, category=m.category, mode=m.mode, map=m.map,
            duration_s=m.duration_s, private=m.private, played_at=m.created_at,
            submitted_by=users[m.submitted_by].username if m.submitted_by in users else None,
            players=[
                MatchPlayerOut(
                    user_id=ln.user_id, username=users[ln.user_id].username if ln.user_id in users else None,
                    player_name=ln.player_name, team=ln.team, result=ln.result, stats=ln.stats or {},
                    pick=ln.pick, pick_info=info.get(ln.pick) if ln.pick else None,
                )
                for ln in sorted(m.players, key=lambda ln: (ln.team if ln.team is not None else 0, ln.id))
            ],
        )
        for m in matches
    ]


@router.patch("/{game_key}/matches/{match_id}/players/{user_id}", response_model=MatchOut)
def update_player_result(
    game_key: str,
    match_id: int,
    user_id: int,
    data: PlayerResultIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Record or update one player's result and stats on a tracked match (self or admin).
    Used for WoWS training rooms, hidden WG profiles, or past battles captured before Level 2."""
    game = _usable_game(db, game_key, current_user)
    if current_user.id != user_id and current_user.role != "admin":
        raise HTTPException(403, "You can only update your own match stats")
    match = (
        db.query(CapturedMatch)
        .options(selectinload(CapturedMatch.players))
        .filter(CapturedMatch.id == match_id, CapturedMatch.game_key == game.key)
        .first()
    )
    if not match:
        raise HTTPException(404, "Match not found")
    player = next((p for p in match.players if p.user_id == user_id), None)
    if not player:
        raise HTTPException(404, "Player not found in this match")

    validated_stats: dict[str, float] = {}
    for key, val in data.stats.items():
        stat = game.stat(key)
        if stat is None:
            raise HTTPException(422, f"Unknown stat: {key}")
        try:
            validated_stats[key] = tracked_games._number(val, stat, key)
        except CaptureError as e:
            raise HTTPException(422, str(e))

    player.result = data.result
    player.stats = validated_stats
    db.commit()
    db.refresh(match)

    users = _users(db, [match.submitted_by, *(ln.user_id for ln in match.players)])
    info = _labels(game, "pick", {ln.pick for ln in match.players if ln.pick})
    return MatchOut(
        id=match.id, event_id=match.event_id, category=match.category, mode=match.mode, map=match.map,
        duration_s=match.duration_s, private=match.private, played_at=match.created_at,
        submitted_by=users[match.submitted_by].username if match.submitted_by in users else None,
        players=[
            MatchPlayerOut(
                user_id=ln.user_id, username=users[ln.user_id].username if ln.user_id in users else None,
                player_name=ln.player_name, team=ln.team, result=ln.result, stats=ln.stats or {},
                pick=ln.pick, pick_info=info.get(ln.pick) if ln.pick else None,
            )
            for ln in sorted(match.players, key=lambda ln: (ln.team if ln.team is not None else 0, ln.id))
        ],
    )


@router.delete("/matches/{match_id}")
def delete_match(match_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Removes a match that shouldn't count (a test, a joke run)."""
    match = db.get(CapturedMatch, match_id)
    if not match:
        raise HTTPException(404, "Match not found")
    add_audit(db, admin.id, "tracked_match_deleted", f"{match.game_key} match {match.external_id}")
    db.delete(match)  # its players and submitters go with it (ORM cascade)
    db.commit()
    return {"ok": True}


@router.delete("/members/{user_id}/matches")
def purge_member_matches(
    user_id: int,
    game_key: Optional[str] = Query(None, max_length=40),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Purge all tracked matches originally submitted by a member (admin, audited)."""
    if game_key is not None:
        _game_or_404(game_key)
    q = db.query(CapturedMatch).filter(CapturedMatch.submitted_by == user_id)
    if game_key is not None:
        q = q.filter(CapturedMatch.game_key == game_key)
    matches = q.all()
    if matches:
        for m in matches:
            db.delete(m)
        scope = f"{game_key} " if game_key else ""
        add_audit(db, admin.id, "tracked_matches_purged", clip(f"user {user_id}: {len(matches)} {scope}matches"))
        db.commit()
    return {"deleted": len(matches)}


# ── Game accounts (games that aren't on Steam) ───────────────────────────────

@router.get("/accounts", response_model=list[AccountOut])
def my_accounts(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(GameAccount).filter(GameAccount.user_id == user.id).order_by(GameAccount.game_key).all()
    return [AccountOut(game_key=a.game_key, account_name=a.account_name, region=a.region) for a in rows]


@router.put("/accounts/{game_key}", response_model=AccountOut)
def set_account(game_key: str, data: AccountIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    game = _game_or_404(game_key)
    if game.identity != "account":
        raise HTTPException(400, f"{game.name} uses your Steam link, not an account name")
    name = data.name.strip()
    if not re.match(game.account_pattern, name):
        raise HTTPException(400, f"That doesn't look like a {game.name} account name")
    region = data.region
    if game.regions:
        if region not in game.regions:
            raise HTTPException(400, f"Region must be one of {', '.join(game.regions)}")
    else:
        region = None
    key = tracked_games.account_key(name, region)
    taken = db.query(GameAccount).filter(
        GameAccount.game_key == game.key, GameAccount.account_key == key, GameAccount.user_id != user.id
    ).first()
    if taken:
        raise HTTPException(409, "Another member already uses this account")

    account = db.query(GameAccount).filter_by(user_id=user.id, game_key=game.key).first()
    if account is None:
        account = GameAccount(user_id=user.id, game_key=game.key)
        db.add(account)
    account.account_key, account.account_name, account.region = key, name, region
    try:
        db.flush()
    except IntegrityError:  # someone else claimed it in between
        db.rollback()
        raise HTTPException(409, "Another member already uses this account")
    link_players(db, user, [game.key])
    import achievements

    achievements.sync_user_achievements(db, user, notify=True)
    db.commit()
    return AccountOut(game_key=game.key, account_name=name, region=region)


@router.delete("/accounts/{game_key}")
def remove_account(game_key: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Forgets the account. Matches already played keep their lines: they
    were this member's games."""
    _game_or_404(game_key)
    db.query(GameAccount).filter_by(user_id=user.id, game_key=game_key).delete(synchronize_session=False)
    db.commit()
    return {"ok": True}


@router.get("/member-accounts", response_model=list[MemberAccountOut])
def member_accounts(
    game_key: Optional[str] = Query(None, max_length=40),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Who declared which account (admin): an account belongs to one member,
    so a name taken by mistake, or by someone else, blocks its real owner."""
    query = db.query(GameAccount, User.username).join(User, User.id == GameAccount.user_id)
    if game_key is not None:
        query = query.filter(GameAccount.game_key == game_key)
    rows = query.order_by(GameAccount.game_key, GameAccount.account_name).limit(MEMBER_ACCOUNTS_MAX).all()
    return [
        MemberAccountOut(
            user_id=a.user_id, username=username, game_key=a.game_key, account_name=a.account_name, region=a.region,
        )
        for a, username in rows
    ]


@router.delete("/member-accounts/{user_id}/{game_key}")
def remove_member_account(
    user_id: int,
    game_key: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Frees an account a member declared (admin, audited). Their matches
    keep their lines, as when they remove it themselves."""
    account = db.query(GameAccount).filter_by(user_id=user_id, game_key=game_key).first()
    if account is None:
        raise HTTPException(404, "This member has no account for this game")
    member = db.get(User, user_id)
    add_audit(
        db, admin.id, "game_account_removed",
        clip(f"{game_key}: {account.account_name} ({member.username if member else user_id})"),
    )
    db.delete(account)
    db.commit()
    return {"ok": True}


# ── The Wargaming API key (ship names for World of Warships) ─────────────────

@router.get("/wargaming", response_model=WargamingOut)
def wargaming_status(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Whether a key is set and how the ship names are doing — never the key."""
    return WargamingOut(**wargaming.status(db))


@router.put("/wargaming", response_model=WargamingOut)
def set_wargaming(data: WargamingIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Set, replace or clear the key, or change the realm. A new key (or a key
    on a new realm) is tried with one small call first: Wargaming's refusal
    comes back as a 400 whose detail is its error code (INVALID_APPLICATION_ID,
    INVALID_IP_ADDRESS…), and nothing is saved. Audited, never with the key."""
    current_key, current_realm = wargaming.application_id(db), wargaming.realm(db)
    realm = data.realm if data.realm is not None else current_realm
    if realm not in wargaming.REALMS:
        raise HTTPException(400, f"Realm must be one of {', '.join(wargaming.REALMS)}")
    new_key = (data.application_id or "").strip()
    if data.clear and new_key:
        raise HTTPException(400, "Either a new key or clear, not both")

    if data.clear:
        wargaming.store(db, None, realm)
        if current_key:
            add_audit(db, admin.id, "wargaming_key_cleared", f"realm {realm}")
        db.commit()
        wargaming.forget(configured=False)
        return WargamingOut(**wargaming.status(db))

    if new_key and not wargaming.APP_ID_RE.fullmatch(new_key):
        raise HTTPException(400, "INVALID_APPLICATION_ID")
    key = new_key or current_key
    key_changed = bool(new_key) and new_key != current_key
    realm_changed = realm != current_realm
    if key and (key_changed or realm_changed):
        # A plain def: this runs in the thread pool, the event loop doesn't wait.
        error = wargaming.check_key(key, realm)
        if error:
            raise HTTPException(400, error)
    wargaming.store(db, key, realm)
    if key_changed:
        add_audit(db, admin.id, "wargaming_key_set", f"realm {realm}")
    elif realm_changed:
        add_audit(db, admin.id, "wargaming_realm_set", f"realm {realm}")
    db.commit()
    if key_changed or realm_changed:
        wargaming.forget(configured=key is not None)
        if key:
            wargaming.start_refresh(force=True)
    return WargamingOut(**wargaming.status(db))
